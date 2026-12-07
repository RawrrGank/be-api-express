import rateLimit from 'express-rate-limit';
import { RedisStore } from 'rate-limit-redis';
import { getRedis } from '../lib/redis.js';

/** Buat rate limiter; pakai Redis store bila Redis siap, jika tidak fallback memory. */
export const makeRateLimiter = ({ windowMs = 15 * 60 * 1000, limit = 100, prefix = 'rl:' } = {}) => {
  const options = { windowMs, limit, standardHeaders: 'draft-7', legacyHeaders: false };
  try {
    const client = getRedis();
    options.store = new RedisStore({ prefix, sendCommand: (...args) => client.sendCommand(args) });
  } catch {
    // Redis belum diinisialisasi (mis. test) → memory store bawaan.
  }
  return rateLimit(options);
};

/** Limiter ketat untuk login (AUTH-06): 10 percobaan / 15 menit per IP. */
export const loginRateLimiter = () =>
  makeRateLimiter({ windowMs: 15 * 60 * 1000, limit: 10, prefix: 'rl:login:' });
