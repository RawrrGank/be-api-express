import { Router } from 'express';
import { Role } from '../../constants/enums.js';
import { authenticate, requireMerchantActive, requireRole } from '../../middlewares/auth.js';
import { validate } from '../../middlewares/validate.js';
import * as controller from './outlets.controller.js';
import { listOutletsQuery, outletChangeBody, outletChangeConfirmBody, outletHistoryQuery } from './outlets.schema.js';

/** Outlet merchant (OUT-02/05/07/08), di-mount pada /api/v1/outlets. Hanya OWNER. */
const router = Router();
router.use(authenticate, requireRole(Role.OWNER));

// Perubahan outlet via OTP (OUT-07) — butuh merchant ACTIVE. Rute literal sebelum '/:outletId'.
router.post('/changes', requireMerchantActive, validate({ body: outletChangeBody }), controller.requestChange);
router.post('/changes/:changeId/resend-otp', requireMerchantActive, controller.resendOtp);
router.post('/changes/:changeId/confirm', requireMerchantActive, validate({ body: outletChangeConfirmBody }), controller.confirmChange);
router.delete('/changes/:changeId', requireMerchantActive, controller.cancelChange);

router.get('/', validate({ query: listOutletsQuery }), controller.listOutlets);
router.get('/eligible-accounts', controller.listEligibleAccounts);
router.get('/:outletId', controller.getOutlet);
router.get('/:outletId/history', validate({ query: outletHistoryQuery }), controller.listHistory);

export default router;
