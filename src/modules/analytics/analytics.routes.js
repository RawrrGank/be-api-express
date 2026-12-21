import { Router } from 'express';
import { Role } from '../../constants/enums.js';
import { authenticate, requireMerchantActive, requireRole } from '../../middlewares/auth.js';
import { validate } from '../../middlewares/validate.js';
import * as controller from './analytics.controller.js';
import { busyHoursQuery, exportQuery, revenueByOutletQuery, revenueBySourceQuery, revenueQuery } from './analytics.schema.js';

const router = Router();

// Semua endpoint analytics: OWNER + merchant harus ACTIVE
router.use(authenticate, requireRole(Role.OWNER), requireMerchantActive);

router.get('/revenue', validate({ query: revenueQuery }), controller.getRevenueDashboard);
router.get('/busy-hours', validate({ query: busyHoursQuery }), controller.getBusyHours);
router.get('/by-source', validate({ query: revenueBySourceQuery }), controller.getRevenueBySource);
router.get('/revenue/export', validate({ query: exportQuery }), controller.exportRevenue);
router.get('/by-outlet', validate({ query: revenueByOutletQuery }), controller.getRevenueByOutlet);

export default router;
