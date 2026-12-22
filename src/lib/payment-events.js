import { EventEmitter } from 'node:events';

/**
 * Event domain pembayaran (dipancarkan SETELAH commit). Titik sambung untuk modul lain tanpa ketergantungan langsung:
 * - M6 notifikasi (NOTIF-03: pembayaran diterima → OWNER)
 * - WebSocket layar Terima Pembayaran / checkout kasir ("Lunas" ≤ 3 detik)
 *
 * 'payment.succeeded'  → { paymentId, merchantId, orderId, source, amount }
 * 'payment.expired'    → { paymentId, merchantId, orderId }
 * 'payment.cancelled'  → { paymentId, merchantId, orderId }
 * 'payment.failed'     → { paymentId, merchantId, orderId }  (CPM ditolak penyedia / TTL habis, QR-16)
 * 'payment.needsReview'→ { paymentId, merchantId, relatedPaymentId, reason }
 */
export const paymentEvents = new EventEmitter();
paymentEvents.setMaxListeners(50);

/** Pancarkan tanpa membiarkan galat listener menggagalkan alur pembayaran. */
export const emitPaymentEvent = (name, payload) => {
  for (const listener of paymentEvents.listeners(name)) {
    try {
      const result = listener(payload);
      if (result?.catch) result.catch((err) => console.error(`[payment-events] ${name}:`, err.message));
    } catch (err) {
      console.error(`[payment-events] ${name}:`, err.message);
    }
  }
};
