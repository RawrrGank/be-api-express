import { NotificationType, PaymentReviewReason } from '../../constants/enums.js';
import { paymentEvents } from '../../lib/payment-events.js';
import { AppError } from '../../utils/app-error.js';
import { toOffset } from '../../utils/pagination.js';
import * as merchantRepo from '../merchant/merchant.repository.js';
import { reviewReasonOf } from '../payments/payments.constants.js';
import * as paymentsRepo from '../payments/payments.repository.js';
import * as repo from './notifications.repository.js';

/**
 * Kirim notifikasi ke user (insert ke DB) dengan retry maks 3 (NOTIF-05).
 * Fire-and-forget: pemanggil wajib .catch(() => {}) agar tidak menggagalkan alur utama.
 */
export const sendNotification = async (userId, type, title, body, link = null) => {
  for (let i = 0; i < 3; i++) {
    try {
      await repo.insert({ userId, type, title, body, link });
      return;
    } catch (err) {
      if (i === 2) console.error('[notif] gagal kirim:', err.message);
    }
  }
};

/** " di outlet X"; kosong bila outlet pembayaran tidak diketahui (data lama). */
const atOutlet = async (paymentId) => {
  const payment = paymentId ? await paymentsRepo.findPaymentById(paymentId) : null;
  return payment?.outletName ? ` di outlet ${payment.outletName}` : '';
};

// PAYMENT_RECEIVED: listener dipasang saat modul diimpor (saat routes/index.js dijalankan).
paymentEvents.on('payment.succeeded', async ({ paymentId, merchantId, amount }) => {
  try {
    const merchant = await merchantRepo.findMerchantById(merchantId);
    if (!merchant) return;
    // Link ke detail pembayaran agar aplikasi mobile bisa membuka Detail Transaksi saat notifikasi diketuk.
    await sendNotification(
      merchant.ownerUserId,
      NotificationType.PAYMENT_RECEIVED,
      'Pembayaran Diterima',
      `Pembayaran sebesar Rp ${Number(amount).toLocaleString('id-ID')}${await atOutlet(paymentId)} telah diterima`,
      paymentId ? `/payments/${paymentId}` : null,
    );
  } catch (err) {
    console.error('[notif] payment.succeeded handler:', err.message);
  }
});

const REVIEW_REASON_TEXT = {
  [PaymentReviewReason.LATE]: 'dibayar setelah QR berakhir',
  [PaymentReviewReason.AMOUNT_MISMATCH]: 'nominalnya berbeda dengan tagihan',
  [PaymentReviewReason.DOUBLE_PAYMENT]: 'QR ini sudah pernah dibayar',
};

// PAYMENT_NEEDS_REVIEW (NOTIF-08): uang masuk tetapi tidak bisa diterapkan ke tagihan asal.
paymentEvents.on('payment.needsReview', async ({ paymentId, merchantId, amount, reason }) => {
  try {
    const merchant = await merchantRepo.findMerchantById(merchantId);
    if (!merchant) return;
    await sendNotification(
      merchant.ownerUserId,
      NotificationType.PAYMENT_NEEDS_REVIEW,
      'Pembayaran Perlu Ditinjau',
      `Pembayaran sebesar Rp ${Number(amount).toLocaleString('id-ID')}${await atOutlet(paymentId)} perlu ditinjau: ${REVIEW_REASON_TEXT[reviewReasonOf(reason)]}`,
      `/payments/${paymentId}`,
    );
  } catch (err) {
    console.error('[notif] payment.needsReview handler:', err.message);
  }
});

/** GET /notifications */
export const listNotifications = async (userId, { unreadOnly = false, page, size }) => {
  const { items, total } = await repo.list({ userId, unreadOnly, ...toOffset({ page, size }) });
  return { items, pageInfo: { page, size, total } };
};

/** POST /notifications/read-all */
export const markAllRead = async (userId) => {
  const updated = await repo.markAllRead(userId);
  return { updated };
};

/** PATCH /notifications/:id/read */
export const markOneRead = async (userId, notificationId) => {
  await repo.markOneRead(notificationId, userId);
  const notif = await repo.findById(notificationId, userId);
  if (!notif) throw AppError.notFound('Notifikasi tidak ditemukan');
  return notif;
};
