import { Router } from 'express';
import { Role } from '../../constants/enums.js';
import { authenticate, requireRole } from '../../middlewares/auth.js';
import { validate } from '../../middlewares/validate.js';
import * as controller from './settlement.controller.js';
import {
  listAllSettlementsQuery,
  listMySettlementsQuery,
  runSettlementBody,
  upcomingSettlementQuery,
} from './settlement.schema.js';

/**
 * Riwayat pencairan dana OWNER (STL-04), di-mount pada /api/v1/settlements.
 * Merchant SUSPENDED tetap boleh melihat (BC-04: OWNER hanya bisa melihat data).
 */
const router = Router();
router.use(authenticate, requireRole(Role.OWNER));
router.get('/', validate({ query: listMySettlementsQuery }), controller.listMine);
router.get('/upcoming', validate({ query: upcomingSettlementQuery }), controller.getUpcoming);
router.get('/:settlementId', controller.getMine);
export default router;

/** Settlement admin (STL-05), di-mount di backoffice.routes pada /backoffice/settlements. Hanya SUPER_ADMIN. */
export const adminRouter = Router();
adminRouter.use(requireRole(Role.SUPER_ADMIN));
adminRouter.get('/', validate({ query: listAllSettlementsQuery }), controller.listAll);
adminRouter.post('/run', validate({ body: runSettlementBody }), controller.run);
