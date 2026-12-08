import { Router } from 'express';
import { Role } from '../../constants/enums.js';
import { authenticate, requireRole } from '../../middlewares/auth.js';
import { singleFileUpload } from '../../middlewares/upload.js';
import { validate } from '../../middlewares/validate.js';
import { MAX_DOCUMENT_BYTES } from './onboarding.constants.js';
import * as onboardingController from './onboarding.controller.js';
import { submitApplicationBody, upsertApplicationBody, uploadDocumentBody } from './onboarding.schema.js';

// Di-mount pada /api/v1/onboarding. Semua endpoint khusus OWNER (AUTH-09: boleh sebelum merchant ACTIVE).
const router = Router();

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
