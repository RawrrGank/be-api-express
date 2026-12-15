import { env } from '../config/env.js';
import { runSettlements } from '../modules/settlement/settlement.service.js';

/**
 * STL-01: secara berkala (default tiap menit) memeriksa merchant ACTIVE yang jadwal settlement-nya sudah lewat
 * (default 5x sehari: 08:00, 11:00, 14:00, 17:00, 20:00 WIB), lalu mengkredit dana bersih ke rekening simulasi wondr. Aman di banyak instance:
 * setiap merchant dikunci (SKIP LOCKED) dan pembayaran hanya bisa masuk satu settlement (BC-42).
 */
let running = false;

const runOnce = async () => {
  if (running) return; // jangan tumpuk bila satu putaran lebih lama dari interval
  running = true;
  try {
    const { succeeded, failed } = await runSettlements();
    if (succeeded || failed) console.info(`[job:settlement] success=${succeeded}, failed=${failed}`);
  } catch (err) {
    console.error('[job:settlement] gagal:', err.message);
  } finally {
    running = false;
  }
};

export const startSettlementJob = () => {
  const timer = setInterval(runOnce, env.settlement.jobIntervalSec * 1000);
  timer.unref();
  return () => clearInterval(timer);
};
