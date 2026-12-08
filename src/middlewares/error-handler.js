import { ZodError } from 'zod';
import { env } from '../config/env.js';
import { ErrorCode } from '../constants/error-codes.js';
import { AppError } from '../utils/app-error.js';
import { zodIssuesToDetails } from '../utils/validation.js';

// Galat HTTP bawaan framework/middleware (body-parser, http-errors) → status sama + code default.
const FRAMEWORK_DEFAULTS = {
  400: [ErrorCode.MALFORMED_REQUEST, 'Body request tidak dapat dibaca'],
  401: [ErrorCode.UNAUTHENTICATED, 'Autentikasi diperlukan'],
  403: [ErrorCode.FORBIDDEN, 'Anda tidak berhak mengakses sumber daya ini'],
  404: [ErrorCode.NOT_FOUND, 'Data tidak ditemukan'],
  405: [ErrorCode.METHOD_NOT_ALLOWED, 'Method tidak didukung'],
  413: [ErrorCode.FILE_TOO_LARGE, 'Ukuran request terlalu besar'],
  415: [ErrorCode.UNSUPPORTED_MEDIA_TYPE, 'Content-Type tidak didukung'],
  422: [ErrorCode.VALIDATION_ERROR, 'Data yang dikirim tidak valid'],
  429: [ErrorCode.RATE_LIMITED, 'Terlalu banyak permintaan. Coba lagi nanti'],
};

// Header galat asli yang wajib dipertahankan.
const KEPT_HEADERS = ['Retry-After', 'Allow', 'WWW-Authenticate'];

/** Normalisasi galat apa pun menjadi AppError (galat tak dikenal → 500 generik). */
const toAppError = (err) => {
  if (err instanceof AppError) return err;
  if (err instanceof ZodError) return AppError.validation(zodIssuesToDetails(err.issues));

  const status = err?.status ?? err?.statusCode;
  if (Number.isInteger(status) && FRAMEWORK_DEFAULTS[status]) {
    const [code, message] = FRAMEWORK_DEFAULTS[status];
    const headers = {};
    for (const name of KEPT_HEADERS) {
      const value = err.headers?.[name] ?? err.headers?.[name.toLowerCase()];
      if (value !== undefined) headers[name] = value;
    }
    return new AppError(status, code, message, null, headers);
  }

  return new AppError(500, ErrorCode.INTERNAL_ERROR, 'Terjadi kesalahan pada server. Silakan coba lagi.');
};

/**
 * Error handler terpusat: satu-satunya tempat JSON galat dibentuk.
 * Bentuk: { error: { code, message, details?, requestId } } — detail internal (stack, SQL, path) hanya ke log.
 */
export const errorHandler = (err, req, res, next) => {
  if (res.headersSent) return next(err);

  const appError = toAppError(err);
  if (appError.status >= 500) {
    console.error(`[${req.id}]`, err);
  } else if (env.nodeEnv !== 'test') {
    console.info(`[${req.id}] ${appError.status} ${appError.code}`);
  }

  if (appError.headers) res.set(appError.headers);
  return res.status(appError.status).json({
    error: {
      code: appError.code,
      message: appError.message,
      ...(appError.details && { details: appError.details }),
      requestId: req.id,
    },
  });
};
