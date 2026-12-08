import express, { Router } from 'express';
import { handleNotification, issueAccessToken, NOTIFY } from './webhook.service.js';

/**
 * Webhook SNAP BI (QR-05) — di-mount pada /snap (di luar API_PREFIX, seperti /health) SEBELUM parser JSON global,
 * karena respons & galatnya berformat SNAP { responseCode, responseMessage }, bukan envelope standar.
 *
 *   POST /snap/v1.0/access-token/b2b
 *   POST /snap/v1.0/qr-mpm-payment-notify
 */
const router = Router();

router.use(express.json({ limit: '64kb' }));

const reply = (res, { status, body }) => res.status(status).json(body);

router.post('/v1.0/access-token/b2b', async (req, res) => reply(res, await issueAccessToken({ headers: req.headers, body: req.body })));

router.post('/v1.0/qr-mpm-payment-notify', async (req, res) =>
  reply(
    res,
    await handleNotification({
      method: req.method,
      path: req.baseUrl + req.path, // path yang ditandatangani penyedia, mis. /snap/v1.0/qr-mpm-payment-notify
      headers: req.headers,
      body: req.body,
    }),
  ),
);

// Galat apa pun di bawah /snap tetap berbentuk SNAP.
router.use((err, req, res, next) => {
  if (err?.type === 'entity.parse.failed' || err?.status === 400) return reply(res, NOTIFY.invalidField('body'));
  console.error(`[${req.id}] [snap]`, err);
  return reply(res, NOTIFY.internal());
});

router.use((req, res) => res.status(404).json({ responseCode: '4045200', responseMessage: 'Not Found' }));

export default router;
