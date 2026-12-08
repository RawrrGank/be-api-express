import { AppError } from '../utils/app-error.js';

export const notFound = (req, res, next) => {
  next(AppError.notFound('Endpoint tidak ditemukan'));
};
