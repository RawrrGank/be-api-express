import { Router } from 'express';
import { Role } from '../../constants/enums.js';
import { authenticate, requireRole } from '../../middlewares/auth.js';
import { validate } from '../../middlewares/validate.js';
import * as controller from './wondr.controller.js';
import {
  createSimAccountBody,
  dateRangeQuery,
  listSimAccountsQuery,
  resetSimAccountPasswordBody,
  updateSimAccountBody,
} from './wondr.schema.js';

/** Aplikasi nasabah wondr simulasi (SIM-04), di-mount pada /api/v1/wondr. Hanya NASABAH. */
const router = Router();
router.use(authenticate, requireRole(Role.NASABAH));
router.get('/account', controller.getMyAccount);
router.get('/account/mutations', validate({ query: dateRangeQuery }), controller.listMyMutations);
export default router;

/**
 * Kelola rekening simulasi (SIM-01..03), di-mount di backoffice.routes pada /backoffice/sim-accounts.
 * authenticate sudah dipasang router backoffice; di sini dipersempit ke SUPER_ADMIN.
 */
export const adminRouter = Router();
adminRouter.use(requireRole(Role.SUPER_ADMIN));
adminRouter.get('/', validate({ query: listSimAccountsQuery }), controller.listAccounts);
adminRouter.post('/', validate({ body: createSimAccountBody }), controller.createAccount);
adminRouter.get('/:accountId', controller.getAccount);
adminRouter.patch('/:accountId', validate({ body: updateSimAccountBody }), controller.updateAccount);
adminRouter.post('/:accountId/reset-password', validate({ body: resetSimAccountPasswordBody }), controller.resetPassword);
adminRouter.get('/:accountId/mutations', validate({ query: dateRangeQuery }), controller.listAccountMutations);
