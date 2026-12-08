import rateLimit from 'express-rate-limit';
import { RedisStore } from 'rate-limit-redis';
import { getRedis } from '../lib/redis.js';
import { AppError } from '../utils/app-error.js';

const buildLimiter = ({ windowMs, limit, prefix }) => {
  const options = {
    windowMs,
    limit,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    // Limiter dibuat saat request pertama (lihat makeRateLimiter), bukan saat startup.
    validate: { creationStack: false },
    // Lewat error-handler agar 429 berbentuk { error } standar + Retry-After.
    handler: (req, res, next) => {
      const resetAt = req.rateLimit?.resetTime?.getTime() ?? Date.now() + windowMs;
      next(AppError.tooManyRequests((resetAt - Date.now()) / 1000));
    },
  };
  try {
    const client = getRedis();
    options.store = new RedisStore({ prefix, sendCommand: (...args) => client.sendCommand(args) });
  } catch {
    // Redis belum diinisialisasi (mis. unit test) → memory store bawaan.
  }
  return rateLimit(options);
};

/**
 * Buat rate limiter; pakai Redis store bila Redis siap, jika tidak fallback memory.
 * Dibangun malas pada request pertama: router di-import sebelum initRedis() di server.js,
 * sehingga membangun di sini langsung akan selalu jatuh ke memory store.
 */
export const makeRateLimiter = ({ windowMs = 15 * 60 * 1000, limit = 100, prefix = 'rl:' } = {}) => {
  let limiter;
  return (req, res, next) => {
    limiter ??= buildLimiter({ windowMs, limit, prefix });
    return limiter(req, res, next);
  };
};

/** Limiter ketat untuk login (AUTH-06): 10 percobaan / 15 menit per IP. */
export const loginRateLimiter = (prefix = 'rl:login:') =>
  makeRateLimiter({ windowMs: 15 * 60 * 1000, limit: 10, prefix });

/** Limiter endpoint publik auth lain (registrasi, OTP, lupa password): 30 / 15 menit per IP. */
export const authRateLimiter = () => makeRateLimiter({ windowMs: 15 * 60 * 1000, limit: 30, prefix: 'rl:auth:' });
