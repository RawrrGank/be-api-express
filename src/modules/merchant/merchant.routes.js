import { Router } from 'express';
import { Role } from '../../constants/enums.js';
import { authenticate, requireRole } from '../../middlewares/auth.js';
import { ok } from '../../utils/response.js';
import * as merchantService from './merchant.service.js';

// Di-mount pada /api/v1/merchant. Respons sederhana → controller inline.
const router = Router();

router.get('/', authenticate, requireRole(Role.OWNER), async (req, res) =>
  ok(res, await merchantService.getMyMerchant(req.user)),
);

export default router;
