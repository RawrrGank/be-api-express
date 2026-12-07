import { createClient } from 'redis';
import { env } from '../config/env.js';

let client;

/** Inisialisasi & sambungkan klien Redis (OTP, rate-limit, lockout, idempotensi webhook). */
export const initRedis = async () => {
  if (client) return client;
  client = createClient({ url: env.redis.url });
  client.on('error', (err) => console.error('Redis error:', err.message));
  await client.connect();
  return client;
};

export const getRedis = () => {
  if (!client) throw new Error('Redis belum diinisialisasi (panggil initRedis)');
  return client;
};

/** Cek kesehatan Redis untuk /health. */
export const pingRedis = async () => (await getRedis().ping()) === 'PONG';

export const closeRedis = async () => {
  if (client) {
    await client.quit();
    client = undefined;
  }
};
