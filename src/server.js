import { createServer } from 'node:http';
import { createApp } from './app.js';
import { env } from './config/env.js';
import { startOnboardingJob } from './jobs/onboarding.job.js';
import { startPaymentExpiryJob } from './jobs/payment-expiry.job.js';
import { startSettlementJob } from './jobs/settlement.job.js';
import { isFirebaseConfigured } from './lib/firebase-token.js';
import { closeOraclePool, initOraclePool } from './lib/oracle.js';
import { closeRedis, initRedis } from './lib/redis.js';

const start = async () => {
  // Inisialisasi infra resilient: bila gagal, server tetap jalan & /health melaporkan 'down'.
  await initOraclePool().catch((err) => console.error('Oracle pool gagal diinisialisasi:', err.message));
  await initRedis().catch((err) => console.error('Redis gagal diinisialisasi:', err.message));

  if (!isFirebaseConfigured()) {
    console.warn('[firebase] FIREBASE_SERVICE_ACCOUNT_B64 kosong atau tidak valid: template catatan kasir tidak tersedia (503).');
  }

  const app = createApp();
  const server = createServer(app);

  startOnboardingJob();
  startPaymentExpiryJob();
  startSettlementJob();

  server.listen(env.port, () => {
    console.log(`Wondr Merchant API (${env.nodeEnv}) di http://localhost:${env.port}${env.apiPrefix}`);
  });

  const shutdown = (signal) => {
    console.log(`${signal} diterima, menutup server...`);
    server.close(async () => {
      await closeOraclePool().catch(() => { });
      await closeRedis().catch(() => { });
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10_000).unref();
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
};

start().catch((err) => {
  console.error('Gagal memulai server:', err.message);
  process.exit(1);
});
