import { Router } from 'express';
import { Role } from '../../constants/enums.js';
import { authenticate, requireRole } from '../../middlewares/auth.js';
import { validate } from '../../middlewares/validate.js';
import { ok, paged } from '../../utils/response.js';
import { listPaymentsQuery } from './payments.schema.js';
import * as paymentsService from './payments.service.js';

// Di-mount pada /api/v1/payments. Mutasi hanya OWNER (BC-30); kasir boleh cek status pembayaran POS (POS-14).
const router = Router();

router.use(authenticate);

router.get('/', requireRole(Role.OWNER), validate({ query: listPaymentsQuery }), async (req, res) => {
  const { items, pageInfo } = await paymentsService.listPayments(req.user, req.validated.query);
  return paged(res, items, pageInfo);
});

// OWNER + CASHIER: kasir boleh memantau CPM miliknya (QR-16, polling status PENDING). Scope dibatasi di service.
router.get('/:paymentId', requireRole(Role.OWNER, Role.CASHIER), async (req, res) =>
  ok(res, await paymentsService.getPayment(req.user, req.params.paymentId)),
);

router.post('/:paymentId/inquiry', requireRole(Role.OWNER, Role.CASHIER), async (req, res) =>
  ok(res, await paymentsService.inquiryPaymentStatus(req.user, req.params.paymentId)),
);

router.post('/:paymentId/cancel', requireRole(Role.OWNER), async (req, res) =>
  ok(res, await paymentsService.cancelPayment(req.user, req.params.paymentId)),
);

export default router;
