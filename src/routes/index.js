import { Router } from 'express';
import authRoutes from '../modules/auth/auth.routes.js';

/**
 * Router utama, di-mount pada env.apiPrefix (/api/v1).
 * Setiap modul baru di src/modules/<nama> didaftarkan di sini.
 */
const router = Router();

router.use('/auth', authRoutes);

export default router;
