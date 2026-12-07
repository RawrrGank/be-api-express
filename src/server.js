import { createServer } from 'node:http';
import { createApp } from './app.js';
import { env } from './config/env.js';

const app = createApp();
const server = createServer(app);

// TODO: pasang WebSocket /ws/orders/{orderId} (src/websocket) dan job kedaluwarsa order (src/jobs) di sini.

server.listen(env.port, () => {
  console.log(`Wondr Merchant API (${env.nodeEnv}) di http://localhost:${env.port}${env.apiPrefix}`);
});

const shutdown = (signal) => {
  console.log(`${signal} diterima, menutup server...`);
  // TODO: tutup pool Oracle dan koneksi Redis.
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(1), 10_000).unref();
};

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
