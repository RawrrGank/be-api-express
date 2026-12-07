import { Router } from 'express';
import { pingOracle } from '../../lib/oracle.js';
import { pingRedis } from '../../lib/redis.js';

// GET /health — tanpa envelope, tanpa token, di luar prefix /api/v1.
// 200 bila DB & Redis sehat; 503 bila ada yang down.
const router = Router();

router.get('/', async (req, res) => {
  const checks = { database: 'unknown', redis: 'unknown' };
  await Promise.all([
    pingOracle()
      .then(() => (checks.database = 'up'))
      .catch(() => (checks.database = 'down')),
    pingRedis()
      .then(() => (checks.redis = 'up'))
      .catch(() => (checks.redis = 'down')),
  ]);
  const healthy = checks.database === 'up' && checks.redis === 'up';
  res.status(healthy ? 200 : 503).json({
    status: healthy ? 'ok' : 'degraded',
    uptime: process.uptime(),
    timestamp: new Date().toISOString(),
    checks,
  });
});

export default router;
