import multer from 'multer';
import { ErrorCode, FieldErrorCode } from '../constants/error-codes.js';
import { AppError } from '../utils/app-error.js';

/**
 * Terima satu berkas multipart di memori (req.file) + field teks (req.body).
 * Galat dipetakan ke kontrak: bukan multipart → 415 UNSUPPORTED_MEDIA_TYPE, terlalu besar → 413 FILE_TOO_LARGE,
 * field berkas salah / lebih dari satu → 422, multipart rusak → 400 MALFORMED_REQUEST.
 * Validasi isi berkas (magic bytes) dilakukan di service.
 */
export const singleFileUpload = (fieldName, { maxBytes }) => {
  const handler = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: maxBytes, files: 1, fields: 10, fieldSize: 10 * 1024, parts: 12 },
    defParamCharset: 'utf8',
  }).single(fieldName);

  return (req, res, next) => {
    if (!req.is('multipart/form-data')) {
      throw new AppError(415, ErrorCode.UNSUPPORTED_MEDIA_TYPE, 'Content-Type harus multipart/form-data');
    }
    handler(req, res, (err) => {
      if (!err) return next();
      if (err instanceof multer.MulterError) {
        if (err.code === 'LIMIT_FILE_SIZE') {
          return next(
            new AppError(413, ErrorCode.FILE_TOO_LARGE, `Ukuran berkas maksimal ${Math.floor(maxBytes / 1024 / 1024)} MB`),
          );
        }
        if (err.code === 'LIMIT_UNEXPECTED_FILE' || err.code === 'LIMIT_FILE_COUNT') {
          return next(
            AppError.validation([
              { field: err.field ?? fieldName, code: FieldErrorCode.NOT_ALLOWED, message: `Kirim tepat satu berkas pada field "${fieldName}"` },
            ]),
          );
        }
      }
      return next(AppError.malformed('Body multipart tidak dapat dibaca'));
    });
  };
};
