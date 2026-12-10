import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { Role } from '../constants/enums.js';
import { ErrorCode } from '../constants/error-codes.js';
import { query } from '../lib/oracle.js';
import { getSessionRevocation, RevokeReason } from '../lib/session-revocation.js';
import { AppError } from '../utils/app-error.js';

/**
 * Terbitkan access token JWT (HS256, TTL dari env; AUTH-03).
 * `sid` = id baris SESSIONS; dipakai untuk mencabut access token sebelum kedaluwarsa (logout, AUTH-08).
 */
export const signAccessToken = ({ userId, role, merchantId = null, sessionId = null }) =>
  jwt.sign({ role, merchantId, ...(sessionId && { sid: sessionId }) }, env.jwt.accessSecret, {
    algorithm: 'HS256',
    subject: userId,
    expiresIn: env.jwt.accessTtl,
  });

const verifyToken = (token) => {
  try {
    return jwt.verify(token, env.jwt.accessSecret, { algorithms: ['HS256'] });
  } catch (err) {
    throw AppError.unauthorized(
      err.name === 'TokenExpiredError' ? 'Token kedaluwarsa' : 'Token tidak valid',
      err.name === 'TokenExpiredError' ? ErrorCode.TOKEN_EXPIRED : ErrorCode.UNAUTHENTICATED,
    );
  }
};

/**
 * Verifikasi Bearer JWT → req.user = { userId, role, merchantId, sessionId }.
 * Token yang sesinya sudah dicabut (logout / login di perangkat lain) ditolak 401.
 */
export const authenticate = async (req, res, next) => {
  const [scheme, token] = (req.headers.authorization || '').split(' ');
  if (scheme !== 'Bearer' || !token) {
    throw AppError.unauthorized('Token tidak ada', ErrorCode.UNAUTHENTICATED);
  }
  const claims = verifyToken(token);
  if (claims.sid) {
    const reason = await getSessionRevocation(claims.sid);
    if (reason) {
      throw AppError.unauthorized(
        reason === RevokeReason.SUPERSEDED ? 'Sesi berakhir karena akun login di perangkat lain' : 'Sesi telah berakhir',
        ErrorCode.UNAUTHENTICATED,
      );
    }
  }
  req.user = {
    userId: claims.sub,
    role: claims.role,
    merchantId: claims.merchantId ?? null,
    sessionId: claims.sid ?? null,
  };
  next();
};

/** Batasi akses ke peran tertentu (otorisasi per peran). */
export const requireRole =
  (...roles) =>
  (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
      throw AppError.forbidden('Peran tidak diizinkan', ErrorCode.FORBIDDEN);
    }
    next();
  };

const resolveMerchantId = async (req) => {
  if (req.user?.merchantId) return req.user.merchantId;
  if (req.user?.role !== Role.OWNER) {
    throw AppError.forbidden('Merchant belum aktif', ErrorCode.MERCHANT_SUSPENDED);
  }
  const { rows } = await query('SELECT id FROM merchants WHERE owner_user_id = :userId', {
    userId: req.user.userId,
  });
  if (!rows.length) throw AppError.forbidden('Merchant belum aktif', ErrorCode.MERCHANT_SUSPENDED);
  req.user.merchantId = rows[0].ID;
  return rows[0].ID;
};

/** Pastikan merchant milik pengguna berstatus ACTIVE (BC-04); mengisi req.merchant. */
export const requireMerchantActive = async (req, res, next) => {
  const merchantId = await resolveMerchantId(req);
  const { rows } = await query('SELECT status, pos_active FROM merchants WHERE id = :id', { id: merchantId });
  if (!rows.length) throw AppError.notFound('Merchant tidak ditemukan');
  if (rows[0].STATUS !== 'ACTIVE') throw AppError.forbidden('Merchant disuspend', ErrorCode.MERCHANT_SUSPENDED);
  req.merchant = { status: rows[0].STATUS, posActive: rows[0].POS_ACTIVE === 1 };
  next();
};

/** Pastikan modul POS aktif (FEAT-02). */
export const requirePosActive = async (req, res, next) => {
  const merchantId = await resolveMerchantId(req);
  const { rows } = await query('SELECT status, pos_active FROM merchants WHERE id = :id', { id: merchantId });
  if (!rows.length || rows[0].STATUS !== 'ACTIVE') {
    throw AppError.forbidden('Merchant tidak aktif', ErrorCode.MERCHANT_SUSPENDED);
  }
  if (rows[0].POS_ACTIVE !== 1) throw AppError.forbidden('Modul POS tidak aktif', ErrorCode.FORBIDDEN);
  req.merchant = { status: rows[0].STATUS, posActive: true };
  next();
};
