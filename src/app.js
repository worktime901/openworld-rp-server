import http from 'node:http';
import { ApiError } from './errors.js';
import {
  assertPlainObject,
  validateName,
  validatePassword,
  validateJob,
  validatePositiveAmount,
  validateOptionalText,
  clampLimit,
  JOBS,
  CHAT_KINDS,
} from './validation.js';
import { hashPassword, verifyPassword, signToken, verifyToken, timingSafeStringEqual } from './security.js';

const MAX_BODY_BYTES = 64 * 1024;
const startedAt = Date.now();

export function createApp({ store, config }) {
  if (!store || !config) throw new Error('createApp требует { store, config }');

  // Simple in-memory rate limiter: key -> timestamps[] within the window.
  const rateWindows = new Map();
  function checkRateLimit(key, limit, windowMs = 60_000) {
    const now = Date.now();
    const hits = (rateWindows.get(key) ?? []).filter((t) => now - t < windowMs);
    if (hits.length >= limit) {
      throw new ApiError(429, 'too_many_requests', 'Слишком много запросов. Подождите минуту.');
    }
    hits.push(now);
    rateWindows.set(key, hits);
    if (rateWindows.size > 10000) {
      for (const [k, v] of rateWindows) {
        if (v.length === 0 || now - v[v.length - 1] >= windowMs) rateWindows.delete(k);
      }
    }
  }

  function sendJson(res, status, payload) {
    const body = JSON.stringify(payload);
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': Buffer.byteLength(body),
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Access-Control-Allow-Origin': config.corsOrigin,
      'Access-Control-Allow-Methods': 'GET,POST,PATCH,OPTIONS',
      'Access-Control-Allow-Headers': 'Authorization,Content-Type,X-Server-Secret',
    });
    res.end(body);
  }

  function sendError(res, err) {
    if (err instanceof ApiError) {
      sendJson(res, err.status, { error: { code: err.code, message: err.message } });
    } else {
      console.error('[openworld-rp-server] unhandled error:', err);
      sendJson(res, 500, { error: { code: 'internal_error', message: 'Внутренняя ошибка сервера.' } });
    }
  }

  async function readJson(req) {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        throw new ApiError(413, 'payload_too_large', 'Тело запроса слишком большое.');
      }
      chunks.push(chunk);
    }
    const raw = Buffer.concat(chunks).toString('utf8').trim();
    if (!raw) return {};
    try {
      return JSON.parse(raw);
    } catch {
      throw ApiError.badRequest('invalid_json', 'Некорректный JSON.');
    }
  }

  function clientIp(req) {
    return req.socket?.remoteAddress || 'unknown';
  }

  async function requireAuth(req) {
    const header = req.headers.authorization || '';
    if (!header.startsWith('Bearer ')) {
      throw ApiError.unauthorized('missing_token', 'Нужен заголовок Authorization: Bearer <token>.');
    }
    const payload = verifyToken(header.slice('Bearer '.length).trim(), config.tokenSecret);
    const user = await store.getById(payload.sub);
    if (!user) throw ApiError.unauthorized('user_not_found', 'Игрок не найден.');
    if (user.banned) throw ApiError.forbidden('account_banned', 'Аккаунт заблокирован.');
    return user;
  }

  function requireInternal(req) {
    const provided = req.headers['x-server-secret'] || '';
    if (!config.serverSecret || !timingSafeStringEqual(provided, config.serverSecret)) {
      throw ApiError.unauthorized('invalid_server_secret', 'Некорректный серверный секрет.');
    }
  }

  function issueToken(user) {
    return signToken(
      { sub: user.id, login: user.login, role: user.role },
      config.tokenSecret,
      config.tokenTtlSeconds,
    );
  }

  async function handle(req, res) {
    try {
      const url = new URL(req.url || '/', 'http://localhost');
      const pathname = url.pathname;
      const method = req.method || 'GET';

      if (method === 'OPTIONS') {
        res.writeHead(204, {
          'Access-Control-Allow-Origin': config.corsOrigin,
          'Access-Control-Allow-Methods': 'GET,POST,PATCH,OPTIONS',
          'Access-Control-Allow-Headers': 'Authorization,Content-Type,X-Server-Secret',
        });
        res.end();
        return;
      }

      checkRateLimit(`general:${clientIp(req)}`, 600);

      // ---------- public ----------
      if (method === 'GET' && pathname === '/health') {
        sendJson(res, 200, {
          ok: true,
          service: 'openworld-rp-server',
          version: config.version,
          timestamp: new Date().toISOString(),
          uptimeSec: Math.floor((Date.now() - startedAt) / 1000),
          registeredPlayers: await store.countUsers(),
        });
        return;
      }

      if (method === 'GET' && pathname === '/api/server/status') {
        sendJson(res, 200, {
          name: config.serverName,
          maxPlayers: config.maxPlayers,
          registeredPlayers: await store.countUsers(),
          activeLast5Min: await store.countRecentlySeen(),
        });
        return;
      }

      if (method === 'GET' && pathname === '/api/leaderboard') {
        const limit = clampLimit(url.searchParams.get('limit'), 10, 100);
        sendJson(res, 200, { players: await store.leaderboard(limit) });
        return;
      }

      // ---------- auth ----------
      if (method === 'POST' && pathname === '/api/auth/register') {
        checkRateLimit(`auth:${clientIp(req)}`, 60);
        const body = assertPlainObject(await readJson(req));
        const login = validateName(body.login, 'login');
        const password = validatePassword(body.password);
        const rpName = body.rpName === undefined ? login : validateName(body.rpName, 'rpName');
        const passwordHash = await hashPassword(password);
        const user = await store.createUser({ login, passwordHash, rpName });
        sendJson(res, 201, {
          token: issueToken(user),
          tokenType: 'Bearer',
          expiresIn: config.tokenTtlSeconds,
          user,
        });
        return;
      }

      if (method === 'POST' && pathname === '/api/auth/login') {
        checkRateLimit(`auth:${clientIp(req)}`, 60);
        const body = assertPlainObject(await readJson(req));
        const login = typeof body.login === 'string' ? body.login : '';
        const password = typeof body.password === 'string' ? body.password : '';
        // Generic failure for unknown user / wrong password (no user enumeration),
        // and never scrypt-compare absurdly long inputs.
        if (!login || !password || password.length > 128) {
          throw ApiError.unauthorized('invalid_credentials', 'Неверный логин или пароль.');
        }
        const record = await store.getAuthRecordByLogin(login);
        const ok = record ? await verifyPassword(password, record.passwordHash) : false;
        if (!ok) throw ApiError.unauthorized('invalid_credentials', 'Неверный логин или пароль.');
        if (record.banned) throw ApiError.forbidden('account_banned', 'Аккаунт заблокирован.');
        await store.touchLastSeen(record.id);
        const user = await store.getById(record.id);
        sendJson(res, 200, {
          token: issueToken(user),
          tokenType: 'Bearer',
          expiresIn: config.tokenTtlSeconds,
          user,
        });
        return;
      }

      // ---------- player (Bearer token) ----------
      if (method === 'GET' && pathname === '/api/profile/me') {
        const user = await requireAuth(req);
        sendJson(res, 200, { user });
        return;
      }

      if (method === 'PATCH' && pathname === '/api/profile/me') {
        const user = await requireAuth(req);
        const body = assertPlainObject(await readJson(req));
        const patch = {};
        if (body.rpName !== undefined) patch.rpName = validateName(body.rpName, 'rpName');
        if (Object.keys(patch).length === 0) {
          throw ApiError.validation('Передайте rpName для изменения профиля.');
        }
        sendJson(res, 200, { user: await store.updateProfile(user.id, patch) });
        return;
      }

      if (method === 'POST' && pathname === '/api/profile/job') {
        const user = await requireAuth(req);
        const body = assertPlainObject(await readJson(req));
        const job = validateJob(body.job);
        sendJson(res, 200, { user: await store.updateProfile(user.id, { job }) });
        return;
      }

      if (method === 'POST' && pathname === '/api/wallet/transfer') {
        const user = await requireAuth(req);
        const body = assertPlainObject(await readJson(req));
        if (body.target === undefined || body.target === '') {
          throw ApiError.validation('target обязателен.');
        }
        const amount = validatePositiveAmount(body.amount);
        const result = await store.transfer(user.id, body.target, amount);
        sendJson(res, 200, result);
        return;
      }

      if (method === 'GET' && pathname === '/api/transactions/me') {
        const user = await requireAuth(req);
        const limit = clampLimit(url.searchParams.get('limit'), 50, 200);
        sendJson(res, 200, { transactions: await store.listTransactionsFor(user.id, limit) });
        return;
      }

      // ---------- internal: called by the UE dedicated server only ----------
      const awardMatch = pathname.match(/^\/internal\/players\/(\d+)\/award$/);
      if (method === 'POST' && awardMatch) {
        requireInternal(req);
        const body = assertPlainObject(await readJson(req));
        const moneyDelta = body.moneyDelta ?? 0;
        const xpDelta = body.xpDelta ?? 0;
        if (!Number.isSafeInteger(moneyDelta) || !Number.isSafeInteger(xpDelta) || xpDelta < 0) {
          throw ApiError.validation('moneyDelta/xpDelta: целые числа, xpDelta >= 0.');
        }
        validateOptionalText(body.reason, 120, 'reason');
        const user = await store.award(Number(awardMatch[1]), {
          moneyDelta,
          xpDelta,
          reason: body.reason || '',
        });
        sendJson(res, 200, { user });
        return;
      }

      const profileMatch = pathname.match(/^\/internal\/players\/(\d+)\/profile$/);
      if (method === 'GET' && profileMatch) {
        requireInternal(req);
        const user = await store.getById(Number(profileMatch[1]));
        if (!user) throw ApiError.notFound('user_not_found', 'Игрок не найден.');
        sendJson(res, 200, { user });
        return;
      }

      if (method === 'POST' && pathname === '/internal/chat') {
        requireInternal(req);
        const body = assertPlainObject(await readJson(req));
        if (!Number.isSafeInteger(body.playerId)) {
          throw ApiError.validation('playerId: целое число.');
        }
        if (typeof body.text !== 'string' || !body.text.trim() || body.text.length > 250) {
          throw ApiError.validation('text: строка 1-250 символов.');
        }
        const kind = body.kind === undefined ? 'local' : body.kind;
        if (!CHAT_KINDS.includes(kind)) {
          throw ApiError.validation(`kind: допустимые значения: ${CHAT_KINDS.join(', ')}.`);
        }
        await store.addChatLog({ playerId: body.playerId, kind, text: body.text.trim() });
        sendJson(res, 201, { accepted: true });
        return;
      }

      throw ApiError.notFound('route_not_found', 'Маршрут не найден.');
    } catch (err) {
      sendError(res, err);
    }
  }

  return http.createServer((req, res) => {
    void handle(req, res);
  });
}

export { JOBS };
