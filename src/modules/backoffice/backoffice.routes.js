import { Router } from 'express';
import { ROLE_GROUPS } from '../../constants/enums.js';
import { authenticate, requireRole } from '../../middlewares/auth.js';
import { validate } from '../../middlewares/validate.js';
import { adminRouter as outletAdminRoutes } from '../outlets/outlets.routes.js';
import { adminRouter as settlementAdminRoutes } from '../settlement/settlement.routes.js';
import { adminRouter as simAccountAdminRoutes, nasabahAdminRouter } from '../wondr/wondr.routes.js';
import * as backofficeController from './backoffice.controller.js';
import {
  decisionBody,
  documentReviewBody,
  listApplicationsQuery,
  listMerchantsQuery,
  merchantStatusBody,
} from './backoffice.schema.js';

// Di-mount pada /api/v1/backoffice. Hanya VERIFIER & SUPER_ADMIN (rekening simulasi & settlement: SUPER_ADMIN).
const router = Router();

router.use(authenticate, requireRole(...ROLE_GROUPS.BACKOFFICE));

router.get('/applications', validate({ query: listApplicationsQuery }), backofficeController.listApplications);
router.get('/applications/:applicationId', backofficeController.getApplication);
router.post('/applications/:applicationId/claim', backofficeController.claimApplication);
router.get('/applications/:applicationId/documents/:documentId/signed-url', backofficeController.getDocumentUrl);
router.patch(
  '/applications/:applicationId/documents/:documentId/review',
  validate({ body: documentReviewBody }),
  backofficeController.reviewDocument,
);
router.post('/applications/:applicationId/decision', validate({ body: decisionBody }), backofficeController.decide);

router.get('/merchants', validate({ query: listMerchantsQuery }), backofficeController.listMerchants);
router.get('/merchants/:merchantId', backofficeController.getMerchant);
router.patch('/merchants/:merchantId/status', validate({ body: merchantStatusBody }), backofficeController.setMerchantStatus);
// M9 — outlet per merchant: lihat (VERIFIER & SUPER_ADMIN), aktif/nonaktif tanpa OTP (SUPER_ADMIN).
router.use('/merchants/:merchantId/outlets', outletAdminRoutes);

// PRD 3.14 — rekening simulasi wondr (SIM-01..03) & settlement (STL-05).
router.use('/sim-accounts', simAccountAdminRoutes);
router.use('/nasabah', nasabahAdminRouter);
router.use('/settlements', settlementAdminRoutes);

export default router;
