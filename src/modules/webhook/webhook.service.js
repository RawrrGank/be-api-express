import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { env } from '../../config/env.js';
import { PaymentSource, PaymentStatus as P } from '../../constants/enums.js';
import { withTransaction } from '../../lib/oracle.js';
import { getRedis } from '../../lib/redis.js';
import { inquiryPayment, isProviderConfigured } from '../../lib/qris-provider.js';
import { parseSnapAmount } from '../../utils/money.js';
import { isTimestampFresh, verifyNotifySignature, verifyTokenSignature } from '../../utils/snap-signature.js';
import { isUniqueViolation } from '../../utils/sql.js';
import { computeMdr, paidWithinValidity, SNAP_STATUS_SUCCESS, wibDate } from '../payments/payments.constants.js';
import * as paymentsRepo from '../payments/payments.repository.js';
import * as payments from '../payments/payments.service.js';
import * as qrisRepo from '../qris/qris.repository.js';

/**
 * Webhook SNAP BI (QR-05, QR-07, QR-13, QR-14, QR-15). Respons berbentuk SNAP { responseCode, responseMessage }
 * — BUKAN envelope standar. Setiap fungsi mengembalikan { status, body } (status HTTP).
 */

const snap = (status, responseCode, responseMessage, extra = {}) => ({ status, body: { responseCode, responseMessage, ...extra } });

// Kode layanan SNAP: 73 = access token B2B, 52 = notifikasi pembayaran QR MPM.
const TOKEN = {
  ok: (extra) => snap(200, '2007300', 'Successful', extra),
  unauthorized: (why) => snap(401, '4017300', `Unauthorized. [${why}]`),
  invalidField: (field) => snap(400, '4007301', `Invalid Field Format [${field}]`),
  missingField: (field) => snap(400, '4007302', `Invalid Mandatory Field [${field}]`),
};
export const NOTIFY = {
  ok: () => snap(200, '2005200', 'Successful'),
  unauthorized: (why) => snap(401, '4015200', `Unauthorized. [${why}]`),
  invalidField: (field) => snap(400, '4005201', `Invalid Field Format [${field}]`),
  missingField: (field) => snap(400, '4005202', `Invalid Mandatory Field [${field}]`),
  internal: () => snap(500, '5005200', 'General Error'),
};

const tokenKey = (token) => `snap:token:${createHash('sha256').update(token).digest('hex')}`;

// ---------------- Langkah 1: access token B2B ----------------

/** POST /snap/v1.0/access-token/b2b — SHA256withRSA atas `clientId|X-TIMESTAMP` (QR-05). */
export const issueAccessToken = async ({ headers, body }) => {
  const clientKey = headers['x-client-key'];
  const timestamp = headers['x-timestamp'];
  const signature = headers['x-signature'];
  for (const [name, value] of [['X-CLIENT-KEY', clientKey], ['X-TIMESTAMP', timestamp], ['X-SIGNATURE', signature]]) {
    if (!value) return TOKEN.missingField(name);
  }
  if (!body?.grantType) return TOKEN.missingField('grantType');
  if (body.grantType !== 'client_credentials') return TOKEN.invalidField('grantType');
  if (!isTimestampFresh(timestamp, env.qris.webhookToleranceSec)) return TOKEN.unauthorized('X-TIMESTAMP');

  const { snapClientId, snapProviderPublicKey } = env.qris;
  if (!snapClientId || !snapProviderPublicKey) {
    console.warn('[snap] SNAP_CLIENT_ID / SNAP_PROVIDER_PUBLIC_KEY belum dikonfigurasi');
    return TOKEN.unauthorized('Unknown client');
  }
  if (clientKey !== snapClientId) return TOKEN.unauthorized('Unknown client');
  if (!verifyTokenSignature({ clientKey, timestamp, signature, publicKey: snapProviderPublicKey })) {
    return TOKEN.unauthorized('Signature');
  }

  const accessToken = randomBytes(32).toString('base64url');
  const ttl = env.qris.snapAccessTokenTtl;
  await getRedis().set(tokenKey(accessToken), clientKey, { EX: ttl });
  return TOKEN.ok({ accessToken, tokenType: 'Bearer', expiresIn: String(ttl) });
};

// ---------------- Langkah 2: notifikasi pembayaran ----------------

/** Validasi bentuk body notifikasi → { error } atau { value }. */
export const parseNotification = (body) => {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { error: NOTIFY.invalidField('body') };
  const { originalReferenceNo, originalPartnerReferenceNo, latestTransactionStatus, amount, additionalInfo } = body;
  if (!originalReferenceNo) return { error: NOTIFY.missingField('originalReferenceNo') };
  if (typeof originalReferenceNo !== 'string' || originalReferenceNo.length > 64) {
    return { error: NOTIFY.invalidField('originalReferenceNo') };
  }
  if (originalPartnerReferenceNo != null && (typeof originalPartnerReferenceNo !== 'string' || originalPartnerReferenceNo.length > 64)) {
    return { error: NOTIFY.invalidField('originalPartnerReferenceNo') };
  }
  if (!latestTransactionStatus) return { error: NOTIFY.missingField('latestTransactionStatus') };
  if (!/^\d{2}$/.test(String(latestTransactionStatus))) return { error: NOTIFY.invalidField('latestTransactionStatus') };
  if (!amount?.value) return { error: NOTIFY.missingField('amount.value') };
  if (!amount.currency) return { error: NOTIFY.missingField('amount.currency') };
  if (amount.currency !== 'IDR') return { error: NOTIFY.invalidField('amount.currency') };
  let rupiah;
  try {
    rupiah = parseSnapAmount(amount.value);
  } catch {
    return { error: NOTIFY.invalidField('amount.value') };
  }
  if (rupiah < 1) return { error: NOTIFY.invalidField('amount.value') };
  const isStatic = !originalPartnerReferenceNo;
  if (isStatic && !additionalInfo?.nmid) return { error: NOTIFY.missingField('additionalInfo.nmid') };

  return {
    value: {
      referenceNo: originalReferenceNo,
      partnerReferenceNo: originalPartnerReferenceNo || null,
      status: String(latestTransactionStatus),
      amount: rupiah,
      issuerName: additionalInfo?.issuerName?.slice(0, 100) ?? null,
      issuerRrn: additionalInfo?.issuerRrn?.slice(0, 64) ?? null,
      nmid: additionalInfo?.nmid ?? null,
      isStatic,
    },
  };
};

/** Autentikasi notifikasi: Bearer token B2B + X-TIMESTAMP + HMAC-SHA512 (QR-05). */
const authenticateNotify = async ({ method, path, headers, body }) => {
  const [scheme, accessToken] = (headers.authorization ?? '').split(' ');
  if (scheme !== 'Bearer' || !accessToken) return NOTIFY.unauthorized('Access Token');
  if (!(await getRedis().get(tokenKey(accessToken)))) return NOTIFY.unauthorized('Access Token');

  const timestamp = headers['x-timestamp'];
  if (!timestamp || !isTimestampFresh(timestamp, env.qris.webhookToleranceSec)) return NOTIFY.unauthorized('X-TIMESTAMP');
  const partnerId = headers['x-partner-id'];
  if (partnerId && env.qris.snapClientId && partnerId !== env.qris.snapClientId) return NOTIFY.unauthorized('X-PARTNER-ID');

  const valid = verifyNotifySignature({
    secret: env.qris.webhookSecret,
    signature: headers['x-signature'],
    method,
    path,
    accessToken,
    body,
    timestamp,
  });
  return valid ? null : NOTIFY.unauthorized('Signature');
};

/** Pemrosesan callback QRIS dinamis di dalam transaksi. Mengembalikan { result, events }. */
const processDynamic = async (conn, n, lateInquiry) => {
  const payment = await paymentsRepo.findPaymentByPartnerRef(n.partnerReferenceNo, conn, { forUpdate: true });
  if (!payment) return { result: 'UNKNOWN_REFERENCE', events: [] }; // QR-13: dicatat, tidak mengubah apa pun

  const review = (reason) =>
    payments.recordNeedsReview(conn, {
      merchantId: payment.merchantId,
      outletId: payment.outletId,
      source: payment.source,
      relatedPaymentId: payment.id,
      amount: n.amount,
      referenceNo: n.referenceNo,
      reason,
      issuerName: n.issuerName,
      issuerRrn: n.issuerRrn,
    });

  // QR-13: nominal beda → transaksi tetap, tampil NEEDS_REVIEW di mutasi.
  if (n.amount !== payment.amount) {
    return { result: 'AMOUNT_MISMATCH', events: [await review('Nominal callback berbeda dengan tagihan (QR-13)')] };
  }

  switch (payment.status) {
    case P.PENDING: {
      const success = (paidAtIso) =>
        payments.settleSuccess(conn, payment, {
          referenceNo: n.referenceNo,
          paidAtIso,
          issuerName: n.issuerName,
          issuerRrn: n.issuerRrn,
          fromCallback: true,
        });
      if (!payment.validityPassed) return { result: 'PROCESSED', events: [await success(null)] };
      // QR-03: callback setelah validityPeriod diverifikasi lewat inquiry (dilakukan sebelum transaksi).
      if (lateInquiry?.paidInTime) {
        return { result: 'PROCESSED_LATE', events: [await success(lateInquiry.paidAtIso)] };
      }
      return { result: 'LATE', events: [await review('Callback setelah masa berlaku QR (QR-03)')] };
    }
    case P.SUCCESS:
      if (payment.referenceNo === n.referenceNo) return { result: 'ALREADY_PAID', events: [] };
      return { result: 'DOUBLE_PAYMENT', events: [await review('Pembayaran kedua untuk QR sekali pakai (BC-16)')] };
    case P.EXPIRED:
    case P.CANCELLED:
      // QR-14: transaksi sudah berakhir → status & stok tidak berubah.
      return { result: 'LATE', events: [await review(`Callback untuk transaksi ${payment.status} (QR-14)`)] };
    default:
      return { result: 'IGNORED', events: [] };
  }
};

/** Callback QRIS statis (QR-07): nominal bebas langsung SUCCESS, tanpa order. */
const processStatic = async (conn, n) => {
  // Kunci QRIS statis outlet: callback paralel dengan referensi sama antre di sini, jadi cek duplikat di bawah aman.
  const merchant = await qrisRepo.findMerchantQrisByNmid(n.nmid, conn, { forUpdate: true });
  if (!merchant) return { result: 'UNKNOWN_MERCHANT', events: [] };
  const existing = await paymentsRepo.findPaymentsByReferenceNo(merchant.merchantId, n.referenceNo, conn);
  if (existing.length) return { result: 'ALREADY_PAID', events: [] };

  const tariff = await paymentsRepo.findMdrTariff(merchant.scale ?? 'MIKRO', wibDate(), conn);
  const mdr = tariff ? computeMdr(n.amount, tariff) : null;
  const id = randomUUID();
  await paymentsRepo.insertPayment(
    {
      id,
      merchantId: merchant.merchantId,
      outletId: merchant.outletId, // QRIS statis outlet INACTIVE tetap diterima & disettle (BC-50)
      source: PaymentSource.STATIC_QRIS,
      method: 'QRIS',
      amount: n.amount,
      status: P.SUCCESS,
      referenceNo: n.referenceNo,
      issuerName: n.issuerName,
      issuerRrn: n.issuerRrn,
      mdrRate: mdr?.ratePercent,
      mdrAmount: mdr?.mdrAmount,
      netAmount: mdr?.netAmount,
      fromCallback: true,
      paidAtIso: new Date().toISOString(),
    },
    conn,
  );
  return {
    result: 'PROCESSED',
    events: [['payment.succeeded', { paymentId: id, merchantId: merchant.merchantId, orderId: null, source: PaymentSource.STATIC_QRIS, amount: n.amount }]],
  };
};

/** Callback terlambat untuk QR dinamis PENDING → inquiry dulu (di luar transaksi; tidak mengunci baris selama I/O). */
const inquireIfLate = async (n) => {
  if (n.isStatic) return null;
  const payment = await paymentsRepo.findPaymentByPartnerRef(n.partnerReferenceNo);
  if (!payment || payment.status !== P.PENDING || !payment.validityPassed || payment.amount !== n.amount) return null;
  if (!isProviderConfigured()) return { paidInTime: false };
  const r = await inquiryPayment({ partnerReferenceNo: payment.partnerReferenceNo, referenceNo: n.referenceNo });
  const paid = r.status === SNAP_STATUS_SUCCESS;
  return {
    paidInTime: paid && paidWithinValidity(r.paidTime, payment.validityPeriod),
    paidAtIso: r.paidTime ? new Date(r.paidTime).toISOString() : null,
  };
};

/** POST /snap/v1.0/qr-mpm-payment-notify */
export const handleNotification = async ({ method, path, headers, body }) => {
  const authError = await authenticateNotify({ method, path, headers, body });
  if (authError) return authError;

  const externalId = headers['x-external-id'];
  if (!externalId) return NOTIFY.missingField('X-EXTERNAL-ID');
  if (externalId.length > 128) return NOTIFY.invalidField('X-EXTERNAL-ID');

  const parsed = parseNotification(body);
  if (parsed.error) return parsed.error;
  const n = parsed.value;
  const raw = JSON.stringify({ externalId, body }).slice(0, 32_000);

  // Idempotensi (QR-05): X-EXTERNAL-ID yang sudah diproses → respons sama tanpa proses ulang.
  if (await paymentsRepo.findWebhookLogByExternalId(externalId)) return NOTIFY.ok();

  // QR-15 / BC-40: status selain 00 hanya dicatat; tidak dihitung callback ganda (external id tidak dikunci),
  // sehingga callback sukses berikutnya dengan referensi yang sama tetap diproses.
  if (n.status !== SNAP_STATUS_SUCCESS) {
    await paymentsRepo.insertWebhookLog({
      id: randomUUID(),
      externalId: null,
      referenceNo: n.referenceNo,
      partnerReferenceNo: n.partnerReferenceNo,
      result: `STATUS_${n.status}`,
      raw,
    });
    return NOTIFY.ok();
  }

  try {
    const lateInquiry = await inquireIfLate(n);
    const events = await withTransaction(async (conn) => {
      const logId = randomUUID();
      await paymentsRepo.insertWebhookLog(
        { id: logId, externalId, referenceNo: n.referenceNo, partnerReferenceNo: n.partnerReferenceNo, result: 'PROCESSING', raw },
        conn,
      );
      const outcome = n.isStatic ? await processStatic(conn, n) : await processDynamic(conn, n, lateInquiry);
      await paymentsRepo.updateWebhookLogResult(logId, outcome.result, conn);
      return outcome.events;
    });
    payments.emitAll(events);
    return NOTIFY.ok();
  } catch (err) {
    // Balapan dua callback dengan X-EXTERNAL-ID sama: yang kalah = duplikat.
    if (isUniqueViolation(err, 'UX_WEBHOOK_EXTERNAL')) return NOTIFY.ok();
    console.error('[snap] gagal memproses notifikasi:', err.message);
    return NOTIFY.internal(); // 5005200 → penyedia mengirim ulang
  }
};
