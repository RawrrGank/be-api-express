import { Router } from 'express';
import { Role } from '../../constants/enums.js';
import { authenticate, requireRole } from '../../middlewares/auth.js';
import { makeRateLimiter } from '../../middlewares/rate-limit.js';
import { singleFileUpload } from '../../middlewares/upload.js';
import { validate } from '../../middlewares/validate.js';
import { MAX_DOCUMENT_BYTES } from './onboarding.constants.js';
import * as onboardingController from './onboarding.controller.js';
import { submitApplicationBody, upsertApplicationBody, uploadDocumentBody } from './onboarding.schema.js';
import { checkBankAccountBody } from '../wondr/wondr.schema.js';

// Di-mount pada /api/v1/onboarding. Semua endpoint khusus OWNER (AUTH-09: boleh sebelum merchant ACTIVE),
// kecuali cek rekening pra-registrasi (ONB-13) yang publik dengan rate limit ketat per IP.
const router = Router();

router.post(
  '/bank-account/check',
  makeRateLimiter({ windowMs: 15 * 60 * 1000, limit: 10, prefix: 'rl:bank-check:' }),
  validate({ body: checkBankAccountBody }),
  onboardingController.checkBankAccount,
);

router.use(authenticate, requireRole(Role.OWNER));

router.get('/application', onboardingController.getMyApplication);
router.put('/application', validate({ body: upsertApplicationBody }), onboardingController.upsertMyApplication);
router.get('/application/summary', onboardingController.getMySummary);
router.post('/application/submit', validate({ body: submitApplicationBody }), onboardingController.submitMyApplication);

router.post(
  '/application/documents',
  singleFileUpload('file', { maxBytes: MAX_DOCUMENT_BYTES }),
  validate({ body: uploadDocumentBody }),
  onboardingController.uploadMyDocument,
);
router.delete('/application/documents/:documentId', onboardingController.deleteMyDocument);
router.get('/application/documents/:documentId/signed-url', onboardingController.getMyDocumentUrl);

export default router;
