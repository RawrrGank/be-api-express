import { query } from '../../lib/oracle.js';
import { exec, isoUtc, NOW_UTC, utcParam } from '../../utils/sql.js';

/**
 * Akses data settlement simulasi (STL-01..05): SETTLEMENTS, PAYMENTS.settlement_id, MERCHANTS.settlement_*.
 * Tanpa aturan bisnis & tanpa AppError.
 */

// ---------------- Job / proses ----------------

export const listCandidateOutletIds = async ({ merchantId = null, force, dueBeforeIso }) => {
  const where = ["m.status = 'ACTIVE'"];
  const binds = {};
  if (merchantId) {
    where.push('m.id = :merchantId');
    binds.merchantId = merchantId;
  }
  if (!force) {
    where.push(
      `CASE WHEN o.is_primary = 1
         THEN COALESCE(o.settlement_last_run_at, m.settlement_last_run_at, m.activated_at, m.created_at)
         ELSE COALESCE(o.settlement_last_run_at, o.created_at, m.activated_at, m.created_at) END < ${utcParam('dueBefore')}`,
    );
    binds.dueBefore = dueBeforeIso;
  }
  const { rows } = await query(
    `SELECT o.id, o.merchant_id FROM outlets o
     JOIN merchants m ON m.id = o.merchant_id
     WHERE ${where.join(' AND ')}
     ORDER BY o.merchant_id, o.code`,
    binds,
  );
  return rows.map((r) => ({ outletId: r.ID, merchantId: r.MERCHANT_ID }));
};

export const listOutletIds = async (merchantId) => {
  const { rows } = await query('SELECT id FROM outlets WHERE merchant_id = :merchantId ORDER BY code', { merchantId });
  return rows.map((r) => r.ID);
};

export const lockOutlet = async (outletId, conn) => {
  const { rows } = await conn.execute(
    `SELECT o.id, o.merchant_id, o.code, o.name, o.status AS outlet_status, o.is_primary,
            o.settlement_account_id,
            ${isoUtc('COALESCE(o.settlement_last_run_at, CASE WHEN o.is_primary = 1 THEN m.settlement_last_run_at END)')} AS last_run_at,
            m.status AS merchant_status, m.business_name, m.owner_user_id,
            ${isoUtc("CASE WHEN o.is_primary = 1 THEN COALESCE(m.activated_at, m.created_at) ELSE COALESCE(o.created_at, m.activated_at, m.created_at) END")} AS activated_at
     FROM outlets o JOIN merchants m ON m.id = o.merchant_id
     WHERE o.id = :outletId
     FOR UPDATE OF o.id SKIP LOCKED`,
    { outletId },
  );
  const r = rows[0];
  return r
    ? {
        id: r.ID,
        merchantId: r.MERCHANT_ID,
        code: r.CODE,
        name: r.NAME,
        outletStatus: r.OUTLET_STATUS,
        isPrimary: r.IS_PRIMARY === 1,
        settlementAccountId: r.SETTLEMENT_ACCOUNT_ID,
        lastRunAt: r.LAST_RUN_AT,
        merchantStatus: r.MERCHANT_STATUS,
        businessName: r.BUSINESS_NAME,
        ownerUserId: r.OWNER_USER_ID,
        activatedAt: r.ACTIVATED_AT,
      }
    : null;
};

/**
 * Merchant ACTIVE yang perlu diperiksa. `force` (manual, STL-05) mengabaikan jadwal; tanpa `force` hanya yang
 * jangkar siklusnya (run terakhir / aktif) lebih awal dari jadwal terakhir yang sudah lewat `dueBeforeIso` (STL-01).
 */
export const listCandidateMerchantIds = async ({ merchantId = null, force, dueBeforeIso }) => {
  const where = ["m.status = 'ACTIVE'"];
  const binds = {};
  if (merchantId) {
    where.push('m.id = :merchantId');
    binds.merchantId = merchantId;
  }
  if (!force) {
    where.push(`COALESCE(m.settlement_last_run_at, m.activated_at, m.created_at) < ${utcParam('dueBefore')}`);
    binds.dueBefore = dueBeforeIso;
  }
  const { rows } = await query(`SELECT m.id FROM merchants m WHERE ${where.join(' AND ')} ORDER BY m.id`, binds);
  return rows.map((r) => r.ID);
};

export const merchantExists = async (merchantId) => {
  const { rows } = await query('SELECT COUNT(*) AS n FROM merchants WHERE id = :merchantId', { merchantId });
  return rows[0].N > 0;
};

/**
 * Kunci baris merchant untuk satu proses settlement. SKIP LOCKED: bila instance/tombol lain sedang memproses
 * merchant yang sama, kembalikan null (dilewati) — mencegah kredit ganda (BC-42).
 */
export const lockMerchant = async (merchantId, conn) => {
  const { rows } = await conn.execute(
    `SELECT m.id, m.status, m.business_name, m.owner_user_id, m.settlement_account_id,
            ${isoUtc('m.settlement_last_run_at')} AS last_run_at,
            ${isoUtc('COALESCE(m.activated_at, m.created_at)')} AS activated_at
     FROM merchants m WHERE m.id = :merchantId FOR UPDATE SKIP LOCKED`,
    { merchantId },
  );
  const r = rows[0];
  return r
    ? {
        id: r.ID,
        status: r.STATUS,
        businessName: r.BUSINESS_NAME,
        ownerUserId: r.OWNER_USER_ID,
        settlementAccountId: r.SETTLEMENT_ACCOUNT_ID,
        lastRunAt: r.LAST_RUN_AT,
        activatedAt: r.ACTIVATED_AT,
      }
    : null;
};

/**
 * BC-43: pembayaran QRIS SUCCESS yang belum disettle sampai `cutoffIso`, kecuali order-nya sudah REFUNDED.
 * Baris dikunci agar tidak ikut settlement lain.
 */
export const listUnsettledPayments = async (merchantId, outletId, cutoffIso, conn) => {
  const { rows } = await conn.execute(
    `SELECT p.id, p.source, p.amount, p.mdr_amount, p.net_amount, p.reference_no,
            ${isoUtc('COALESCE(p.paid_at, p.completed_at, p.created_at)')} AS paid_at
     FROM payments p
     WHERE p.merchant_id = :merchantId AND p.outlet_id = :outletId
       AND p.status = 'SUCCESS' AND p.method = 'QRIS' AND p.settlement_id IS NULL
       AND COALESCE(p.completed_at, p.created_at) <= ${utcParam('cutoff')}
       AND NOT EXISTS (SELECT 1 FROM orders o WHERE o.id = p.order_id AND o.status = 'REFUNDED')
     ORDER BY COALESCE(p.completed_at, p.created_at), p.id
     FOR UPDATE OF p.settlement_id`,
    { merchantId, outletId, cutoff: cutoffIso },
  );
  return rows.map((r) => ({
    id: r.ID,
    source: r.SOURCE,
    amount: Number(r.AMOUNT),
    mdrAmount: r.MDR_AMOUNT == null ? null : Number(r.MDR_AMOUNT),
    referenceNo: r.REFERENCE_NO,
    paidAt: r.PAID_AT,
  }));
};

export const insertSettlement = async (s, conn) => {
  await exec(
    conn,
    `INSERT INTO settlements (id, merchant_id, outlet_id, sim_account_id, status, period_start, period_end, trx_count,
       gross_amount, mdr_amount, net_amount, account_no_enc, account_holder_name, failure_reason, actor)
     VALUES (:id, :merchantId, :outletId, :accountId, :status, ${utcParam('periodStart')}, ${utcParam('periodEnd')}, :count,
       :gross, :mdr, :net, :accountNoEnc, :accountHolderName, :failureReason, :actor)`,
    {
      id: s.id,
      merchantId: s.merchantId,
      outletId: s.outletId ?? null,
      accountId: s.accountId ?? null,
      status: s.status,
      periodStart: s.periodStart,
      periodEnd: s.periodEnd,
      count: s.count,
      gross: s.gross,
      mdr: s.mdr,
      net: s.net,
      accountNoEnc: s.accountNoEnc ?? null,
      accountHolderName: s.accountHolderName ?? null,
      failureReason: s.failureReason ?? null,
      actor: s.actor,
    },
  );
};

/** Tandai pembayaran tercakup. Mengembalikan jumlah baris yang benar-benar ditandai (harus = ids.length). */
export const markPaymentsSettled = async (paymentIds, settlementId, conn) => {
  if (!paymentIds.length) return 0;
  const { rowsAffected } = await conn.executeMany(
    'UPDATE payments SET settlement_id = :settlementId WHERE id = :id AND settlement_id IS NULL',
    paymentIds.map((id) => ({ id, settlementId })),
  );
  return rowsAffected ?? 0;
};

export const updateMerchantLastRun = async (merchantId, cutoffIso, conn) => {
  await exec(conn, `UPDATE merchants SET settlement_last_run_at = ${utcParam('cutoff')} WHERE id = :merchantId`, {
    merchantId,
    cutoff: cutoffIso,
  });
};

export const updateOutletLastRun = async (outlet, cutoffIso, conn) => {
  await exec(
    conn,
    `UPDATE outlets SET settlement_last_run_at = ${utcParam('cutoff')} WHERE id = :outletId`,
    { outletId: outlet.id, cutoff: cutoffIso },
  );
  if (outlet.isPrimary) await updateMerchantLastRun(outlet.merchantId, cutoffIso, conn);
};

export const markEmailSent = async (settlementId) => {
  await query(`UPDATE settlements SET email_sent_at = ${NOW_UTC} WHERE id = :id`, { id: settlementId }, { autoCommit: true });
};

export const findOwnerContact = async (userId) => {
  const { rows } = await query('SELECT name, email FROM users WHERE id = :userId', { userId });
  return rows[0] ? { name: rows[0].NAME, email: rows[0].EMAIL } : null;
};

// ---------------- Baca (OWNER / admin) ----------------

/** STL-04: ringkasan pembayaran yang belum disettle (filter sama dengan listUnsettledPayments, tanpa batas waktu). */
export const pendingSummary = async (merchantId, outletId = null) => {
  const { rows } = await query(
    `SELECT COUNT(*) AS n, NVL(SUM(p.amount), 0) AS gross, NVL(SUM(NVL(p.mdr_amount, 0)), 0) AS mdr
     FROM payments p
     WHERE p.merchant_id = :merchantId AND p.status = 'SUCCESS' AND p.method = 'QRIS' AND p.settlement_id IS NULL
       AND (:outletId IS NULL OR p.outlet_id = :outletId)
       AND NOT EXISTS (SELECT 1 FROM orders o WHERE o.id = p.order_id AND o.status = 'REFUNDED')`,
    { merchantId, outletId },
  );
  return { count: Number(rows[0].N), gross: Number(rows[0].GROSS), mdr: Number(rows[0].MDR) };
};

export const listOutletSettlementInfo = async (merchantId) => {
  const { rows } = await query(
    `SELECT o.id, o.code, o.name, o.status, o.is_primary, o.settlement_account_id,
            ${isoUtc('COALESCE(o.settlement_last_run_at, CASE WHEN o.is_primary = 1 THEN m.settlement_last_run_at END)')} AS last_run_at,
            ${isoUtc("CASE WHEN o.is_primary = 1 THEN COALESCE(m.activated_at, m.created_at) ELSE COALESCE(o.created_at, m.activated_at, m.created_at) END")} AS activated_at,
            a.account_no_enc, a.holder_name, a.status AS account_status
     FROM outlets o JOIN merchants m ON m.id = o.merchant_id
     LEFT JOIN sim_accounts a ON a.id = o.settlement_account_id
     WHERE o.merchant_id = :merchantId ORDER BY o.code`,
    { merchantId },
  );
  return rows.map((r) => ({
    outlet: { id: r.ID, code: r.CODE, name: r.NAME },
    outletStatus: r.STATUS,
    isPrimary: r.IS_PRIMARY === 1,
    lastRunAt: r.LAST_RUN_AT,
    activatedAt: r.ACTIVATED_AT,
    account: r.ACCOUNT_NO_ENC
      ? { accountNoEnc: r.ACCOUNT_NO_ENC, holderName: r.HOLDER_NAME, status: r.ACCOUNT_STATUS }
      : null,
  }));
};

/** Jangkar siklus + rekening pencairan merchant (STL-01/04). */
export const findMerchantSettlementInfo = async (merchantId) => {
  const { rows } = await query(
    `SELECT ${isoUtc('m.settlement_last_run_at')} AS last_run_at,
            ${isoUtc('COALESCE(m.activated_at, m.created_at)')} AS activated_at,
            a.account_no_enc, a.holder_name, a.status AS account_status
     FROM merchants m LEFT JOIN sim_accounts a ON a.id = m.settlement_account_id
     WHERE m.id = :merchantId`,
    { merchantId },
  );
  const r = rows[0];
  return r
    ? {
        lastRunAt: r.LAST_RUN_AT,
        activatedAt: r.ACTIVATED_AT,
        account: r.ACCOUNT_NO_ENC
          ? { accountNoEnc: r.ACCOUNT_NO_ENC, holderName: r.HOLDER_NAME, status: r.ACCOUNT_STATUS }
          : null,
      }
    : null;
};

const SETTLEMENT_COLUMNS = `
  s.id, s.merchant_id, s.outlet_id, ot.code AS outlet_code, ot.name AS outlet_name,
  m.business_name AS merchant_name, s.status, s.trx_count, s.gross_amount, s.mdr_amount,
  s.net_amount, s.account_no_enc, s.account_holder_name, s.failure_reason,
  ${isoUtc('s.period_start')} AS period_start, ${isoUtc('s.period_end')} AS period_end,
  ${isoUtc('s.created_at')} AS created_at`;

const SETTLEMENT_FROM = 'FROM settlements s JOIN merchants m ON m.id = s.merchant_id LEFT JOIN outlets ot ON ot.id = s.outlet_id';

const toSettlement = (r) =>
  r && {
    id: r.ID,
    merchantId: r.MERCHANT_ID,
    merchantName: r.MERCHANT_NAME,
    outlet: r.OUTLET_ID ? { id: r.OUTLET_ID, code: r.OUTLET_CODE, name: r.OUTLET_NAME } : null,
    status: r.STATUS,
    count: Number(r.TRX_COUNT),
    gross: Number(r.GROSS_AMOUNT),
    mdr: Number(r.MDR_AMOUNT),
    net: Number(r.NET_AMOUNT),
    accountNoEnc: r.ACCOUNT_NO_ENC,
    accountHolderName: r.ACCOUNT_HOLDER_NAME,
    failureReason: r.FAILURE_REASON,
    periodStart: r.PERIOD_START,
    periodEnd: r.PERIOD_END,
    createdAt: r.CREATED_AT,
  };

export const listSettlements = async ({ merchantId, outletId, status, fromIso, toIso, offset, limit }) => {
  const where = [];
  const binds = {};
  if (merchantId) {
    where.push('s.merchant_id = :merchantId');
    binds.merchantId = merchantId;
  }
  if (status) {
    where.push('s.status = :status');
    binds.status = status;
  }
  if (outletId) {
    where.push('s.outlet_id = :outletId');
    binds.outletId = outletId;
  }
  if (fromIso) {
    where.push(`s.created_at >= ${utcParam('fromIso')}`);
    binds.fromIso = fromIso;
  }
  if (toIso) {
    where.push(`s.created_at < ${utcParam('toIso')}`);
    binds.toIso = toIso;
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const [{ rows }, count] = await Promise.all([
    query(
      `SELECT ${SETTLEMENT_COLUMNS} ${SETTLEMENT_FROM} ${whereSql}
       ORDER BY s.created_at DESC, s.id OFFSET :offset ROWS FETCH NEXT :limit ROWS ONLY`,
      { ...binds, offset, limit },
    ),
    query(`SELECT COUNT(*) AS n FROM settlements s ${whereSql}`, binds),
  ]);
  return { items: rows.map(toSettlement), total: count.rows[0].N };
};

export const findSettlement = async (id, merchantId) => {
  const { rows } = await query(`SELECT ${SETTLEMENT_COLUMNS} ${SETTLEMENT_FROM} WHERE s.id = :id AND s.merchant_id = :merchantId`, {
    id,
    merchantId,
  });
  return toSettlement(rows[0]) ?? null;
};

export const listSettlementPayments = async (settlementId) => {
  const { rows } = await query(
    `SELECT p.id, p.source, p.amount, p.mdr_amount, p.reference_no,
            ${isoUtc('COALESCE(p.paid_at, p.completed_at, p.created_at)')} AS paid_at
     FROM payments p WHERE p.settlement_id = :settlementId
     ORDER BY COALESCE(p.paid_at, p.completed_at, p.created_at), p.id`,
    { settlementId },
  );
  return rows.map((r) => ({
    id: r.ID,
    source: r.SOURCE,
    amount: Number(r.AMOUNT),
    mdrAmount: Number(r.MDR_AMOUNT ?? 0),
    referenceNo: r.REFERENCE_NO,
    paidAt: r.PAID_AT,
  }));
};
