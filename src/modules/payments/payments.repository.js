import { query } from '../../lib/oracle.js';
import { exec, isoUtc, NOW_UTC, utcParam } from '../../utils/sql.js';

/**
 * Akses data PAYMENTS, WEBHOOK_LOG, status ORDERS tertaut (BC-34), REF_MDR_TARIFFS & REF_NOMINAL_LIMITS.
 * Tanpa aturan bisnis & tanpa AppError. Update status bersifat kondisional (status lama) agar aman dari balapan
 * webhook ↔ job ↔ inquiry; pemanggil mengunci baris dengan `forUpdate` di dalam transaksi.
 */

const PAYMENT_COLUMNS = `
  p.id, p.merchant_id, p.outlet_id, p.order_id, p.source, p.method, p.amount, p.status, p.qr_mode, p.reference_no, p.partner_reference_no,
  p.qr_string, p.mdr_rate, p.mdr_amount, p.net_amount, p.notes, p.issuer_name, p.issuer_rrn, p.related_payment_id,
  p.created_by, p.settlement_id, o.code AS outlet_code, o.name AS outlet_name,
  ${isoUtc('p.validity_period')} AS validity_period,
  ${isoUtc('p.created_at')} AS created_at,
  ${isoUtc('p.completed_at')} AS completed_at,
  ${isoUtc('p.paid_at')} AS paid_at,
  CASE WHEN p.validity_period <= ${NOW_UTC} THEN 1 ELSE 0 END AS validity_passed`;

// outlet_id nullable (pembayaran lama / CASH) → LEFT JOIN untuk ref outlet (QR-10 v2.2).
const PAYMENT_FROM = 'FROM payments p LEFT JOIN outlets o ON o.id = p.outlet_id';

const toPayment = (r) =>
  r && {
    id: r.ID,
    merchantId: r.MERCHANT_ID,
    outletId: r.OUTLET_ID ?? null,
    outletCode: r.OUTLET_CODE ?? null,
    outletName: r.OUTLET_NAME ?? null,
    orderId: r.ORDER_ID,
    source: r.SOURCE,
    method: r.METHOD,
    amount: r.AMOUNT,
    status: r.STATUS,
    qrMode: r.QR_MODE,
    referenceNo: r.REFERENCE_NO,
    partnerReferenceNo: r.PARTNER_REFERENCE_NO,
    qrString: r.QR_STRING,
    mdrRate: r.MDR_RATE,
    mdrAmount: r.MDR_AMOUNT,
    netAmount: r.NET_AMOUNT,
    notes: r.NOTES,
    issuerName: r.ISSUER_NAME,
    issuerRrn: r.ISSUER_RRN,
    relatedPaymentId: r.RELATED_PAYMENT_ID,
    createdBy: r.CREATED_BY,
    settlementId: r.SETTLEMENT_ID ?? null,
    validityPeriod: r.VALIDITY_PERIOD,
    createdAt: r.CREATED_AT,
    completedAt: r.COMPLETED_AT,
    paidAt: r.PAID_AT,
    validityPassed: r.VALIDITY_PASSED === 1,
  };

const forUpdateSql = (forUpdate) => (forUpdate ? ' FOR UPDATE OF p.status' : '');

export const findPaymentById = async (id, conn, { forUpdate = false } = {}) => {
  const { rows } = await exec(conn, `SELECT ${PAYMENT_COLUMNS} ${PAYMENT_FROM} WHERE p.id = :id${forUpdateSql(forUpdate)}`, {
    id,
  });
  return toPayment(rows[0]) ?? null;
};

/** Isolasi merchant (BC-31): pembayaran merchant lain = tidak ditemukan. */
export const findPaymentForMerchant = async (id, merchantId) => {
  const { rows } = await query(`SELECT ${PAYMENT_COLUMNS} ${PAYMENT_FROM} WHERE p.id = :id AND p.merchant_id = :merchantId`, {
    id,
    merchantId,
  });
  return toPayment(rows[0]) ?? null;
};

export const findPaymentByPartnerRef = async (partnerReferenceNo, conn, { forUpdate = false } = {}) => {
  const { rows } = await exec(
    conn,
    `SELECT ${PAYMENT_COLUMNS} ${PAYMENT_FROM} WHERE p.partner_reference_no = :partnerReferenceNo${forUpdateSql(forUpdate)}`,
    { partnerReferenceNo },
  );
  return toPayment(rows[0]) ?? null;
};

/** Pembayaran dengan referenceNo penyedia yang sama (dedup callback berbeda X-EXTERNAL-ID). */
export const findPaymentsByReferenceNo = async (merchantId, referenceNo, conn) => {
  const { rows } = await exec(
    conn,
    `SELECT ${PAYMENT_COLUMNS} ${PAYMENT_FROM} WHERE p.merchant_id = :merchantId AND p.reference_no = :referenceNo`,
    { merchantId, referenceNo },
  );
  return rows.map(toPayment);
};

/**
 * Sisipkan pembayaran. `validitySec` → validity_period = sekarang + detik (QR dinamis).
 * Status SUCCESS langsung mengisi completed_at.
 */
export const insertPayment = async (p, conn) => {
  await exec(
    conn,
    `INSERT INTO payments (id, merchant_id, outlet_id, order_id, source, method, amount, status, qr_mode, reference_no, partner_reference_no,
       qr_string, validity_period, mdr_rate, mdr_amount, net_amount, notes, issuer_name, issuer_rrn, related_payment_id,
       created_by, completed_at, callback_received_at, paid_at)
     VALUES (:id, :merchantId, :outletId, :orderId, :source, :method, :amount, :status, :qrMode, :referenceNo, :partnerReferenceNo,
       :qrString,
       CASE WHEN :validitySec IS NULL THEN NULL ELSE ${NOW_UTC} + NUMTODSINTERVAL(:validitySec, 'SECOND') END,
       :mdrRate, :mdrAmount, :netAmount, :notes, :issuerName, :issuerRrn, :relatedPaymentId, :createdBy,
       CASE WHEN :status = 'SUCCESS' THEN ${NOW_UTC} END,
       CASE WHEN :fromCallback = 1 THEN ${NOW_UTC} END,
       CASE WHEN :paidAtIso IS NULL THEN NULL ELSE ${utcParam('paidAtIso')} END)`,
    {
      id: p.id,
      merchantId: p.merchantId,
      outletId: p.outletId ?? null,
      orderId: p.orderId ?? null,
      source: p.source,
      method: p.method,
      amount: p.amount,
      status: p.status,
      qrMode: p.qrMode ?? 'MPM',
      referenceNo: p.referenceNo ?? null,
      partnerReferenceNo: p.partnerReferenceNo ?? null,
      qrString: p.qrString ?? null,
      validitySec: p.validitySec ?? null,
      mdrRate: p.mdrRate ?? null,
      mdrAmount: p.mdrAmount ?? null,
      netAmount: p.netAmount ?? null,
      notes: p.notes ?? null,
      issuerName: p.issuerName ?? null,
      issuerRrn: p.issuerRrn ?? null,
      relatedPaymentId: p.relatedPaymentId ?? null,
      createdBy: p.createdBy ?? null,
      fromCallback: p.fromCallback ? 1 : 0,
      paidAtIso: p.paidAtIso ?? null,
    },
  );
};

/** PENDING → SUCCESS (+ data penyedia & MDR). true bila berubah. */
export const markPaymentSuccess = async (id, s, conn) => {
  const { rowsAffected } = await exec(
    conn,
    `UPDATE payments SET status = 'SUCCESS', completed_at = ${NOW_UTC},
       reference_no = NVL(:referenceNo, reference_no),
       paid_at = CASE WHEN :paidAtIso IS NULL THEN ${NOW_UTC} ELSE ${utcParam('paidAtIso')} END,
       callback_received_at = CASE WHEN :fromCallback = 1 THEN ${NOW_UTC} ELSE callback_received_at END,
       issuer_name = NVL(:issuerName, issuer_name), issuer_rrn = NVL(:issuerRrn, issuer_rrn),
       mdr_rate = :mdrRate, mdr_amount = :mdrAmount, net_amount = :netAmount
     WHERE id = :id AND status = 'PENDING'`,
    {
      id,
      referenceNo: s.referenceNo ?? null,
      paidAtIso: s.paidAtIso ?? null,
      fromCallback: s.fromCallback ? 1 : 0,
      issuerName: s.issuerName ?? null,
      issuerRrn: s.issuerRrn ?? null,
      mdrRate: s.mdrRate ?? null,
      mdrAmount: s.mdrAmount ?? null,
      netAmount: s.netAmount ?? null,
    },
  );
  return rowsAffected === 1;
};

/** PENDING → EXPIRED / CANCELLED. true bila berubah. */
export const markPaymentClosed = async (id, status, conn) => {
  const { rowsAffected } = await exec(
    conn,
    `UPDATE payments SET status = :status, completed_at = ${NOW_UTC} WHERE id = :id AND status = 'PENDING'`,
    { id, status },
  );
  return rowsAffected === 1;
};

/** PENDING → FAILED (CPM ditolak penyedia / TTL habis, QR-16). true bila berubah. */
export const markPaymentFailed = async (id, conn) => {
  const { rowsAffected } = await exec(
    conn,
    `UPDATE payments SET status = 'FAILED', completed_at = ${NOW_UTC} WHERE id = :id AND status = 'PENDING'`,
    { id },
  );
  return rowsAffected === 1;
};

/** BC-34: order QRIS ikut berubah dalam transaksi yang sama (PENDING → PAID/EXPIRED/CANCELLED). */
export const updateLinkedOrderStatus = async (orderId, status, conn) => {
  const { rowsAffected } = await exec(
    conn,
    `UPDATE orders SET status = :status, completed_at = CASE WHEN :status = 'PAID' THEN ${NOW_UTC} ELSE completed_at END
     WHERE id = :orderId AND status = 'PENDING'`,
    { orderId, status },
  );
  return rowsAffected === 1;
};

/** Mutasi (QR-10): hanya metode QRIS, terbaru dulu. */
export const listPayments = async ({ merchantId, outletId, source, status, fromIso, toIso, offset, limit }) => {
  const where = ["p.merchant_id = :merchantId", "p.method = 'QRIS'", 'p.status = :status'];
  const binds = { merchantId, status };
  if (outletId) {
    where.push('p.outlet_id = :outletId');
    binds.outletId = outletId;
  }
  if (source) {
    where.push('p.source = :source');
    binds.source = source;
  }
  if (fromIso) {
    where.push(`p.created_at >= ${utcParam('fromIso')}`);
    binds.fromIso = fromIso;
  }
  if (toIso) {
    where.push(`p.created_at < ${utcParam('toIso')}`);
    binds.toIso = toIso;
  }
  const whereSql = where.join(' AND ');
  const [{ rows }, count] = await Promise.all([
    query(
      `SELECT ${PAYMENT_COLUMNS} ${PAYMENT_FROM} WHERE ${whereSql}
       ORDER BY p.created_at DESC, p.id OFFSET :offset ROWS FETCH NEXT :limit ROWS ONLY`,
      { ...binds, offset, limit },
    ),
    query(`SELECT COUNT(*) AS n FROM payments p WHERE ${whereSql}`, binds),
  ]);
  return { items: rows.map(toPayment), total: count.rows[0].N };
};

/** QR dinamis PENDING yang lewat validityPeriod (QR-06). */
export const findExpiredPendingIds = async (limit = 200) => {
  const { rows } = await query(
    `SELECT id FROM payments WHERE status = 'PENDING' AND qr_mode = 'MPM' AND validity_period <= ${NOW_UTC}
     ORDER BY validity_period FETCH FIRST :limit ROWS ONLY`,
    { limit },
  );
  return rows.map((r) => r.ID);
};

/** Transaksi CPM PENDING yang perlu dituntaskan job (QR-16: query penyedia / FAILED bila TTL habis). */
export const findPendingCpmIds = async (limit = 200) => {
  const { rows } = await query(
    `SELECT id FROM payments WHERE status = 'PENDING' AND qr_mode = 'CPM'
     ORDER BY created_at FETCH FIRST :limit ROWS ONLY`,
    { limit },
  );
  return rows.map((r) => r.ID);
};

// ---------------- Webhook log ----------------

/** Catat callback. `externalId` unik (idempotensi QR-05): bentrok ORA-00001 = callback ganda. */
export const insertWebhookLog = async ({ id, externalId, referenceNo, partnerReferenceNo, result, raw }, conn) => {
  await exec(
    conn,
    `INSERT INTO webhook_log (id, external_id, reference_no, partner_reference_no, result, raw_body)
     VALUES (:id, :externalId, :referenceNo, :partnerReferenceNo, :result, :rawBody)`,
    { id, externalId, referenceNo, partnerReferenceNo, result, rawBody: raw },
  );
};

export const updateWebhookLogResult = async (id, result, conn) => {
  await exec(conn, 'UPDATE webhook_log SET result = :result WHERE id = :id', { id, result });
};

export const findWebhookLogByExternalId = async (externalId) => {
  const { rows } = await query('SELECT id, result FROM webhook_log WHERE external_id = :externalId', { externalId });
  return rows[0] ? { id: rows[0].ID, result: rows[0].RESULT } : null;
};

// ---------------- Master data ----------------

/** Tarif MDR yang berlaku pada tanggal (WIB) transaksi (QR-08, BC-41). */
export const findMdrTariff = async (scale, wibDate, conn) => {
  const { rows } = await exec(
    conn,
    `SELECT threshold_amount, below_rate, above_rate FROM ref_mdr_tariffs
     WHERE scale = :scale AND effective_from <= TO_DATE(:wibDate, 'YYYY-MM-DD')
     ORDER BY effective_from DESC FETCH FIRST 1 ROWS ONLY`,
    { scale, wibDate },
  );
  const r = rows[0];
  return r ? { thresholdAmount: r.THRESHOLD_AMOUNT, belowRate: r.BELOW_RATE, aboveRate: r.ABOVE_RATE } : null;
};

/** Batas nominal transaksi QRIS (BC-37). */
export const findNominalLimits = async () => {
  const { rows } = await query('SELECT min_amount, max_amount FROM ref_nominal_limits WHERE id = 1');
  return rows[0] ? { min: rows[0].MIN_AMOUNT, max: rows[0].MAX_AMOUNT } : { min: 1, max: 10_000_000 };
};
