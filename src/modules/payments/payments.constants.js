import { randomInt } from 'node:crypto';
import { PaymentReviewReason } from '../../constants/enums.js';
import { percentOfRupiah } from '../../utils/money.js';

// Aturan domain pembayaran (QR-03/06/08, BC-15/16/37/40). Murni agar mudah diuji unit.

export const DYNAMIC_QRIS_TTL_SEC = 15 * 60; // QR-03, BC-16
export const SNAP_STATUS_SUCCESS = '00'; // BC-40
export const SNAP_STATUS_PENDING = '03'; // CPM menunggu konfirmasi penyedia (QR-16)
export const SNAP_STATUS_NO_CHANGE = '06'; // QR-15 (MPM: log-only); untuk CPM '06' = gagal → FAILED (QR-16)

/**
 * Estimasi MDR (QR-08): tarif dipilih dari nominal vs threshold dan berlaku untuk SELURUH nominal.
 * Nilai rupiah dibulatkan setengah ke atas (BC-15).
 * @param {number} amount rupiah bulat
 * @param {{ thresholdAmount: number, belowRate: number, aboveRate: number }} tariff tarif dalam persen
 */
export const computeMdr = (amount, tariff) => {
  const ratePercent = Number(amount <= tariff.thresholdAmount ? tariff.belowRate : tariff.aboveRate);
  const mdrAmount = percentOfRupiah(amount, ratePercent);
  return { ratePercent, mdrAmount, netAmount: amount - mdrAmount };
};

/** Tanggal WIB (YYYY-MM-DD) dari waktu ISO — tarif berlaku menurut tanggal transaksi (BC-38/41). */
export const wibDate = (iso = new Date()) =>
  new Date(new Date(iso).getTime() + 7 * 3600 * 1000).toISOString().slice(0, 10);

/**
 * partnerReferenceNo buatan sistem (BC-36), dimuat di tag 62 (≤25): YYMMDDHHmmss WIB + 8 digit acak = 20 karakter.
 */
export const generatePartnerReferenceNo = (now = new Date()) => {
  const wib = new Date(now.getTime() + 7 * 3600 * 1000).toISOString();
  const stamp = wib.slice(2, 19).replace(/[-T:]/g, '');
  const random = Array.from({ length: 8 }, () => randomInt(10)).join('');
  return `${stamp}${random}`;
};

/**
 * Sebab NEEDS_REVIEW dari kalimat di payments.notes, sehingga data lama ikut terbaca. Kode aturan di dalam kurung
 * adalah penandanya: jangan dihapus saat mengubah kalimat di pemanggil recordNeedsReview.
 */
export const reviewReasonOf = (notes) => {
  if (!notes) return null;
  if (notes.includes('(QR-13)')) return PaymentReviewReason.AMOUNT_MISMATCH;
  if (notes.includes('(BC-16)')) return PaymentReviewReason.DOUBLE_PAYMENT;
  return PaymentReviewReason.LATE;
};

/** Pembayaran dianggap tepat waktu bila paidTime tidak melewati validityPeriod (QR-03). */
export const paidWithinValidity = (paidTime, validityPeriod) => {
  if (!validityPeriod) return true;
  const paid = paidTime ? Date.parse(paidTime) : Date.now();
  return Number.isFinite(paid) && paid <= Date.parse(validityPeriod);
};
