import { getRedis } from '../lib/redis.js';

/**
 * Idempotensi berbasis header (webhook SNAP X-EXTERNAL-ID, QR-05).
 * ID sama → kembalikan respons tersimpan tanpa memproses ulang.
 */
export const idempotent =
  (headerName = 'x-external-id', ttlSec = 86_400) =>
  async (req, res, next) => {
    const id = req.headers[headerName.toLowerCase()];
    if (!id) return next();
    const key = `idem:${headerName}:${id}`;
    const redis = getRedis();
    const cached = await redis.get(key);
    if (cached) {
      const { status, body } = JSON.parse(cached);
      return res.status(status).json(body);
    }
    const originalJson = res.json.bind(res);
    res.json = (body) => {
      redis.set(key, JSON.stringify({ status: res.statusCode, body }), { EX: ttlSec }).catch(() => {});
      return originalJson(body);
    };
    next();
  };
