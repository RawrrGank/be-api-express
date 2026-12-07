import { Router } from 'express';
import { validate } from '../../middlewares/validate.js';
import * as authController from './auth.controller.js';
import { loginBody, registerBody } from './auth.schema.js';

// Di-mount pada /api/v1/auth (src/routes/index.js).
// Urutan per route: [rate limit] -> [auth/role] -> validate -> controller
const router = Router();

router.post('/register', validate({ body: registerBody }), authController.register);
router.post('/login', validate({ body: loginBody }), authController.login);

// TODO: /otp/verify, /otp/resend, /refresh, /logout, /password/forgot, /password/reset

export default router;
