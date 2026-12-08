import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { ErrorCode } from '../constants/error-codes.js';
import { query } from '../lib/oracle.js';
import { AppError } from '../utils/app-error.js';

/** Terbitkan access token JWT (HS256, TTL dari env; AUTH-03). */
export const signAccessToken = ({ userId, role, merchantId = null }) =>
  jwt.sign({ role, merchantId }, env.jwt.accessSecret, {
    algorithm: 'HS256',
    subject: userId,
    expiresIn: env.jwt.accessTtl,
  });

/** Verifikasi Bearer JWT → req.user = { userId, role, merchantId }. */
export const authenticate = (req, res, next) => {
  const [scheme, token] = (req.headers.authorization || '').split(' ');
  if (scheme !== 'Bearer' || !token) {
    throw AppError.unauthorized('Token tidak ada', ErrorCode.UNAUTHENTICATED);
  }
  try {
    const claims = jwt.verify(token, env.jwt.accessSecret, { algorithms: ['HS256'] });
    req.user = { userId: claims.sub, role: claims.role, merchantId: claims.merchantId ?? null };
    next();
  } catch (err) {
    throw AppError.unauthorized(
      'Token tidak valid',
      err.name === 'TokenExpiredError' ? ErrorCode.TOKEN_EXPIRED : ErrorCode.UNAUTHENTICATED,
    );
  }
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

/** Pastikan merchant milik pengguna berstatus ACTIVE (BC-04); mengisi req.merchant. */
export const requireMerchantActive = async (req, res, next) => {
  const merchantId = req.user?.merchantId;
  if (!merchantId) throw AppError.forbidden('Merchant belum aktif', ErrorCode.MERCHANT_SUSPENDED);
  const { rows } = await query('SELECT status, pos_active FROM merchants WHERE id = :id', { id: merchantId });
  if (!rows.length) throw AppError.notFound('Merchant tidak ditemukan');
  if (rows[0].STATUS !== 'ACTIVE') throw AppError.forbidden('Merchant disuspend', ErrorCode.MERCHANT_SUSPENDED);
  req.merchant = { status: rows[0].STATUS, posActive: rows[0].POS_ACTIVE === 1 };
  next();
};

/** Pastikan modul POS aktif (FEAT-02). */
export const requirePosActive = async (req, res, next) => {
  const merchantId = req.user?.merchantId;
  if (!merchantId) throw AppError.forbidden('Merchant belum aktif', ErrorCode.MERCHANT_SUSPENDED);
  const { rows } = await query('SELECT status, pos_active FROM merchants WHERE id = :id', { id: merchantId });
  if (!rows.length || rows[0].STATUS !== 'ACTIVE') {
    throw AppError.forbidden('Merchant tidak aktif', ErrorCode.MERCHANT_SUSPENDED);
  }
  if (rows[0].POS_ACTIVE !== 1) throw AppError.forbidden('Modul POS tidak aktif', ErrorCode.FORBIDDEN);
  req.merchant = { status: rows[0].STATUS, posActive: true };
  next();
};
