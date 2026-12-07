import { ZodError } from 'zod';
import { env } from '../config/env.js';
import { ErrorCode } from '../constants/error-codes.js';
import { AppError } from '../utils/app-error.js';

// ['items', 0, 'qty'] -> 'items[0].qty'
const formatPath = (path) =>
  path.reduce((acc, p) => (typeof p === 'number' ? `${acc}[${p}]` : acc ? `${acc}.${String(p)}` : String(p)), '') || null;

const send = (res, status, message, errors) =>
  res.status(status).json({ success: false, data: null, message, errors });

// eslint-disable-next-line no-unused-vars
export const errorHandler = (err, req, res, next) => {
  if (err instanceof AppError) {
    const errors = err.errors?.length
      ? err.errors.map((e) => ({ code: e.code ?? err.code, field: e.field ?? null, message: e.message }))
      : [{ code: err.code, field: null, message: err.message }];
    return send(res, err.status, err.message, errors);
  }

  if (err instanceof ZodError) {
    const errors = err.issues.map((i) => ({
      code: ErrorCode.VALIDATION_ERROR,
      field: formatPath(i.path),
      message: i.message,
    }));
    return send(res, 400, 'Data tidak valid', errors);
  }

  // Body JSON rusak (body-parser)
  if (err.type === 'entity.parse.failed') {
    return send(res, 400, 'Data tidak valid', [
      { code: ErrorCode.VALIDATION_ERROR, field: null, message: 'Body JSON tidak valid' },
    ]);
  }

  if (err.type === 'entity.too.large') {
    return send(res, 413, 'Ukuran request terlalu besar', [
      { code: ErrorCode.FILE_TOO_LARGE, field: null, message: 'Ukuran request terlalu besar' },
    ]);
  }

  console.error(`[${req.id}]`, err);
  return send(res, 500, 'Terjadi kesalahan pada server', [
    { code: ErrorCode.INTERNAL_ERROR, field: null, message: env.isProd ? 'Terjadi kesalahan pada server' : err.message },
  ]);
};
