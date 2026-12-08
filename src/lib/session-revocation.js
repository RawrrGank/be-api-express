import { env } from '../config/env.js';
import { getRedis } from './redis.js';

/**
 * Daftar sesi yang dicabut (denylist `sid` di access token JWT).
 * Access token berumur pendek (15 menit) dan stateless; agar logout / login kasir di perangkat lain (AUTH-08)
 * langsung berlaku, `sid` yang dicabut disimpan di Redis selama umur access token.
 */

export const RevokeReason = Object.freeze({
  LOGOUT: 'LOGOUT',
  SUPERSEDED: 'SUPERSEDED', // kasir login di perangkat lain (AUTH-08)
  PASSWORD_CHANGED: 'PASSWORD_CHANGED',
  ACCOUNT_DISABLED: 'ACCOUNT_DISABLED',
  TOKEN_REUSE: 'TOKEN_REUSE',
});

const key = (sid) => `auth:revoked-sid:${sid}`;

/** Tandai sesi dicabut. TTL = umur access token (+ sedikit kelonggaran clock skew). */
export const markSessionsRevoked = async (sessionIds, reason) => {
  if (!sessionIds?.length) return;
  const redis = getRedis();
  const ttl = env.jwt.accessTtl + 60;
  await Promise.all(sessionIds.map((sid) => redis.set(key(sid), reason, { EX: ttl })));
};

/** Alasan pencabutan, atau null bila sesi masih berlaku. */
export const getSessionRevocation = (sessionId) => getRedis().get(key(sessionId));
