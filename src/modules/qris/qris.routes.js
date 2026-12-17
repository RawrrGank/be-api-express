import { Router } from 'express';
import { env } from '../../config/env.js';
import { Role } from '../../constants/enums.js';
import { authenticate, requireMerchantActive, requireRole } from '../../middlewares/auth.js';
import { validate } from '../../middlewares/validate.js';
import { created, ok } from '../../utils/response.js';
import { createDynamicQrisBody, qrisStaticQuery } from '../payments/payments.schema.js';
import * as paymentsService from '../payments/payments.service.js';
import * as qrisService from './qris.service.js';

// Di-mount pada /api/v1/qris. Khusus OWNER (matriks hak akses PRD §2).
const router = Router();

router.use(authenticate, requireRole(Role.OWNER));

router.get('/static', validate({ query: qrisStaticQuery }), async (req, res) =>
  ok(res, await qrisService.getStaticQris(req.user, req.validated.query.outletId)),
);

router.get('/static/pdf', validate({ query: qrisStaticQuery }), async (req, res) => {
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
router.post('/dynamic', requireMerchantActive, validate({ body: createDynamicQrisBody }), async (req, res) => {
  const data = await paymentsService.createDynamicQris(req.user, req.validated.body);
  return created(res, data, `${env.apiPrefix}/payments/${data.paymentId}`);
});

export default router;
