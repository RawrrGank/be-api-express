import { ErrorCode } from '../constants/error-codes.js';

/**
 * Satu-satunya tipe galat aplikasi. Kode bisnis cukup melempar AppError; error-handler yang
 * membentuk JSON `{ error: { code, message, details?, requestId } }`.
 *
 * @param {number} status   HTTP status
 * @param {string} code     kode dari ErrorCode
 * @param {string} message  pesan aman untuk pengguna
 * @param {Array<{field:string, code:string, message:string}>|null} details rincian per-field (opsional)
 * @param {Record<string,string|number>|null} headers header tambahan (mis. Retry-After)
 */
export class AppError extends Error {
  constructor(status, code, message, details = null, headers = null) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.code = code;
    this.details = details?.length ? details : null;
    this.headers = headers;
  }

  static malformed(message = 'Body request tidak dapat dibaca') {
    return new AppError(400, ErrorCode.MALFORMED_REQUEST, message);
  }

  /** 422 — gagal validasi; `details` berisi SEMUA field yang gagal. */
  static validation(details = null, message = 'Data yang dikirim tidak valid', code = ErrorCode.VALIDATION_ERROR) {
    return new AppError(422, code, message, details);
  }

  static unauthorized(message = 'Autentikasi diperlukan', code = ErrorCode.UNAUTHENTICATED) {
    return new AppError(401, code, message, null, { 'WWW-Authenticate': 'Bearer' });
  }

  static forbidden(message = 'Anda tidak berhak mengakses sumber daya ini', code = ErrorCode.FORBIDDEN) {
    return new AppError(403, code, message);
  }

  static notFound(message = 'Data tidak ditemukan', code = ErrorCode.NOT_FOUND) {
    return new AppError(404, code, message);
  }

  static conflict(code = ErrorCode.CONFLICT, message = 'Konflik dengan kondisi data saat ini') {
    return new AppError(409, code, message);
  }

  /** 429 — selalu menyertakan Retry-After (detik). */
  static tooManyRequests(retryAfterSec, message = 'Terlalu banyak permintaan. Coba lagi nanti', code = ErrorCode.RATE_LIMITED) {
    return new AppError(429, code, message, null, { 'Retry-After': Math.max(0, Math.ceil(retryAfterSec)) });
  }
}
