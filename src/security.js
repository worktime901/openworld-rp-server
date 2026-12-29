import crypto from 'node:crypto';
import { promisify } from 'node:util';
import { ApiError } from './errors.js';

const scryptAsync = promisify(crypto.scrypt);
const KEY_LENGTH = 64;

// --- Passwords: scrypt with per-user salt, format "scrypt:<saltHex>:<hashHex>" ---
export async function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = await scryptAsync(password, salt, KEY_LENGTH);
  return `scrypt:${salt}:${derived.toString('hex')}`;
}

export async function verifyPassword(password, stored) {
  if (typeof stored !== 'string') return false;
  const [scheme, salt, hashHex] = stored.split(':');
  if (scheme !== 'scrypt' || !salt || !hashHex) return false;
  const expected = Buffer.from(hashHex, 'hex');
  const derived = await scryptAsync(password, salt, expected.length);
  return derived.length === expected.length && crypto.timingSafeEqual(derived, expected);
}

// --- Tokens: HS256-signed JWT-compatible tokens (no external deps) ---
function base64Url(input) {
  return Buffer.from(input).toString('base64url');
}

export function signToken(payload, secret, ttlSeconds) {
  const now = Math.floor(Date.now() / 1000);
  const header = { alg: 'HS256', typ: 'JWT' };
  const body = { ...payload, iat: now, exp: now + ttlSeconds };
  const unsigned = `${base64Url(JSON.stringify(header))}.${base64Url(JSON.stringify(body))}`;
  const signature = crypto.createHmac('sha256', secret).update(unsigned).digest('base64url');
  return `${unsigned}.${signature}`;
}

export function verifyToken(token, secret) {
  if (typeof token !== 'string') {
    throw ApiError.unauthorized('invalid_token', 'Некорректный токен.');
  }
  const parts = token.split('.');
  if (parts.length !== 3) {
    throw ApiError.unauthorized('invalid_token', 'Некорректный токен.');
  }
  const [headerPart, payloadPart, signaturePart] = parts;
  const unsigned = `${headerPart}.${payloadPart}`;
  const expected = crypto.createHmac('sha256', secret).update(unsigned).digest();
  const provided = Buffer.from(signaturePart, 'base64url');
  if (provided.length !== expected.length || !crypto.timingSafeEqual(provided, expected)) {
    throw ApiError.unauthorized('invalid_token', 'Некорректная подпись токена.');
  }
  let payload;
  try {
    payload = JSON.parse(Buffer.from(payloadPart, 'base64url').toString('utf8'));
  } catch {
    throw ApiError.unauthorized('invalid_token', 'Некорректный токен.');
  }
  if (!payload || typeof payload.exp !== 'number' || payload.exp <= Math.floor(Date.now() / 1000)) {
    throw ApiError.unauthorized('token_expired', 'Срок действия токена истёк. Войдите снова.');
  }
  return payload;
}

export function timingSafeStringEqual(a, b) {
  const bufA = Buffer.from(String(a ?? ''));
  const bufB = Buffer.from(String(b ?? ''));
  return bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB);
}
