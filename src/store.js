import { promises as fs } from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { ApiError } from './errors.js';

export const STARTING_MONEY = 25000;

/** Strip secrets before anything leaves the server. */
export function publicUser(user) {
  if (!user) return null;
  const { passwordHash, loginLower, ...rest } = user;
  return { ...rest };
}

/**
 * JSON-file store with an exclusive mutation queue and atomic writes
 * (tmp file + rename). Good for a single game server (the MVP target);
 * schema.sql contains the PostgreSQL layout for the multi-server step.
 *
 * Every mutating method validates BEFORE touching data inside the lock,
 * so a rejected operation never leaves a half-applied change behind.
 */
export class JsonStore {
  constructor(filePath) {
    this.filePath = filePath;
    this.data = { users: [], transactions: [], chatLogs: [] };
    this.queue = Promise.resolve();
    this.nextId = 1;
  }

  async init() {
    await fs.mkdir(path.dirname(this.filePath), { recursive: true });
    try {
      const raw = await fs.readFile(this.filePath, 'utf8');
      const parsed = JSON.parse(raw);
      if (!parsed || !Array.isArray(parsed.users)) {
        throw new Error('ожидался объект с массивом users');
      }
      this.data = {
        users: parsed.users,
        transactions: Array.isArray(parsed.transactions) ? parsed.transactions : [],
        chatLogs: Array.isArray(parsed.chatLogs) ? parsed.chatLogs : [],
      };
      this.nextId = this.data.users.reduce((max, u) => Math.max(max, Number(u.id) || 0), 0) + 1;
    } catch (err) {
      if (err && err.code === 'ENOENT') {
        await this._saveLocked();
      } else if (err instanceof SyntaxError) {
        throw new Error(
          `Файл данных повреждён (${this.filePath}): ${err.message}. ` +
            'Восстановите из бэкапа или удалите файл для пустой базы.',
        );
      } else {
        throw err;
      }
    }
  }

  async _saveLocked() {
    await fs.mkdir(path.dirname(this.filePath), { recursive: true });
    const tmp = `${this.filePath}.${process.pid}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(this.data, null, 2), 'utf8');
    await fs.rename(tmp, this.filePath);
  }

  async _exclusive(task, { save = false } = {}) {
    const previous = this.queue;
    let release;
    this.queue = new Promise((resolve) => { release = resolve; });
    await previous;
    try {
      const result = await task();
      if (save) await this._saveLocked();
      return result;
    } finally {
      release();
    }
  }

  _findByLoginLocked(login) {
    const needle = String(login ?? '').toLowerCase();
    return this.data.users.find((u) => u.loginLower === needle) ?? null;
  }

  _findByIdLocked(id) {
    const numeric = Number(id);
    if (!Number.isSafeInteger(numeric)) return null;
    return this.data.users.find((u) => u.id === numeric) ?? null;
  }

  _resolveTargetLocked(target) {
    if (typeof target === 'number') return this._findByIdLocked(target);
    const byLogin = this._findByLoginLocked(target);
    if (byLogin) return byLogin;
    if (typeof target === 'string' && /^\d+$/.test(target.trim())) {
      return this._findByIdLocked(Number(target.trim()));
    }
    return null;
  }

  async createUser({ login, passwordHash, rpName }) {
    return this._exclusive(() => {
      if (this._findByLoginLocked(login)) {
        throw ApiError.conflict('login_taken', 'Аккаунт с таким логином уже существует.');
      }
      const now = new Date().toISOString();
      const user = {
        id: this.nextId++,
        login,
        loginLower: login.toLowerCase(),
        rpName: rpName || login,
        passwordHash,
        money: STARTING_MONEY,
        level: 1,
        experience: 0,
        job: 'none',
        role: 'player',
        banned: false,
        createdAt: now,
        lastSeenAt: now,
      };
      this.data.users.push(user);
      return publicUser(user);
    }, { save: true });
  }

  async getByLogin(login) {
    return publicUser(this._findByLoginLocked(login));
  }

  async getById(id) {
    return publicUser(this._findByIdLocked(id));
  }

  /** Internal-only: includes the password hash for login verification. */
  async getAuthRecordByLogin(login) {
    const user = this._findByLoginLocked(login);
    return user ? { ...user } : null;
  }

  async touchLastSeen(id) {
    return this._exclusive(() => {
      const user = this._findByIdLocked(id);
      if (!user) return false;
      user.lastSeenAt = new Date().toISOString();
      return true;
    }, { save: true });
  }

  async updateProfile(id, patch) {
    return this._exclusive(() => {
      const user = this._findByIdLocked(id);
      if (!user) throw ApiError.notFound('user_not_found', 'Игрок не найден.');
      if (patch.rpName !== undefined) user.rpName = patch.rpName;
      if (patch.job !== undefined) user.job = patch.job;
      user.lastSeenAt = new Date().toISOString();
      return publicUser(user);
    }, { save: true });
  }

  async transfer(fromId, target, amount) {
    return this._exclusive(() => {
      const from = this._findByIdLocked(fromId);
      if (!from) throw ApiError.unauthorized('user_not_found', 'Игрок не найден.');
      if (!Number.isSafeInteger(amount) || amount <= 0) {
        throw ApiError.validation('amount: положительное целое число.');
      }
      const to = this._resolveTargetLocked(target);
      if (!to) throw ApiError.notFound('target_not_found', 'Получатель не найден.');
      if (to.id === from.id) {
        throw ApiError.badRequest('self_transfer', 'Нельзя перевести деньги самому себе.');
      }
      if (from.money < amount) {
        throw ApiError.badRequest('insufficient_funds', 'Недостаточно средств.');
      }
      const now = new Date().toISOString();
      from.money -= amount;
      to.money += amount;
      from.lastSeenAt = now;
      to.lastSeenAt = now;
      const tx = {
        id: crypto.randomUUID(),
        type: 'transfer',
        fromId: from.id,
        toId: to.id,
        amount,
        fromBalanceAfter: from.money,
        toBalanceAfter: to.money,
        createdAt: now,
      };
      this.data.transactions.push(tx);
      if (this.data.transactions.length > 10000) {
        this.data.transactions.splice(0, this.data.transactions.length - 10000);
      }
      return { transaction: tx, from: publicUser(from), to: publicUser(to) };
    }, { save: true });
  }

  /** Server-trusted adjustment (UE dedicated server calls this with the shared secret). */
  async award(id, { moneyDelta = 0, xpDelta = 0, reason = '' } = {}) {
    return this._exclusive(() => {
      const user = this._findByIdLocked(id);
      if (!user) throw ApiError.notFound('user_not_found', 'Игрок не найден.');
      if (!Number.isSafeInteger(moneyDelta) || !Number.isSafeInteger(xpDelta) || xpDelta < 0) {
        throw ApiError.validation('moneyDelta/xpDelta: целые числа, xpDelta >= 0.');
      }
      if (moneyDelta !== 0) {
        user.money = Math.max(0, user.money + moneyDelta);
        this.data.transactions.push({
          id: crypto.randomUUID(),
          type: 'award',
          fromId: null,
          toId: user.id,
          amount: moneyDelta,
          toBalanceAfter: user.money,
          reason: String(reason || '').slice(0, 120),
          createdAt: new Date().toISOString(),
        });
      }
      if (xpDelta > 0) {
        user.experience += xpDelta;
        while (user.experience >= user.level * 1000) {
          user.experience -= user.level * 1000;
          user.level += 1;
        }
      }
      user.lastSeenAt = new Date().toISOString();
      return publicUser(user);
    }, { save: true });
  }

  async addChatLog(entry) {
    return this._exclusive(() => {
      const record = { id: crypto.randomUUID(), ...entry, createdAt: new Date().toISOString() };
      this.data.chatLogs.push(record);
      if (this.data.chatLogs.length > 5000) {
        this.data.chatLogs.splice(0, this.data.chatLogs.length - 5000);
      }
      return record;
    }, { save: true });
  }

  async listTransactionsFor(userId, limit = 50) {
    const numeric = Number(userId);
    const rows = this.data.transactions
      .filter((tx) => tx.fromId === numeric || tx.toId === numeric)
      .slice(-limit)
      .reverse();
    return structuredClone(rows);
  }

  async leaderboard(limit = 10) {
    return [...this.data.users]
      .sort((a, b) => (b.money - a.money) || (b.level - a.level) || (a.id - b.id))
      .slice(0, limit)
      .map((u) => publicUser(u));
  }

  async countUsers() {
    return this.data.users.length;
  }

  async countRecentlySeen(windowMs = 5 * 60 * 1000) {
    const threshold = Date.now() - windowMs;
    return this.data.users.filter((u) => Date.parse(u.lastSeenAt) >= threshold).length;
  }
}
