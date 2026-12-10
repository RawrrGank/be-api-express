import { Router } from 'express';
import { Role } from '../../constants/enums.js';
import { authenticate, requireRole } from '../../middlewares/auth.js';
import { validate } from '../../middlewares/validate.js';
import * as controller from './reference.controller.js';
import { businessTypeBody, cityBody, mdrTariffBody } from './reference.schema.js';

const router = Router();

// GET endpoints: semua pengguna terautentikasi
router.use(authenticate);

router.get('/business-types', controller.listBusinessTypes);
router.post('/business-types', requireRole(Role.SUPER_ADMIN), validate({ body: businessTypeBody }), controller.createBusinessType);

router.get('/cities', controller.listCities);
router.post('/cities', requireRole(Role.SUPER_ADMIN), validate({ body: cityBody }), controller.createCity);

router.get('/mdr-tariffs', controller.listMdrTariffs);
router.post('/mdr-tariffs', requireRole(Role.SUPER_ADMIN), validate({ body: mdrTariffBody }), controller.createMdrTariff);

router.get('/nominal-limits', controller.getNominalLimits);

export default router;
