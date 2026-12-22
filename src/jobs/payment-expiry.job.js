import { env } from '../config/env.js';
import { expireDuePayments, finalizeDueCpmPayments } from '../modules/payments/payments.service.js';

/**
 * QR-06: setiap menit memproses QRIS dinamis PENDING yang lewat validityPeriod (satu kali inquiry →
 * SUCCESS bila lunas tepat waktu, selain itu EXPIRED + reservasi stok order dilepas).
 * QR-16: sekaligus menuntaskan transaksi CPM PENDING (query penyedia → SUCCESS/FAILED; TTL habis → FAILED).
 * Aman di banyak instance: setiap pembayaran dikunci & dicek ulang statusnya di dalam transaksi.
 */
let running = false;

const runOnce = async () => {
  if (running) return; // jangan tumpuk bila satu putaran lebih lama dari interval
  running = true;
  try {
    const { SUCCESS, EXPIRED } = await expireDuePayments();
    if (SUCCESS || EXPIRED) console.info(`[job:qris-expiry] success=${SUCCESS}, expired=${EXPIRED}`);
    const cpm = await finalizeDueCpmPayments();
    if (cpm.SUCCESS || cpm.FAILED) console.info(`[job:qris-cpm] success=${cpm.SUCCESS}, failed=${cpm.FAILED}`);
  } catch (err) {
    console.error('[job:qris-expiry] gagal:', err.message);
  } finally {
    running = false;
  }
};

export const startPaymentExpiryJob = () => {
  const timer = setInterval(runOnce, env.qris.expiryJobIntervalSec * 1000);
  timer.unref();
  return () => clearInterval(timer);
};
