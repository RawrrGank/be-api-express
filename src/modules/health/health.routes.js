import { Router } from 'express';

// GET /health — tanpa envelope, tanpa token, di luar prefix /api/v1.
// TODO: periksa Oracle, Redis, Cloudflare R2 setelah klien di src/lib tersedia; balas 503 { status: 'DOWN' } bila gagal.
const router = Router();

router.get('/', (req, res) => {
  res.json({ status: 'UP' });
});

export default router;
