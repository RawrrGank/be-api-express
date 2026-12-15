import { Router } from 'express';
import { authenticate } from '../../middlewares/auth.js';
import { authRateLimiter, loginRateLimiter } from '../../middlewares/rate-limit.js';
import { validate } from '../../middlewares/validate.js';
import * as authController from './auth.controller.js';
import {
  cashierLoginBody,
  changePasswordBody,
  forgotPasswordBody,
  loginBody,
  logoutBody,
  nasabahLoginBody,
  otpResendBody,
  otpVerifyBody,
  refreshBody,
  registerBody,
  resetPasswordBody,
} from './auth.schema.js';

// Di-mount pada /api/v1/auth (src/routes/index.js).
// Urutan per route: [rate limit] -> [auth/role] -> validate -> controller
const router = Router();

const publicLimiter = authRateLimiter();
const ownerLoginLimiter = loginRateLimiter('rl:login:');
const cashierLoginLimiter = loginRateLimiter('rl:login-cashier:');
const nasabahLoginLimiter = loginRateLimiter('rl:login-nasabah:');

// ---- Publik ----
router.post('/register', publicLimiter, validate({ body: registerBody }), authController.register);
router.post('/otp/verify', publicLimiter, validate({ body: otpVerifyBody }), authController.verifyOtp);
router.post('/otp/resend', publicLimiter, validate({ body: otpResendBody }), authController.resendOtp);
router.post('/login', ownerLoginLimiter, validate({ body: loginBody }), authController.login);
router.post('/cashier/login', cashierLoginLimiter, validate({ body: cashierLoginBody }), authController.cashierLogin);
router.post('/nasabah/login', nasabahLoginLimiter, validate({ body: nasabahLoginBody }), authController.nasabahLogin);
router.post('/refresh', validate({ body: refreshBody }), authController.refresh);
router.post('/password/forgot', publicLimiter, validate({ body: forgotPasswordBody }), authController.forgotPassword);
router.post('/password/reset', publicLimiter, validate({ body: resetPasswordBody }), authController.resetPassword);

// ---- Butuh access token (semua peran) ----
router.post('/logout', authenticate, validate({ body: logoutBody }), authController.logout);
router.post('/logout-all', authenticate, authController.logoutAll);
router.get('/me', authenticate, authController.getMe);
router.patch('/me/password', authenticate, validate({ body: changePasswordBody }), authController.changePassword);

export default router;
