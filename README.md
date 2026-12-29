# OpenWorld RP — сервер (бэкенд)

Серверная часть игры **OpenWorld RP** (Android, Unreal Engine 5):
аккаунты, авторизация, профиль игрока, экономика с журналом транзакций и API для UE dedicated-сервера.

Игровой клиент и UE-сервер: [worktime901/openworld-rp-android](https://github.com/worktime901/openworld-rp-android) •
Интеграция UE ↔ бэкенд: [Docs/UE_INTEGRATION_RU.md](Docs/UE_INTEGRATION_RU.md)

> Стек специально без внешних зависимостей: Node.js ≥ 20, только стандартная библиотека
> (`node:http`, `scrypt`, HMAC-токены). Ставится и работает везде, включая маленький VPS и Docker.

## Быстрый старт

### Вариант A — Docker (рекомендуется для сервера)

```bash
git clone https://github.com/worktime901/openworld-rp-server.git
cd openworld-rp-server
cp .env.example .env        # вписать TOKEN_SECRET и SERVER_SECRET: openssl rand -hex 32
docker compose up -d --build
curl http://127.0.0.1:8080/health
```

### Вариант B — напрямую Node.js

```bash
npm test                    # 13 тестов API (регистрация, логин, переводы, award, ...)
NODE_ENV=development npm start
curl http://127.0.0.1:8080/health
```

В development-режиме без секретов используются dev-значения — **в production сервер не стартует без настоящих секретов**.

## API

| Метод | Путь | Доступ | Что делает |
|---|---|---|---|
| `GET` | `/health` | публичный | живость, версия, число игроков |
| `GET` | `/api/server/status` | публичный | имя сервера, лимит игроков, счётчики |
| `GET` | `/api/leaderboard?limit=10` | публичный | топ по деньгам |
| `POST` | `/api/auth/register` | публичный | `{login, password, rpName?}` → токен + профиль |
| `POST` | `/api/auth/login` | публичный | `{login, password}` → токен |
| `GET` | `/api/profile/me` | Bearer | мой профиль |
| `PATCH` | `/api/profile/me` | Bearer | `{rpName}` |
| `POST` | `/api/profile/job` | Bearer | `{job}` из `none/taxi/police/medic/trucker` |
| `POST` | `/api/wallet/transfer` | Bearer | `{target, amount}` → перевод + запись в журнал |
| `GET` | `/api/transactions/me` | Bearer | моя история денег |
| `POST` | `/internal/players/{id}/award` | `X-Server-Secret` | `{moneyDelta, xpDelta, reason}` — награды от игрового сервера |
| `GET` | `/internal/players/{id}/profile` | `X-Server-Secret` | профиль игрока для UE-сервера |
| `POST` | `/internal/chat` | `X-Server-Secret` | журнал чата `{playerId, kind, text}` |

Пример:

```bash
# регистрация
curl -X POST localhost:8080/api/auth/register -H 'Content-Type: application/json' \
  -d '{"login":"John_Smith","password":"password123","rpName":"John_Smith"}'
# ответ: {"token":"...","expiresIn":604800,"user":{"id":1,"login":"John_Smith","money":25000,...}}

# перевод
curl -X POST localhost:8080/api/wallet/transfer -H "Authorization: Bearer <token>" \
  -H 'Content-Type: application/json' -d '{"target":"Jane_Deer","amount":500}'
```

## Данные и масштаб

- Сейчас: JSON-хранилище (`data/db.json`) с атомарной записью и эксклюзивной очередью мутаций —
  корректно для одного игрового сервера и честно работает из коробки.
- Следующий шаг: PostgreSQL по [`schema.sql`](schema.sql) (таблицы совпадают с JSON-моделью 1:1) —
  когда появятся второй игровой сервер и общий аккаунт на оба мира.
- Бэкап = копия `data/db.json` (или volume `rp-data` в Docker).

## Состав

```
src/server.js      точка входа (порт/host из env, корректный shutdown)
src/app.js         маршруты, rate-limit, internal-доступ по секрету
src/store.js       хранилище, транзакции, award/level-up, leaderboard
src/security.js    scrypt-пароли, подписанные токены (HS256)
src/config.js      env-конфиг, жёсткие требования к секретам в production
deploy/            systemd-юнит, скрипты запуска UE dedicated-сервера (Win/Linux)
Docs/              интеграция с UE-сервером и порядок входа игрока
test/api.test.js   интеграционные тесты API (node --test, без зависимостей)
```

## Деплой на VPS

1. Docker-вариант выше; наружу открыть только HTTPS-прокси (nginx/Caddy → `127.0.0.1:8080`) и UDP 7777 для UE-сервера.
2. Или без Docker: `deploy/openworldrp.service` (systemd) + Node.js 20 на хосте.
3. UE dedicated-сервер собирается отдельным шагом на машине с UE 5.4 — скрипты в `deploy/ue-server/`.

## Лицензия

MIT — см. LICENSE. Проект оригинальный, не аффилирован с Rockstar Games.
