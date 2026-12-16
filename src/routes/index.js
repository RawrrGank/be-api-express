import { Router } from 'express';
import analyticsRoutes from '../modules/analytics/analytics.routes.js';
import authRoutes from '../modules/auth/auth.routes.js';
import backofficeRoutes from '../modules/backoffice/backoffice.routes.js';
import merchantRoutes from '../modules/merchant/merchant.routes.js';
import notificationsRoutes from '../modules/notifications/notifications.routes.js';
import onboardingRoutes from '../modules/onboarding/onboarding.routes.js';
import outletsRoutes from '../modules/outlets/outlets.routes.js';
import paymentsRoutes from '../modules/payments/payments.routes.js';
import posRoutes from '../modules/pos/pos.routes.js';
import qrisRoutes from '../modules/qris/qris.routes.js';
import referenceRoutes from '../modules/reference/reference.routes.js';
import settlementRoutes from '../modules/settlement/settlement.routes.js';
import wondrRoutes from '../modules/wondr/wondr.routes.js';

/**
 * Router utama, di-mount pada env.apiPrefix (/api/v1).
 * Setiap modul baru di src/modules/<nama> didaftarkan di sini.
 */
const router = Router();

router.use('/auth', authRoutes);
router.use('/onboarding', onboardingRoutes);
router.use('/merchant', merchantRoutes);
router.use('/backoffice', backofficeRoutes);
router.use('/qris', qrisRoutes);
router.use('/payments', paymentsRoutes);
router.use('/pos', posRoutes);
router.use('/reference', referenceRoutes);
router.use('/outlets', outletsRoutes);
router.use('/analytics', analyticsRoutes);
router.use('/notifications', notificationsRoutes);
router.use('/settlements', settlementRoutes);
router.use('/wondr', wondrRoutes);

export default router;
