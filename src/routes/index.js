import { Router } from 'express';
import authRoutes from '../modules/auth/auth.routes.js';
import backofficeRoutes from '../modules/backoffice/backoffice.routes.js';
import merchantRoutes from '../modules/merchant/merchant.routes.js';
import onboardingRoutes from '../modules/onboarding/onboarding.routes.js';

/**
 * Router utama, di-mount pada env.apiPrefix (/api/v1).
 * Setiap modul baru di src/modules/<nama> didaftarkan di sini.
 */
const router = Router();

router.use('/auth', authRoutes);
router.use('/onboarding', onboardingRoutes);
router.use('/merchant', merchantRoutes);
router.use('/backoffice', backofficeRoutes);

export default router;
