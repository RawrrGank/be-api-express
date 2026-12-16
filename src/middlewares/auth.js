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
export const signAccessToken = ({ userId, role, merchantId = null, outletId = null, sessionId = null }) =>
  jwt.sign({ role, merchantId, ...(role === Role.CASHIER && { outletId }), ...(sessionId && { sid: sessionId }) }, env.jwt.accessSecret, {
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
    outletId: claims.outletId ?? null,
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

/** Kasir hanya dapat memakai POS dari outlet penempatan pada JWT yang masih aktif. */
export const requireOutletActive = async (req, res, next) => {
  if (req.user?.role !== Role.CASHIER) return next();
  if (!req.user.outletId || !req.user.merchantId) {
    throw AppError.forbidden('Outlet kasir tidak aktif', ErrorCode.OUTLET_INACTIVE);
  }
  const { rows } = await query(
    `SELECT status FROM outlets WHERE id = :outletId AND merchant_id = :merchantId`,
    { outletId: req.user.outletId, merchantId: req.user.merchantId },
  );
  if (!rows.length || rows[0].STATUS !== 'ACTIVE') {
    throw AppError.forbidden('Outlet kasir tidak aktif', ErrorCode.OUTLET_INACTIVE);
  }
  next();
};

/** Pilih outlet untuk transaksi baru; klaim CASHIER selalu menang atas outletId dari request. */
export const resolveOutletId = async (
  user,
  requestedOutletId = null,
  conn = null,
  { requireActive = true } = {},
) => {
  if (!user?.merchantId) throw AppError.forbidden('Merchant belum aktif', ErrorCode.MERCHANT_SUSPENDED);
  let outletId = user.role === Role.CASHIER ? user.outletId : requestedOutletId;
  if (!outletId) {
    const { rows } = await (conn ?? { execute: query }).execute(
      'SELECT id FROM outlets WHERE merchant_id = :merchantId AND is_primary = 1',
      { merchantId: user.merchantId },
    );
    outletId = rows[0]?.ID ?? null;
  }
  if (!outletId) throw AppError.notFound('Outlet utama merchant tidak ditemukan', ErrorCode.OUTLET_NOT_FOUND);
  const { rows } = await (conn ?? { execute: query }).execute(
    `SELECT id, status FROM outlets WHERE id = :outletId AND merchant_id = :merchantId${conn ? ' FOR UPDATE' : ''}`,
    { outletId, merchantId: user.merchantId },
  );
  if (!rows.length) throw AppError.notFound('Outlet tidak ditemukan', ErrorCode.OUTLET_NOT_FOUND);
  if (requireActive && rows[0].STATUS !== 'ACTIVE') {
    throw AppError.conflict(ErrorCode.OUTLET_INACTIVE, 'Outlet tidak aktif untuk transaksi baru');
  }
  return rows[0].ID;
};
