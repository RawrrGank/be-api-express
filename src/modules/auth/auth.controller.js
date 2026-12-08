import { env } from '../../config/env.js';
import { created, ok } from '../../utils/response.js';
import * as authService from './auth.service.js';

// Controller hanya: ambil input yang sudah divalidasi -> panggil service -> kirim respons.
// Tidak perlu try/catch: Express 5 meneruskan error async ke error-handler.

export const register = async (req, res) => {
  const data = await authService.register(req.validated.body);
  return created(res, data, `${env.apiPrefix}/auth/me`);
};

export const login = async (req, res) => {
  const data = await authService.login(req.validated.body);
  return ok(res, data);
};
