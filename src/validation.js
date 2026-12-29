import { ApiError } from './errors.js';

// Same rules as the UE client's /nick command (ORPGameMode::IsValidRPName):
// 3-24 chars, latin letters/digits/underscore/dash.
export const NAME_RE = /^[A-Za-z0-9_-]{3,24}$/;

export const JOBS = ['none', 'taxi', 'police', 'medic', 'trucker'];
export const CHAT_KINDS = ['global', 'local', 'action', 'system', 'admin'];

export function assertPlainObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw ApiError.validation('Тело запроса должно быть JSON-объектом.');
  }
  return value;
}

export function validateName(value, field = 'login') {
  if (typeof value !== 'string' || !NAME_RE.test(value)) {
    throw ApiError.validation(
      `${field}: 3-24 символа, латиница/цифры/_/-.`,
    );
  }
  return value;
}

export function validatePassword(value) {
  if (typeof value !== 'string' || value.length < 8 || value.length > 128) {
    throw ApiError.validation('Пароль: от 8 до 128 символов.');
  }
  return value;
}

export function validateJob(value) {
  if (!JOBS.includes(value)) {
    throw ApiError.validation(`job: допустимые значения: ${JOBS.join(', ')}.`);
  }
  return value;
}

export function validatePositiveAmount(value) {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw ApiError.validation('amount: положительное целое число.');
  }
  return value;
}

export function validateOptionalText(value, maxLength, field) {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || value.length > maxLength) {
    throw ApiError.validation(`${field}: строка не длиннее ${maxLength} символов.`);
  }
  return value;
}

export function clampLimit(raw, fallback = 10, max = 100) {
  const n = Number.parseInt(raw ?? '', 10);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.min(n, max);
}
