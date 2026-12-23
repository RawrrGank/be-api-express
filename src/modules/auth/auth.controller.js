import { env } from '../../config/env.js';
import { created, noContent, ok } from '../../utils/response.js';
import * as authService from './auth.service.js';

// Controller hanya: ambil input yang sudah divalidasi -> panggil service -> kirim respons.
// Tidak perlu try/catch: Express 5 meneruskan error async ke error-handler.

/** Metadata perangkat untuk SESSIONS & LOGIN_HISTORY (riwayat login kasir, CSH-01). */
const clientContext = (req) => ({
  ip: req.ip?.slice(0, 45) ?? null,
  device: req.get('user-agent')?.slice(0, 255) ?? null,
});

export const register = async (req, res) => {
  const data = await authService.register(req.validated.body);
  return created(res, data, `${env.apiPrefix}/auth/me`);
};

export const verifyOtp = async (req, res) => {
  await authService.verifyOtp(req.validated.body);
  return noContent(res);
};

export const resendOtp = async (req, res) => {
  await authService.resendOtp(req.validated.body);
  return noContent(res);
};

export const login = async (req, res) => ok(res, await authService.login(req.validated.body, clientContext(req)));

export const cashierLogin = async (req, res) =>
  ok(res, await authService.cashierLogin(req.validated.body, clientContext(req)));

export const nasabahLogin = async (req, res) =>
  ok(res, await authService.nasabahLogin(req.validated.body, clientContext(req)));

export const refresh = async (req, res) => ok(res, await authService.refresh(req.validated.body));

export const logout = async (req, res) => {
  await authService.logout(req.validated.body, req.user);
  return noContent(res);
};

export const logoutAll = async (req, res) => {
  await authService.logoutAll(req.user);
  return noContent(res);
};

export const forgotPassword = async (req, res) => {
  await authService.forgotPassword(req.validated.body);
  return noContent(res);
};

export const resetPassword = async (req, res) => {
  await authService.resetPassword(req.validated.body);
  return noContent(res);
};

export const getMe = async (req, res) => ok(res, await authService.getMe(req.user));

export const changePassword = async (req, res) => {
  await authService.changePassword(req.user, req.validated.body);
  return noContent(res);
};

export const issueFirebaseToken = async (req, res) =>
  ok(res, await authService.issueFirebaseToken(req.user, req.validated.body));
