import { Router } from 'express';
import { Role } from '../../constants/enums.js';
import { authenticate, requireRole } from '../../middlewares/auth.js';
import { validate } from '../../middlewares/validate.js';
import * as controller from './wondr.controller.js';
import {
  createSimAccountBody,
  dateRangeQuery,
  listSimAccountsQuery,
  nasabahAccountCreateBody,
  nasabahListQuery,
  nasabahParams,
  nasabahUpdateBody,
  resetSimAccountPasswordBody,
  updateSimAccountBody,
  wondrAccountParams,
} from './wondr.schema.js';

/** Aplikasi nasabah wondr simulasi (SIM-04), di-mount pada /api/v1/wondr. Hanya NASABAH. */
const router = Router();
router.use(authenticate, requireRole(Role.NASABAH));
router.get('/account', controller.getMyAccount);
router.get('/account/mutations', validate({ query: dateRangeQuery }), controller.listMyMutations);
router.get('/accounts', controller.listMyAccounts);
router.get('/accounts/:accountId', validate({ params: wondrAccountParams }), controller.getMyAccountById);
router.get(
  '/accounts/:accountId/mutations',
  validate({ params: wondrAccountParams, query: dateRangeQuery }),
  controller.listMyAccountMutations,
);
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

/** Kelola identitas nasabah dan rekening jamak (SIM-01..06), dipasang pada /backoffice/nasabah. */
export const nasabahAdminRouter = Router();
nasabahAdminRouter.use(requireRole(Role.SUPER_ADMIN));
nasabahAdminRouter.get('/', validate({ query: nasabahListQuery }), controller.listNasabah);
nasabahAdminRouter.post('/', validate({ body: createSimAccountBody }), controller.createNasabah);
nasabahAdminRouter.get('/:userId', validate({ params: nasabahParams }), controller.getNasabah);
nasabahAdminRouter.patch(
  '/:userId',
  validate({ params: nasabahParams, body: nasabahUpdateBody }),
  controller.updateNasabah,
);
nasabahAdminRouter.post(
  '/:userId/accounts',
  validate({ params: nasabahParams, body: nasabahAccountCreateBody }),
  controller.createNasabahAccount,
);
nasabahAdminRouter.post(
  '/:userId/reset-password',
  validate({ params: nasabahParams, body: resetSimAccountPasswordBody }),
  controller.resetNasabahPassword,
);
