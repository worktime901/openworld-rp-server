import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadConfig } from '../src/config.js';
import { JsonStore } from '../src/store.js';
import { createApp } from '../src/app.js';

const SERVER_SECRET = 'test-server-secret-for-tests';
let server;
let baseUrl;
let tmpDir;
let aliceToken;
let bobToken;
let aliceId;
let bobId;

async function api(method, route, { body, token, secret } = {}) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;
  if (secret) headers['X-Server-Secret'] = secret;
  const res = await fetch(`${baseUrl}${route}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

before(async () => {
  tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'owrp-test-'));
  const config = loadConfig({
    NODE_ENV: 'test',
    TOKEN_SECRET: 'test-token-secret-for-tests',
    SERVER_SECRET,
    DATA_FILE: path.join(tmpDir, 'db.json'),
    PORT: '0',
  });
  const store = new JsonStore(config.dataFile);
  await store.init();
  server = createApp({ store, config });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await fs.promises.rm(tmpDir, { recursive: true, force: true });
});

test('health + регистрация + логин', async (t) => {
  await t.test('GET /health отвечает ok', async () => {
    const { status, data } = await api('GET', '/health');
    assert.equal(status, 200);
    assert.equal(data.ok, true);
  });

  await t.test('регистрация создаёт аккаунты с $25000', async () => {
    const a = await api('POST', '/api/auth/register', {
      body: { login: 'Alice_RP', password: 'password123', rpName: 'Alice' },
    });
    assert.equal(a.status, 201);
    aliceToken = a.data.token;
    aliceId = a.data.user.id;
    assert.equal(a.data.user.money, 25000);
    assert.equal(a.data.user.passwordHash, undefined);

    const b = await api('POST', '/api/auth/register', {
      body: { login: 'Bob_RP', password: 'password456', rpName: 'Bob' },
    });
    assert.equal(b.status, 201);
    bobToken = b.data.token;
    bobId = b.data.user.id;
  });

  await t.test('дубль логина -> 409, неверный пароль -> 401', async () => {
    const dup = await api('POST', '/api/auth/register', {
      body: { login: 'alice_rp', password: 'password999' },
    });
    assert.equal(dup.status, 409);

    const bad = await api('POST', '/api/auth/login', {
      body: { login: 'Alice_RP', password: 'wrong-password' },
    });
    assert.equal(bad.status, 401);
    assert.equal(bad.data.error.code, 'invalid_credentials');
  });

  await t.test('валидация: короткий пароль и плохой rpName -> 400', async () => {
    const short = await api('POST', '/api/auth/register', {
      body: { login: 'Charlie_RP', password: 'short' },
    });
    assert.equal(short.status, 400);

    const badName = await api('PATCH', '/api/profile/me', {
      token: aliceToken,
      body: { rpName: 'A B!' },
    });
    assert.equal(badName.status, 400);
  });
});

test('профиль, переводы, работа и internal API', async (t) => {
  await t.test('без токена профиль не отдаётся', async () => {
    const { status } = await api('GET', '/api/profile/me');
    assert.equal(status, 401);
  });

  await t.test('перевод $5000 работает и виден в истории', async () => {
    const res = await api('POST', '/api/wallet/transfer', {
      token: aliceToken,
      body: { target: 'Bob_RP', amount: 5000 },
    });
    assert.equal(res.status, 200);
    assert.equal(res.data.from.money, 20000);
    assert.equal(res.data.to.money, 30000);

    const history = await api('GET', '/api/transactions/me', { token: bobToken });
    assert.equal(history.status, 200);
    assert.equal(history.data.transactions.length, 1);
    assert.equal(history.data.transactions[0].amount, 5000);
  });

  await t.test('перевод себе и сверх баланса отклоняются без изменения денег', async () => {
    const self = await api('POST', '/api/wallet/transfer', {
      token: aliceToken,
      body: { target: aliceId, amount: 1 },
    });
    assert.equal(self.status, 400);

    const tooMuch = await api('POST', '/api/wallet/transfer', {
      token: aliceToken,
      body: { target: 'Bob_RP', amount: 999999 },
    });
    assert.equal(tooMuch.status, 400);
    assert.equal(tooMuch.data.error.code, 'insufficient_funds');

    const me = await api('GET', '/api/profile/me', { token: aliceToken });
    assert.equal(me.data.user.money, 20000);
  });

  await t.test('работа меняется только из списка разрешённых', async () => {
    const ok = await api('POST', '/api/profile/job', {
      token: aliceToken,
      body: { job: 'taxi' },
    });
    assert.equal(ok.status, 200);
    assert.equal(ok.data.user.job, 'taxi');

    const bad = await api('POST', '/api/profile/job', {
      token: aliceToken,
      body: { job: 'hacker' },
    });
    assert.equal(bad.status, 400);
  });

  await t.test('internal award требует серверный секрет и качает уровень', async () => {
    const noSecret = await api('POST', `/internal/players/${bobId}/award`, {
      body: { moneyDelta: 1000, xpDelta: 0 },
    });
    assert.equal(noSecret.status, 401);

    const ok = await api('POST', `/internal/players/${bobId}/award`, {
      secret: SERVER_SECRET,
      body: { moneyDelta: 1000, xpDelta: 2500, reason: 'taxi order #1' },
    });
    assert.equal(ok.status, 200);
    assert.equal(ok.data.user.money, 31000);
    assert.equal(ok.data.user.level, 2); // 2500 XP: -1000 -> lvl2, остаток 1500 < 2000
  });

  await t.test('leaderboard возвращает самого богатого первым', async () => {
    const { status, data } = await api('GET', '/api/leaderboard?limit=2');
    assert.equal(status, 200);
    assert.equal(data.players[0].login, 'Bob_RP');
  });

  await t.test('неизвестный маршрут -> 404', async () => {
    const { status } = await api('GET', '/api/nope');
    assert.equal(status, 404);
  });
});
