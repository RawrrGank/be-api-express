import { randomUUID } from 'node:crypto';
import { env } from '../../config/env.js';
import { PaymentMethod, PaymentSource, PaymentStatus as P, QrMode, Role } from '../../constants/enums.js';
import { ErrorCode, FieldErrorCode } from '../../constants/error-codes.js';
import { withTransaction } from '../../lib/oracle.js';
import { emitPaymentEvent } from '../../lib/payment-events.js';
import { cpmPayment, cpmQuery, inquiryPayment, isProviderConfigured, ProviderError } from '../../lib/qris-provider.js';
import { AppError } from '../../utils/app-error.js';
import { earliestFilterDate } from '../../utils/datetime.js';
import { parseSnapAmount } from '../../utils/money.js';
import { toOffset } from '../../utils/pagination.js';
import { buildDynamicEmv } from '../../utils/qris.js';
import { isUniqueViolation } from '../../utils/sql.js';
import * as merchantRepo from '../merchant/merchant.repository.js';
import * as posRepo from '../pos/pos.repository.js';
import * as qrisRepo from '../qris/qris.repository.js';
import {
  computeMdr,
  DYNAMIC_QRIS_TTL_SEC,
  generatePartnerReferenceNo,
  paidWithinValidity,
  SNAP_STATUS_NO_CHANGE,
  SNAP_STATUS_PENDING,
  SNAP_STATUS_SUCCESS,
  wibDate,
} from './payments.constants.js';
import { toDynamicQris, toOrderPayment, toPayment, toPaymentListItem } from './payments.mapper.js';
import * as repo from './payments.repository.js';

/**
 * Inti uang (M3). Semua perubahan status pembayaran lewat fungsi di sini agar aturan sama untuk
 * callback SNAP, inquiry manual, dan job kedaluwarsa:
 * - PENDING → SUCCESS hanya bila dibayar dalam validityPeriod (QR-03); order tertaut → PAID (BC-34).
 * - PENDING → EXPIRED / CANCELLED; order tertaut ikut EXPIRED / CANCELLED (BC-34). Reservasi stok dihitung dari
 *   order PENDING, sehingga perubahan status order melepas reservasi (BC-23).
 * - CPM (QR-16) PENDING → FAILED; order tertaut → CANCELLED + stok dilepas. CPM PENDING tidak bisa dibatalkan pengguna.
 * - Callback beda nominal / terlambat tidak mengubah transaksi; dicatat sebagai pembayaran NEEDS_REVIEW
 *   tersendiri yang menunjuk pembayaran asal (QR-13/14).
 */

const notFound = () => AppError.notFound('Pembayaran tidak ditemukan');
const invalidTransition = (message) => AppError.conflict(ErrorCode.INVALID_STATUS_TRANSITION, message);

/** CPM PENDING mungkin sudah mendebit pelanggan & tak punya callback penyelamat → hanya penyedia/job yang menuntaskan (POS-05). */
const assertNotPendingCpm = (payment) => {
  if (payment.qrMode === QrMode.CPM && payment.status === P.PENDING) {
    throw invalidTransition('Pembayaran QRIS CPM sedang dikonfirmasi penyedia dan tidak dapat dibatalkan');
  }
};

// ---------------- Merchant & master data ----------------

/** merchantId pengguna: dari token, atau dicari ulang (token OWNER sebelum refresh pasca-APPROVE). */
export const resolveMerchantId = async (authUser) => {
  if (authUser.merchantId) return authUser.merchantId;
  if (authUser.role !== Role.OWNER) return null;
  return (await merchantRepo.findMerchantByOwner(authUser.userId))?.id ?? null;
};

const requireMerchantId = async (authUser) => {
  const merchantId = await resolveMerchantId(authUser);
  if (!merchantId) throw AppError.notFound('Merchant belum aktif');
  return merchantId;
};

/** MDR menurut skala merchant & tarif yang berlaku pada tanggal transaksi (QR-08). */
const mdrFor = async (scale, amount, atIso, conn) => {
  const tariff = await repo.findMdrTariff(scale ?? 'MIKRO', wibDate(atIso ?? new Date()), conn);
  return tariff ? computeMdr(amount, tariff) : null;
};

const mdrOfPayment = async (payment) => {
  if (payment.method !== PaymentMethod.QRIS) return null;
  if (payment.mdrRate != null) {
    return { ratePercent: payment.mdrRate, mdrAmount: payment.mdrAmount, netAmount: payment.netAmount };
  }
  const merchant = await qrisRepo.findMerchantQrisById(payment.merchantId);
  return mdrFor(merchant?.scale, payment.amount, payment.createdAt);
};

/** BC-37: nominal QRIS dalam batas master data. */
const assertAmountWithinLimits = async (amount, field = 'amount') => {
  const { min, max } = await repo.findNominalLimits();
  if (!Number.isInteger(amount) || amount < min || amount > max) {
    throw AppError.validation([
      {
        field,
        code: amount < min ? FieldErrorCode.TOO_SMALL : FieldErrorCode.TOO_LARGE,
        message: `Nominal QRIS harus antara Rp${min.toLocaleString('id-ID')} dan Rp${max.toLocaleString('id-ID')}`,
      },
    ]);
  }
};

/** QR-16: batas nominal CPM per transaksi (selaras Livin', default Rp5jt). */
const assertCpmAmount = (amount) => {
  const max = env.qris.cpmMaxAmount;
  if (amount > max) {
    throw AppError.validation([
      { field: 'amount', code: FieldErrorCode.TOO_LARGE, message: `Nominal QRIS CPM maksimal Rp${max.toLocaleString('id-ID')}` },
    ]);
  }
};

const isoOrNull = (t) => (t ? new Date(t).toISOString() : null);

// ---------------- Pembuatan pembayaran ----------------

const MAX_REF_ATTEMPTS = 5;

/** Sisipkan QRIS dinamis PENDING 15 menit. Mengembalikan id. */
const insertDynamicPayment = async ({ merchant, outletId = null, amount, source, orderId = null, createdBy, notes = null }, conn) => {
  for (let attempt = 1; ; attempt += 1) {
    const id = randomUUID();
    const partnerReferenceNo = generatePartnerReferenceNo();
    const qrString = buildDynamicEmv({
      nmid: merchant.nmid,
      merchantName: merchant.displayNameQris ?? merchant.businessName,
      city: merchant.city,
      mcc: merchant.mcc,
      amount,
      partnerReferenceNo,
    });
    try {
      await repo.insertPayment(
        {
          id,
          merchantId: merchant.merchantId,
          outletId,
          orderId,
          source,
          method: PaymentMethod.QRIS,
          amount,
          status: P.PENDING,
          partnerReferenceNo,
          qrString,
          validitySec: DYNAMIC_QRIS_TTL_SEC,
          notes,
          createdBy,
        },
        conn,
      );
      return id;
    } catch (err) {
      if (isUniqueViolation(err, 'UX_PAYMENTS_PARTNERREF') && attempt < MAX_REF_ATTEMPTS) continue;
      throw err;
    }
  }
};

/** POST /qris/dynamic — Terima Pembayaran (QR-09). outletId kosong = outlet utama (BC-48). Merchant ACTIVE dijamin middleware. */
export const createDynamicQris = async (authUser, { amount, note, outletId }) => {
  const merchantId = await requireMerchantId(authUser);
  const merchant = outletId
    ? await qrisRepo.findOutletQrisForMerchant(merchantId, outletId)
    : await qrisRepo.findMerchantQrisById(merchantId);
  if (!merchant) {
    throw outletId
      ? AppError.notFound('Outlet tidak ditemukan', ErrorCode.OUTLET_NOT_FOUND)
      : AppError.notFound('QRIS merchant belum tersedia');
  }
  if (merchant.outletStatus !== 'ACTIVE') throw AppError.conflict(ErrorCode.OUTLET_INACTIVE, 'Outlet sedang nonaktif');
  await assertAmountWithinLimits(amount);
  const id = await insertDynamicPayment({
    merchant,
    outletId: merchant.outletId,
    amount,
    source: PaymentSource.TERIMA_PEMBAYARAN,
    createdBy: authUser.userId,
    notes: note ?? null,
  });
  return toDynamicQris(await repo.findPaymentById(id));
};

// ---------------- QRIS CPM (QR-16) ----------------

/** Penyedia wajib ada untuk CPM (panggilan sinkron); 503 lebih dulu agar tak menyisakan baris PENDING yatim. */
export const assertCpmAvailable = () => {
  if (!isProviderConfigured()) throw new AppError(503, ErrorCode.SERVICE_UNAVAILABLE, 'Penyedia QRIS belum dikonfigurasi');
};

/** Idempotensi CPM: requestId = id pembayaran. null bila belum dipakai; dipakai transaksi lain → 409. */
export const findCpmByRequestId = async (merchantId, requestId, conn) => {
  const payment = requestId ? await repo.findPaymentById(requestId, conn) : null;
  if (payment && (payment.merchantId !== merchantId || payment.qrMode !== QrMode.CPM)) {
    throw AppError.conflict(ErrorCode.CONFLICT, 'requestId sudah dipakai transaksi lain');
  }
  return payment;
};

/**
 * Sisipkan transaksi CPM PENDING (tanpa qrString / validityPeriod — bukan QR yang merchant tampilkan).
 * Mengembalikan data yang dibutuhkan chargeCpm.
 */
const insertCpmPending = async (
  { merchant, amount, createdBy, notes = null, requestId, orderId = null, source = PaymentSource.TERIMA_PEMBAYARAN },
  conn,
) => {
  for (let attempt = 1; ; attempt += 1) {
    const id = requestId ?? randomUUID();
    const partnerReferenceNo = generatePartnerReferenceNo();
    try {
      await repo.insertPayment(
        {
          id,
          merchantId: merchant.merchantId,
          outletId: merchant.outletId,
          orderId,
          source,
          method: PaymentMethod.QRIS,
          amount,
          status: P.PENDING,
          qrMode: QrMode.CPM,
          partnerReferenceNo,
          notes,
          createdBy,
        },
        conn,
      );
      return { paymentId: id, partnerReferenceNo, amount, nmid: merchant.nmid };
    } catch (err) {
      if (isUniqueViolation(err, 'UX_PAYMENTS_PARTNERREF') && attempt < MAX_REF_ATTEMPTS) continue;
      throw err;
    }
  }
};

/**
 * Terapkan hasil penyedia CPM pada transaksi PENDING terkunci:
 *  00 → SUCCESS (reuse settleSuccess: MDR & order); 06 atau failByTtl → FAILED (order tertaut CANCELLED, stok
 *  dilepas, BC-34); selain itu tetap PENDING.
 * @returns {Promise<{ outcome: string|null, event: object|null }>}
 */
const commitCpmResult = async (conn, locked, result, failByTtl) => {
  if (result?.status === SNAP_STATUS_SUCCESS) {
    const event = await settleSuccess(conn, locked, {
      referenceNo: result.referenceNo,
      paidAtIso: isoOrNull(result.paidTime),
      issuerName: result.issuerName,
      issuerRrn: result.issuerRrn,
      fromCallback: false,
    });
    return { outcome: P.SUCCESS, event };
  }
  if (result?.status === SNAP_STATUS_NO_CHANGE || failByTtl) {
    const changed = await repo.markPaymentFailed(locked.id, conn);
    if (changed && locked.orderId) {
      await repo.updateLinkedOrderStatus(locked.orderId, 'CANCELLED', conn);
      await posRepo.releaseOrderStock(locked.orderId, conn);
    }
    return {
      outcome: changed ? P.FAILED : null,
      event: changed ? ['payment.failed', { paymentId: locked.id, merchantId: locked.merchantId, orderId: locked.orderId }] : null,
    };
  }
  return { outcome: P.PENDING, event: null };
};

/** Terapkan hasil CPM dalam transaksi (baris dikunci & dicek ulang). failByTtl hanya dipakai job. */
const applyCpm = async (paymentId, result, { failByTtl = false } = {}) => {
  const { outcome, event } = await withTransaction(async (conn) => {
    const locked = await repo.findPaymentById(paymentId, conn, { forUpdate: true });
    if (!locked || locked.status !== P.PENDING) return { outcome: locked?.status ?? null, event: null };
    return commitCpmResult(conn, locked, result, failByTtl);
  });
  emitAll([event]);
  return outcome;
};

/**
 * Tagih QR pelanggan ke penyedia untuk pembayaran CPM PENDING yang SUDAH di-commit (di luar transaksi DB: HTTP tak
 * boleh memegang lock). Galat penyedia = hasil tak pasti → tetap PENDING, job yang menuntaskan (QR-16).
 */
export const chargeCpm = async ({ paymentId, partnerReferenceNo, amount, nmid }, qrContent) => {
  let result;
  try {
    result = await cpmPayment({ partnerReferenceNo, qrContent, amount, merchantId: nmid });
  } catch (err) {
    console.error(`[qris-cpm] payment ${paymentId} belum pasti: ${err.message}`);
    return;
  }

  // 03 pending → poll qr-cpm-query beberapa kali (shortcut: tanpa jeda; naikkan ke polling berjeda bila penyedia
  // nyata butuh waktu settle). Query gagal = hasil tak pasti → berhenti, biarkan PENDING.
  let attempts = env.qris.cpmSyncPollAttempts;
  while (result.status === SNAP_STATUS_PENDING && attempts > 0) {
    try {
      result = await cpmQuery({ partnerReferenceNo, referenceNo: result.referenceNo });
    } catch {
      break;
    }
    attempts -= 1;
  }

  await applyCpm(paymentId, result);
};

/** Kasir hanya boleh mengakses pembayaran yang dibuatnya sendiri di outletnya (POS-13), sama seperti order; selain itu 404. */
const assertCashierOwns = (authUser, payment) => {
  if (authUser.role === Role.CASHIER && (payment.outletId !== authUser.outletId || payment.createdBy !== authUser.userId)) throw notFound();
  return payment;
};

/**
 * POST /qris/cpm (QR-16): kasir memindai QR pelanggan → backend kirim ke penyedia (CPM, SC 60).
 * Hasil sinkron: 00 → SUCCESS; 06 → FAILED; 03 → poll qr-cpm-query singkat lalu PENDING (job menuntaskan).
 * Penyedia timeout/upstream = hasil tak pasti → tetap PENDING (hindari dobel debit). outletId kosong = outlet utama.
 * requestId yang sama → pembayaran pertama dikembalikan tanpa menagih ulang.
 */
export const createCpmPayment = async (authUser, { amount, qrContent, note, outletId, requestId }) => {
  assertCpmAvailable();
  const merchantId = await requireMerchantId(authUser);
  const view = async (payment) => toPayment(payment, await mdrOfPayment(payment));
  const replay = await findCpmByRequestId(merchantId, requestId);
  if (replay) return view(assertCashierOwns(authUser, replay));
  // CASHIER dikunci ke outlet penempatannya (klaim JWT menang atas outletId request, sama seperti QRIS statis).
  if (authUser.role === Role.CASHIER) {
    if (!authUser.outletId) throw AppError.forbidden('Outlet kasir tidak ditemukan', ErrorCode.OUTLET_INACTIVE);
    outletId = authUser.outletId;
  }
  const merchant = outletId
    ? await qrisRepo.findOutletQrisForMerchant(merchantId, outletId)
    : await qrisRepo.findMerchantQrisById(merchantId);
  if (!merchant) {
    throw outletId
      ? AppError.notFound('Outlet tidak ditemukan', ErrorCode.OUTLET_NOT_FOUND)
      : AppError.notFound('QRIS merchant belum tersedia');
  }
  if (merchant.outletStatus !== 'ACTIVE') throw AppError.conflict(ErrorCode.OUTLET_INACTIVE, 'Outlet sedang nonaktif');
  await assertAmountWithinLimits(amount);
  assertCpmAmount(amount);

  let charge;
  try {
    charge = await insertCpmPending({ merchant, amount, createdBy: authUser.userId, notes: note ?? null, requestId });
  } catch (err) {
    // Request ganda bersamaan: yang kalah insert mengembalikan pembayaran milik yang menang.
    const winner = isUniqueViolation(err) ? await findCpmByRequestId(merchantId, requestId) : null;
    if (!winner) throw err;
    return view(assertCashierOwns(authUser, winner));
  }
  await chargeCpm(charge, qrContent);
  return view(await repo.findPaymentById(charge.paymentId));
};

/**
 * Antarmuka untuk checkout QRIS POS (M5, POS-04). Dipanggil DI DALAM transaksi order (conn), setelah order dibuat.
 * @returns {Promise<{paymentId, status, qrString, validityPeriod, partnerReferenceNo}>}
 */
export const createForOrder = async (conn, { merchantId, outletId, orderId, amount, createdBy }) => {
  const merchant = await qrisRepo.findOutletQrisForMerchant(merchantId, outletId, conn);
  if (!merchant) throw AppError.notFound('QRIS merchant belum tersedia');
  await assertAmountWithinLimits(amount);
  const id = await insertDynamicPayment({ merchant, outletId, amount, source: PaymentSource.POS, orderId, createdBy }, conn);
  const payment = await repo.findPaymentById(id, conn);
  return { ...toOrderPayment(payment), partnerReferenceNo: payment.partnerReferenceNo };
};

/**
 * Antarmuka untuk checkout QRIS CPM POS (POS-19). Dipanggil DI DALAM transaksi order (conn); penagihan ke penyedia
 * lewat chargeCpm SETELAH commit.
 */
export const createCpmForOrder = async (conn, { merchantId, outletId, orderId, amount, createdBy, requestId }) => {
  const merchant = await qrisRepo.findOutletQrisForMerchant(merchantId, outletId, conn);
  if (!merchant) throw AppError.notFound('QRIS merchant belum tersedia');
  await assertAmountWithinLimits(amount);
  assertCpmAmount(amount);
  return insertCpmPending({ merchant, amount, createdBy, requestId, orderId, source: PaymentSource.POS }, conn);
};

/**
 * Antarmuka untuk checkout tunai POS (M5, POS-03): catatan pembayaran CASH langsung SUCCESS (BC-12);
 * tidak muncul di mutasi QRIS maupun analitik (filter method = QRIS).
 */
export const createCashForOrder = async (conn, { merchantId, outletId, orderId, amount, createdBy }) => {
  const id = randomUUID();
  await repo.insertPayment(
    {
      id,
      merchantId,
      outletId,
      orderId,
      source: PaymentSource.POS,
      method: PaymentMethod.CASH,
      amount,
      status: P.SUCCESS,
      createdBy,
    },
    conn,
  );
  return toOrderPayment(await repo.findPaymentById(id, conn));
};

// ---------------- Transisi status (dipakai webhook, inquiry, job, order) ----------------

/**
 * PENDING → SUCCESS dalam transaksi `conn` (baris sudah dikunci). Order tertaut → PAID (BC-34).
 * @returns {Promise<object|null>} event untuk dipancarkan setelah commit
 */
export const settleSuccess = async (conn, payment, { referenceNo, paidAtIso, issuerName, issuerRrn, fromCallback }) => {
  const merchant = await qrisRepo.findMerchantQrisById(payment.merchantId, conn);
  const mdr = await mdrFor(merchant?.scale, payment.amount, payment.createdAt, conn);
  const changed = await repo.markPaymentSuccess(
    payment.id,
    {
      referenceNo,
      paidAtIso,
      issuerName,
      issuerRrn,
      fromCallback,
      mdrRate: mdr?.ratePercent,
      mdrAmount: mdr?.mdrAmount,
      netAmount: mdr?.netAmount,
    },
    conn,
  );
  if (!changed) return null;
  if (payment.orderId) await repo.updateLinkedOrderStatus(payment.orderId, 'PAID', conn);
  return [
    'payment.succeeded',
    { paymentId: payment.id, merchantId: payment.merchantId, orderId: payment.orderId, source: payment.source, amount: payment.amount },
  ];
};

/** PENDING → EXPIRED / CANCELLED; order tertaut ikut (BC-34). Stok reservasi POS dilepas. */
export const closePayment = async (conn, payment, status) => {
  const changed = await repo.markPaymentClosed(payment.id, status, conn);
  if (!changed) return null;
  if (payment.orderId) {
    await repo.updateLinkedOrderStatus(payment.orderId, status === P.EXPIRED ? 'EXPIRED' : 'CANCELLED', conn);
    await posRepo.releaseOrderStock(payment.orderId, conn);
  }
  return [
    status === P.EXPIRED ? 'payment.expired' : 'payment.cancelled',
    { paymentId: payment.id, merchantId: payment.merchantId, orderId: payment.orderId },
  ];
};

/**
 * Catat pembayaran NEEDS_REVIEW (QR-13/14) untuk uang yang masuk tetapi tidak bisa diterapkan ke transaksi asal.
 * Idempoten per referenceNo penyedia. Mengembalikan event atau null bila sudah tercatat.
 */
export const recordNeedsReview = async (conn, { merchantId, outletId, source, relatedPaymentId, amount, referenceNo, reason, issuerName, issuerRrn }) => {
  const existing = await repo.findPaymentsByReferenceNo(merchantId, referenceNo, conn);
  if (existing.some((p) => p.status === P.NEEDS_REVIEW)) return null;
  const id = randomUUID();
  await repo.insertPayment(
    {
      id,
      merchantId,
      outletId,
      source,
      method: PaymentMethod.QRIS,
      amount,
      status: P.NEEDS_REVIEW,
      referenceNo,
      notes: reason,
      relatedPaymentId,
      issuerName,
      issuerRrn,
      fromCallback: true,
    },
    conn,
  );
  return ['payment.needsReview', { paymentId: id, merchantId, relatedPaymentId, amount, reason }];
};

export const emitAll = (events) => {
  for (const ev of events) if (ev) emitPaymentEvent(...ev);
};

/** Nominal inquiry "10000.00" → rupiah; null bila penyedia tidak mengirim nominal. Format rusak = tidak cocok (NaN). */
const inquiryAmount = (amountValue) => {
  if (amountValue == null) return null;
  try {
    return parseSnapAmount(String(amountValue));
  } catch {
    return Number.NaN;
  }
};

/** Inquiry penyedia → { paid, paidInTime, paidTime, paidAmount, amountMismatch } untuk pembayaran QRIS dinamis. */
const inquire = async (payment) => {
  const result = await inquiryPayment({ partnerReferenceNo: payment.partnerReferenceNo, referenceNo: payment.referenceNo });
  const paid = result.status === SNAP_STATUS_SUCCESS;
  // QR-13: nominal beda tidak boleh melunasi tagihan (sama dengan jalur webhook). Nominal tidak dikirim → percaya status.
  const paidAmount = inquiryAmount(result.amountValue);
  const amountMismatch = paid && paidAmount !== null && paidAmount !== payment.amount;
  return {
    paid,
    amountMismatch,
    paidAmount: amountMismatch ? paidAmount : payment.amount,
    paidInTime: paid && !amountMismatch && paidWithinValidity(result.paidTime, payment.validityPeriod),
    paidTime: result.paidTime,
    referenceNo: result.raw?.originalReferenceNo ?? result.raw?.referenceNo ?? null,
  };
};

/** 503, bukan 502/504: proxy di depan API (Cloudflare) mengganti isi respons 502/504 sehingga kode galat JSON hilang. */
const toUpstreamError = (err) => {
  if (!(err instanceof ProviderError)) return err;
  if (err.kind === 'TIMEOUT') return new AppError(503, ErrorCode.UPSTREAM_TIMEOUT, 'Penyedia QRIS tidak merespons. Silakan coba lagi.');
  return new AppError(503, ErrorCode.UPSTREAM_ERROR, 'Penyedia QRIS sedang bermasalah. Silakan coba lagi.');
};

// ---------------- Endpoint ----------------

/** GET /payments (QR-10): default SUCCESS saja; maksimal 6 bulan ke belakang (BC-39); batas hari WIB (BC-38). */
export const listPayments = async (authUser, { outletId, source, status, dateFrom, dateTo, page, size }) => {
  const merchantId = await requireMerchantId(authUser);
  const earliest = earliestFilterDate(new Date());
  const fromDate = dateFrom ? new Date(`${dateFrom}T00:00:00+07:00`) : earliest;
  if (fromDate < new Date(`${wibDate(earliest)}T00:00:00+07:00`)) {
    throw AppError.validation([
      { field: 'dateFrom', code: FieldErrorCode.TOO_SMALL, message: 'Filter paling jauh 6 bulan ke belakang (BC-39)' },
    ]);
  }
  const toIso = dateTo ? new Date(new Date(`${dateTo}T00:00:00+07:00`).getTime() + 86_400_000).toISOString() : null;

  const { items, total } = await repo.listPayments({
    merchantId,
    outletId,
    source,
    status: status ?? P.SUCCESS,
    fromIso: fromDate.toISOString(),
    toIso,
    ...toOffset({ page, size }),
  });
  return { items: items.map(toPaymentListItem), pageInfo: { page, size, total } };
};

/** Pembayaran milik merchant pengguna; kasir hanya pembayaran POS miliknya (BC-28/30, POS-13). */
const findOwnPayment = async (authUser, paymentId) => {
  const merchantId = await resolveMerchantId(authUser);
  const payment = merchantId ? await repo.findPaymentForMerchant(paymentId, merchantId) : null;
  if (!payment) throw notFound();
  // Kasir hanya boleh pembayaran POS, kecuali QRIS CPM (QR-16) yang memang alur kasir — agar bisa polling status PENDING.
  if (authUser.role === Role.CASHIER && payment.source !== PaymentSource.POS && payment.qrMode !== QrMode.CPM) throw notFound();
  return assertCashierOwns(authUser, payment);
};

/** GET /payments/{id} (QR-11). */
export const getPayment = async (authUser, paymentId) => {
  const payment = await findOwnPayment(authUser, paymentId);
  return toPayment(payment, await mdrOfPayment(payment));
};

/** POST /payments/{id}/inquiry (POS-14): cek ke penyedia; bila lunas dalam masa berlaku → SUCCESS. */
export const inquiryPaymentStatus = async (authUser, paymentId) => {
  const payment = await findOwnPayment(authUser, paymentId);
  const unchanged = { paymentId: payment.id, status: payment.status, updated: false };
  if (payment.status !== P.PENDING || payment.method !== PaymentMethod.QRIS) return unchanged;
  // CPM diselesaikan lewat cpmQuery (alur sinkron + job), bukan inquire() MPM. Biarkan job yang menuntaskan.
  if (payment.qrMode === QrMode.CPM) return unchanged;

  let result;
  try {
    result = await inquire(payment);
  } catch (err) {
    // Penyedia baru mengenal QR setelah dibayar: "tidak ditemukan" = belum ada pembayaran, bukan gangguan.
    if (err instanceof ProviderError && err.kind === 'NOT_FOUND') return unchanged;
    throw toUpstreamError(err);
  }
  if (!result.paidInTime) return unchanged;

  const event = await withTransaction(async (conn) => {
    const locked = await repo.findPaymentById(payment.id, conn, { forUpdate: true });
    if (locked.status !== P.PENDING) return null;
    return settleSuccess(conn, locked, { referenceNo: result.referenceNo, paidAtIso: result.paidTime ? new Date(result.paidTime).toISOString() : null });
  });
  emitAll([event]);
  const fresh = await repo.findPaymentById(payment.id);
  return { paymentId: fresh.id, status: fresh.status, updated: fresh.status !== payment.status };
};

/** POST /payments/{id}/cancel (QR-09): hanya Terima Pembayaran PENDING. */
export const cancelPayment = async (authUser, paymentId) => {
  const payment = await findOwnPayment(authUser, paymentId);
  if (payment.source !== PaymentSource.TERIMA_PEMBAYARAN) {
    throw invalidTransition('Pembayaran POS dibatalkan lewat pembatalan order');
  }
  assertNotPendingCpm(payment);
  if (payment.status !== P.PENDING) throw invalidTransition(`Pembayaran berstatus ${payment.status} tidak dapat dibatalkan`);

  const event = await withTransaction(async (conn) => {
    const locked = await repo.findPaymentById(payment.id, conn, { forUpdate: true });
    if (locked.status !== P.PENDING) throw invalidTransition(`Pembayaran berstatus ${locked.status} tidak dapat dibatalkan`);
    return closePayment(conn, locked, P.CANCELLED);
  });
  emitAll([event]);
  const fresh = await repo.findPaymentById(payment.id);
  return toPayment(fresh, await mdrOfPayment(fresh));
};

/**
 * Batalkan pembayaran QRIS milik order (M5, POS-05) di dalam transaksi order. Order diubah pemanggil.
 * @returns event atau null (sudah tidak PENDING); CPM PENDING → 409
 */
export const cancelForOrder = async (conn, paymentId) => {
  const payment = await repo.findPaymentById(paymentId, conn, { forUpdate: true });
  if (!payment || payment.status !== P.PENDING) return null;
  assertNotPendingCpm(payment);
  const changed = await repo.markPaymentClosed(payment.id, P.CANCELLED, conn);
  return changed ? ['payment.cancelled', { paymentId, merchantId: payment.merchantId, orderId: payment.orderId }] : null;
};

// ---------------- Job kedaluwarsa (QR-06) ----------------

/**
 * Proses satu QR dinamis PENDING yang lewat validityPeriod: satu kali inquiry; lunas tepat waktu → SUCCESS,
 * selain itu EXPIRED (order ikut EXPIRED, reservasi stok lepas). Lunas tapi terlambat → juga NEEDS_REVIEW.
 * Penyedia tidak terjangkau / belum dikonfigurasi → EXPIRED (callback yang datang kemudian → NEEDS_REVIEW, QR-14).
 * @returns {Promise<'SUCCESS'|'EXPIRED'|null>}
 */
export const expireOne = async (paymentId) => {
  const payment = await repo.findPaymentById(paymentId);
  if (!payment || payment.status !== P.PENDING || !payment.validityPassed) return null;

  let result = null;
  if (isProviderConfigured()) {
    try {
      result = await inquire(payment);
    } catch (err) {
      console.error(`[job:qris-expiry] inquiry ${payment.id} gagal: ${err.message}`);
    }
  }

  const { outcome, events } = await withTransaction(async (conn) => {
    const locked = await repo.findPaymentById(paymentId, conn, { forUpdate: true });
    if (locked.status !== P.PENDING) return { outcome: null, events: [] };
    if (result?.paidInTime) {
      const ev = await settleSuccess(conn, locked, {
        referenceNo: result.referenceNo,
        paidAtIso: result.paidTime ? new Date(result.paidTime).toISOString() : null,
      });
      return { outcome: P.SUCCESS, events: [ev] };
    }
    const evs = [await closePayment(conn, locked, P.EXPIRED)];
    if (result?.paid && result.referenceNo) {
      evs.push(
        await recordNeedsReview(conn, {
          merchantId: locked.merchantId,
          outletId: locked.outletId,
          source: locked.source,
          relatedPaymentId: locked.id,
          amount: Number.isFinite(result.paidAmount) ? result.paidAmount : locked.amount,
          referenceNo: result.referenceNo,
          reason: result.amountMismatch
            ? 'Nominal inquiry berbeda dengan tagihan (QR-13)'
            : 'Dibayar setelah masa berlaku QR (QR-03)',
        }),
      );
    }
    return { outcome: P.EXPIRED, events: evs };
  });
  emitAll(events);
  return outcome;
};

export const expireDuePayments = async () => {
  const counts = { SUCCESS: 0, EXPIRED: 0 };
  for (const id of await repo.findExpiredPendingIds()) {
    const outcome = await expireOne(id);
    if (outcome) counts[outcome] += 1;
  }
  return counts;
};

/**
 * Tuntaskan satu transaksi CPM PENDING (QR-16): query penyedia; 00 → SUCCESS, 06 → FAILED,
 * masih pending / tidak dikenal penyedia tapi umur > CPM_PENDING_TTL_SEC → FAILED (CPM tak punya validityPeriod).
 * @returns {Promise<'SUCCESS'|'FAILED'|null>}
 */
export const finalizeCpmOne = async (paymentId) => {
  const payment = await repo.findPaymentById(paymentId);
  if (!payment || payment.status !== P.PENDING || payment.qrMode !== QrMode.CPM) return null;

  let result = null;
  if (isProviderConfigured()) {
    try {
      result = await cpmQuery({ partnerReferenceNo: payment.partnerReferenceNo, referenceNo: payment.referenceNo });
    } catch (err) {
      console.error(`[job:qris-cpm] query ${payment.id} gagal: ${err.message}`);
      // Penyedia menjawab "tidak dikenal" = permintaan bayar tak pernah sampai: tak ada debit, boleh gagal setelah TTL.
      if (err.kind === 'NOT_FOUND') result = { status: '' };
    }
  }
  // TTL hanya boleh menggagalkan bila penyedia terjangkau & masih pending (result non-null). Penyedia tak terjangkau →
  // biarkan PENDING (hindari FAILED palsu atas pembayaran yang mungkin sudah terdebit; tak ada callback penyelamat di CPM).
  const expired = (Date.now() - Date.parse(payment.createdAt)) / 1000 >= env.qris.cpmPendingTtlSec;
  return applyCpm(paymentId, result ?? { status: '' }, { failByTtl: result != null && expired });
};

export const finalizeDueCpmPayments = async () => {
  const counts = { SUCCESS: 0, FAILED: 0 };
  for (const id of await repo.findPendingCpmIds()) {
    const outcome = await finalizeCpmOne(id);
    if (outcome && counts[outcome] != null) counts[outcome] += 1;
  }
  return counts;
};
