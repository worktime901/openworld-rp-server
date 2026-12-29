import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function parsePort(raw) {
  const port = Number.parseInt(raw ?? '8080', 10);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error(`Некорректный PORT: ${raw}`);
  }
  return port;
}

function parsePositiveInt(raw, fallback, name) {
  if (raw === undefined || raw === '') return fallback;
  const value = Number.parseInt(raw, 10);
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(`Некорректный ${name}: ${raw}`);
  }
  return value;
}

export function loadConfig(env = process.env) {
  const nodeEnv = env.NODE_ENV || 'development';
  const tokenSecret = env.TOKEN_SECRET || env.JWT_SECRET || '';
  const serverSecret = env.SERVER_SECRET || '';

  // In production there are NO default secrets: a leaked default would let
  // anyone forge player tokens / call the internal UE-server API.
  if (nodeEnv === 'production') {
    if (!tokenSecret) throw new Error('TOKEN_SECRET обязателен при NODE_ENV=production.');
    if (!serverSecret) throw new Error('SERVER_SECRET обязателен при NODE_ENV=production.');
  }

  return {
    nodeEnv,
    host: env.HOST || '0.0.0.0',
    port: parsePort(env.PORT),
    dataFile: env.DATA_FILE ? path.resolve(env.DATA_FILE) : path.join(rootDir, 'data', 'db.json'),
    tokenSecret: tokenSecret || 'dev-only-change-me',
    serverSecret: serverSecret || 'dev-server-secret',
    tokenTtlSeconds: parsePositiveInt(env.TOKEN_TTL_SECONDS, 7 * 24 * 3600, 'TOKEN_TTL_SECONDS'),
    serverName: env.SERVER_NAME || 'OpenWorld RP #1',
    maxPlayers: parsePositiveInt(env.MAX_PLAYERS, 64, 'MAX_PLAYERS'),
    corsOrigin: env.CORS_ORIGIN || '*',
    version: '0.1.0',
  };
}
