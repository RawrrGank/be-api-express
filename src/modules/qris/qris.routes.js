import { Router } from 'express';
import { env } from '../../config/env.js';
import { Role } from '../../constants/enums.js';
import { authenticate, requireMerchantActive, requireRole } from '../../middlewares/auth.js';
import { validate } from '../../middlewares/validate.js';
import { created, ok } from '../../utils/response.js';
import { createCpmBody, createDynamicQrisBody, qrisStaticQuery } from '../payments/payments.schema.js';
import * as paymentsService from '../payments/payments.service.js';
import * as qrisService from './qris.service.js';

// Di-mount pada /api/v1/qris. QRIS statis: OWNER + CASHIER (kasir dikunci ke outlet penempatannya);
// QRIS dinamis: khusus OWNER (matriks hak akses PRD §2).
const router = Router();

router.use(authenticate);

router.get('/static', requireRole(Role.OWNER, Role.CASHIER), validate({ query: qrisStaticQuery }), async (req, res) =>
  ok(res, await qrisService.getStaticQris(req.user, req.validated.query.outletId)),
);

router.get('/static/pdf', requireRole(Role.OWNER, Role.CASHIER), validate({ query: qrisStaticQuery }), async (req, res) => {
  const { fileName, buffer } = await qrisService.getStaticQrisPdf(req.user, req.validated.query.outletId);
  res
    .status(200)
    .set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${fileName}"`,
      'Cache-Control': 'private, no-store',
    })
    .send(buffer);
});

// BC-04: merchant SUSPENDED tidak bisa membuat QRIS dinamis baru.
router.post('/dynamic', requireRole(Role.OWNER), requireMerchantActive, validate({ body: createDynamicQrisBody }), async (req, res) => {
  const data = await paymentsService.createDynamicQris(req.user, req.validated.body);
  return created(res, data, `${env.apiPrefix}/payments/${data.paymentId}`);
});

// QR-16: QRIS CPM — kasir memindai QR pelanggan. Use-case kasir (OWNER + CASHIER), beda dari /dynamic (OWNER saja).
router.post('/cpm', requireRole(Role.OWNER, Role.CASHIER), requireMerchantActive, validate({ body: createCpmBody }), async (req, res) => {
  const data = await paymentsService.createCpmPayment(req.user, req.validated.body);
  return created(res, data, `${env.apiPrefix}/payments/${data.id}`);
});

export default router;
