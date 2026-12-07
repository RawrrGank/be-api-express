import { ErrorCode } from '../constants/error-codes.js';

/**
 * Galat terkontrol. Diubah error-handler menjadi envelope:
 * { success:false, data:null, message, errors:[{ code, field, message }] }
 *
 * @param {number} status   HTTP status
 * @param {string} code     kode di ErrorCode
 * @param {string} message  pesan ringkas untuk pengguna
 * @param {Array<{code?:string, field?:string|null, message:string}>|null} errors detail opsional
 */
export class AppError extends Error {
  constructor(status, code, message, errors = null) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.code = code;
    this.errors = errors;
  }

  static badRequest(message = 'Data tidak valid', errors = null, code = ErrorCode.VALIDATION_ERROR) {
    return new AppError(400, code, message, errors);
  }

  static unauthorized(message = 'Tidak terautentikasi', code = ErrorCode.UNAUTHORIZED) {
    return new AppError(401, code, message);
  }

  static forbidden(message = 'Anda tidak memiliki akses ke fitur ini', code = ErrorCode.FORBIDDEN) {
    return new AppError(403, code, message);
  }

  static notFound(message = 'Data tidak ditemukan', code = ErrorCode.NOT_FOUND) {
    return new AppError(404, code, message);
  }

  static conflict(code, message, field = null) {
    return new AppError(409, code, message, [{ code, field, message }]);
  }
}
