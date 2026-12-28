import { PaymentStatus } from '../../constants/enums.js';
import { toJakartaIso } from '../../utils/datetime.js';
import { reviewReasonOf } from './payments.constants.js';

const iso = (v) => (v ? toJakartaIso(v) : null);

/** components.schemas.OutletRef; null untuk pembayaran lama/CASH tanpa outlet. */
const outletRef = (p) => (p.outletId ? { id: p.outletId, code: p.outletCode, name: p.outletName } : null);

/** components.schemas.MdrEstimate (hanya pembayaran QRIS). */
const toMdr = (mdr) =>
  mdr ? { tariffPercent: Number(mdr.ratePercent), mdrAmount: mdr.mdrAmount, netAmount: mdr.netAmount } : undefined;

/** Pembayaran asal & sebab, hanya untuk NEEDS_REVIEW (QR-13/14). */
const reviewFields = (p) => {
  const review = p.status === PaymentStatus.NEEDS_REVIEW;
  return {
    relatedPaymentId: review ? (p.relatedPaymentId ?? null) : null,
    reviewReason: review ? reviewReasonOf(p.notes) : null,
  };
};

/** components.schemas.Payment */
export const toPayment = (p, mdr = null) => ({
  id: p.id,
  source: p.source,
  method: p.method,
  amount: p.amount,
  status: p.status,
  qrMode: p.qrMode ?? 'MPM',
  orderId: p.orderId ?? null,
  referenceNo: p.referenceNo ?? null,
  partnerReferenceNo: p.partnerReferenceNo ?? null,
  // Hanya QRIS yang masih bisa dibayar, agar QR bisa dibuka ulang dari perangkat/sesi lain (QR-03).
  qrString: p.method === 'QRIS' && p.status === 'PENDING' ? (p.qrString ?? null) : null,
  validityPeriod: iso(p.validityPeriod),
  mdr: toMdr(mdr),
  outlet: outletRef(p),
  createdAt: iso(p.createdAt),
  completedAt: iso(p.completedAt),
  settlementId: p.settlementId ?? null,
  // Pada NEEDS_REVIEW kolom notes berisi sebab, bukan catatan pengguna (lihat reviewReason).
  note: p.status === PaymentStatus.NEEDS_REVIEW ? null : (p.notes ?? null),
  ...reviewFields(p),
});

/** components.schemas.PaymentListItem */
export const toPaymentListItem = (p) => ({
  id: p.id,
  source: p.source,
  method: p.method,
  amount: p.amount,
  status: p.status,
  outlet: outletRef(p),
  createdAt: iso(p.createdAt),
  ...reviewFields(p),
});

/** components.schemas.DynamicQris */
export const toDynamicQris = (p) => ({
  paymentId: p.id,
  qrString: p.qrString,
  amount: p.amount,
  validityPeriod: iso(p.validityPeriod),
  status: p.status,
  partnerReferenceNo: p.partnerReferenceNo,
  outlet: outletRef(p),
});

/** components.schemas.OrderPayment — dipakai modul order (M5). */
export const toOrderPayment = (p) => ({
  paymentId: p.id,
  status: p.status,
  qrString: p.method === 'QRIS' ? p.qrString : null,
  validityPeriod: iso(p.validityPeriod),
});
