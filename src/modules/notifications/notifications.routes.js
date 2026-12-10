import { Router } from 'express';
import { z } from 'zod';
import { authenticate } from '../../middlewares/auth.js';
import { validate } from '../../middlewares/validate.js';
import { paginationQuery } from '../../utils/pagination.js';
import * as controller from './notifications.controller.js';

const router = Router();

router.use(authenticate);

const listQuery = paginationQuery.extend({
  unreadOnly: z
    .string()
    .optional()
    .transform((v) => v === 'true')
    .pipe(z.boolean().default(false)),
});

const notifIdParams = z.strictObject({ notificationId: z.string().uuid() });

router.get('/', validate({ query: listQuery }), controller.listNotifications);
router.post('/read-all', controller.markAllRead);
router.patch('/:notificationId/read', validate({ params: notifIdParams }), controller.markOneRead);

export default router;
