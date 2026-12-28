import { query } from '../../lib/oracle.js';
import { toUtcParam } from '../../utils/sql.js';

/**
 * Kueri analitik pada PAYMENTS (hanya QRIS berstatus SUCCESS — BC-40, ANL-01) dan ORDERS.
 * Pembayaran TUNAI (method = 'CASH') tidak dihitung sebagai uang masuk (POS-03); tunai tetap
 * tampil di ringkasan order POS (tabel ORDERS) dan di /pos/reports/*.
 * Waktu di DB = UTC; konversi ke WIB dilakukan lewat AT TIME ZONE 'Asia/Jakarta'.
 */

// Filter uang masuk: QRIS SUCCESS saja. `alias` untuk kueri yang memakai alias tabel payments.
const incomeFilter = (alias = '') => `${alias}status = 'SUCCESS' AND ${alias}method = 'QRIS'`;

const WIB = `AT TIME ZONE 'Asia/Jakarta'`;
// EXTRACT(HOUR FROM <timestamptz>) mengembalikan jam UTC, bukan jam lokal — pakai TO_CHAR agar jam WIB benar (ANL-02).
const wibHour = (col) => `TO_NUMBER(TO_CHAR(FROM_TZ(${col}, 'UTC') ${WIB}, 'HH24'))`;
const wibDay = (col) => `TO_CHAR(FROM_TZ(${col}, 'UTC') ${WIB}, 'YYYY-MM-DD')`;

/** Dashboard revenue: total hari ini, 7 hari, 30 hari + rincian harian [dailyFrom, dailyTo) (bawaan: sejak since7). */
export const getRevenueSummary = async (merchantId, { today0, since7, since30, dailyFrom = since7, dailyTo = null, outletId = null }) => {
  const outletFilter = 'AND (:outletId IS NULL OR outlet_id = :outletId)';
  const binds = { merchantId, outletId };
  const [agg, daily] = await Promise.all([
    query(
      `SELECT
         NVL(SUM(CASE WHEN created_at >= ${toQuery(today0)} THEN amount ELSE 0 END), 0)       AS today_total,
         NVL(SUM(CASE WHEN created_at >= ${toQuery(today0)} THEN 1 ELSE 0 END), 0)            AS today_count,
         NVL(SUM(CASE WHEN created_at >= ${toQuery(since7)} THEN amount ELSE 0 END), 0)       AS w_total,
         NVL(SUM(CASE WHEN created_at >= ${toQuery(since7)} THEN 1 ELSE 0 END), 0)            AS w_count,
         NVL(SUM(CASE WHEN created_at >= ${toQuery(since30)} THEN amount ELSE 0 END), 0)      AS m_total,
         NVL(SUM(CASE WHEN created_at >= ${toQuery(since30)} THEN 1 ELSE 0 END), 0)           AS m_count,
         NVL(AVG(CASE WHEN created_at >= ${toQuery(since30)} THEN amount END), 0)             AS m_avg
       FROM payments
       WHERE merchant_id = :merchantId AND ${incomeFilter()} AND created_at >= ${toQuery(since30)} ${outletFilter}`,
      binds,
    ),
    query(
      `SELECT ${wibDay('created_at')} AS day, COUNT(*) AS cnt, NVL(SUM(amount), 0) AS total
       FROM payments
       WHERE merchant_id = :merchantId AND ${incomeFilter()} AND created_at >= ${toQuery(dailyFrom)}
         ${dailyTo ? `AND created_at < ${toQuery(dailyTo)}` : ''} ${outletFilter}
       GROUP BY ${wibDay('created_at')}
       ORDER BY day`,
      binds,
    ),
  ]);
  const r = agg.rows[0];
  return {
    agg: {
      todayTotal: Number(r.TODAY_TOTAL),
      todayCount: Number(r.TODAY_COUNT),
      last7DaysTotal: Number(r.W_TOTAL),
      last7DaysCount: Number(r.W_COUNT),
      last30DaysTotal: Number(r.M_TOTAL),
      last30DaysCount: Number(r.M_COUNT),
      avgAmount: Math.round(Number(r.M_AVG)),
    },
    daily: daily.rows.map((d) => ({ date: d.DAY, total: Number(d.TOTAL), count: Number(d.CNT) })),
  };
};

/** Distribusi jam WIB (0–23) transaksi QRIS SUCCESS dalam [fromIso, toIso). `toIso` null = tanpa batas atas. */
export const getBusyHoursData = async (merchantId, fromIso, toIso = null, outletId = null) => {
  const { rows } = await query(
    `SELECT ${wibHour('created_at')} AS h, COUNT(*) AS cnt
     FROM payments
     WHERE merchant_id = :merchantId AND ${incomeFilter()} AND created_at >= ${toQuery(fromIso)}
       ${toIso ? `AND created_at < ${toQuery(toIso)}` : ''}
       AND (:outletId IS NULL OR outlet_id = :outletId)
     GROUP BY ${wibHour('created_at')}
     ORDER BY h`,
    { merchantId, outletId },
  );
  return rows.map((r) => ({ hour: Number(r.H), count: Number(r.CNT) }));
};

/** Rincian per sumber (QRIS SUCCESS) dalam rentang tanggal. */
export const getSourceBreakdown = async (merchantId, fromIso, toIso, outletId = null) => {
  const { rows } = await query(
    `SELECT source, NVL(SUM(amount), 0) AS total, COUNT(*) AS cnt
     FROM payments
     WHERE merchant_id = :merchantId AND ${incomeFilter()}
       AND created_at >= ${toQuery(fromIso)} AND created_at < ${toQuery(toIso)}
       AND (:outletId IS NULL OR outlet_id = :outletId)
     GROUP BY source`,
    { merchantId, outletId },
  );
  const map = Object.fromEntries(rows.map((r) => [r.SOURCE, { total: Number(r.TOTAL), count: Number(r.CNT) }]));
  return {
    staticQris: map['STATIC_QRIS'] ?? { total: 0, count: 0 },
    receivePayment: map['TERIMA_PEMBAYARAN'] ?? { total: 0, count: 0 },
    pos: map['POS'] ?? { total: 0, count: 0 },
  };
};

/**
 * Baris rekap bulanan (ANL-03): uang masuk QRIS per tanggal × outlet × sumber, order kasir per tanggal × outlet × metode
 * (termasuk tunai), semua outlet, dan total uang masuk periode pembanding. Tabel rekap diturunkan dari baris ini (recap.js).
 */
export const getMonthlyRecap = async (merchantId, { monthStart, monthEnd, previousStart, previousEnd, outletId = null }) => {
  const binds = { merchantId, outletId };
  const [income, orders, outlets, previous] = await Promise.all([
    query(
      `SELECT ${wibDay('p.created_at')} AS day, ot.id AS outlet_id, ot.code AS outlet_code, ot.name AS outlet_name, p.source,
              COUNT(*) AS cnt, NVL(SUM(p.amount), 0) AS total, NVL(SUM(p.mdr_amount), 0) AS mdr
       FROM payments p
       LEFT JOIN outlets ot ON ot.id = p.outlet_id
       WHERE p.merchant_id = :merchantId AND ${incomeFilter('p.')}
         AND p.created_at >= ${toQuery(monthStart)} AND p.created_at < ${toQuery(monthEnd)}
         AND (:outletId IS NULL OR p.outlet_id = :outletId)
       GROUP BY ${wibDay('p.created_at')}, ot.id, ot.code, ot.name, p.source
       ORDER BY day, ot.code, p.source`,
      binds,
    ),
    query(
      // PAID = penjualan (konsisten dengan getSalesReport; BC-40). REFUNDED dilaporkan terpisah, tidak ikut penjualan.
      `SELECT ${wibDay('o.created_at')} AS day, ot.id AS outlet_id, ot.code AS outlet_code, ot.name AS outlet_name, o.method,
              COUNT(CASE WHEN o.status = 'PAID' THEN 1 END) AS cnt,
              NVL(SUM(CASE WHEN o.status = 'PAID' THEN o.gross_total END), 0) AS gross,
              NVL(SUM(CASE WHEN o.status = 'PAID' THEN o.discount END), 0) AS discount,
              NVL(SUM(CASE WHEN o.status = 'PAID' THEN o.net_total END), 0) AS net,
              COUNT(CASE WHEN o.status = 'REFUNDED' THEN 1 END) AS refund_cnt,
              NVL(SUM(CASE WHEN o.status = 'REFUNDED' THEN o.net_total END), 0) AS refund_total
       FROM orders o
       LEFT JOIN outlets ot ON ot.id = o.outlet_id
       WHERE o.merchant_id = :merchantId AND o.status IN ('PAID', 'REFUNDED')
         AND o.created_at >= ${toQuery(monthStart)} AND o.created_at < ${toQuery(monthEnd)}
         AND (:outletId IS NULL OR o.outlet_id = :outletId)
       GROUP BY ${wibDay('o.created_at')}, ot.id, ot.code, ot.name, o.method
       ORDER BY day, ot.code, o.method`,
      binds,
    ),
    outletId
      ? null
      : query('SELECT id AS outlet_id, code AS outlet_code, name AS outlet_name FROM outlets WHERE merchant_id = :merchantId ORDER BY code', { merchantId }),
    query(
      `SELECT NVL(SUM(amount), 0) AS total
       FROM payments
       WHERE merchant_id = :merchantId AND ${incomeFilter()}
         AND created_at >= ${toQuery(previousStart)} AND created_at < ${toQuery(previousEnd)}
         AND (:outletId IS NULL OR outlet_id = :outletId)`,
      binds,
    ),
  ]);
  const outletOf = (r) => (r.OUTLET_ID ? { id: r.OUTLET_ID, code: r.OUTLET_CODE, name: r.OUTLET_NAME } : null);
  return {
    incomeRows: income.rows.map((r) => ({
      date: r.DAY, outlet: outletOf(r), source: r.SOURCE, count: Number(r.CNT), total: Number(r.TOTAL), mdr: Number(r.MDR),
    })),
    orderRows: orders.rows.map((r) => ({
      date: r.DAY,
      outlet: outletOf(r),
      method: r.METHOD,
      count: Number(r.CNT),
      gross: Number(r.GROSS),
      discount: Number(r.DISCOUNT),
      net: Number(r.NET),
      refundCount: Number(r.REFUND_CNT),
      refundTotal: Number(r.REFUND_TOTAL),
    })),
    outlets: outlets && outlets.rows.map(outletOf),
    previousTotal: Number(previous.rows[0].TOTAL),
  };
};

export const getRevenueByOutlet = async (merchantId, fromIso, toIso) => {
  const { rows } = await query(
    `SELECT ot.id AS outlet_id, ot.code AS outlet_code, ot.name AS outlet_name, ot.status AS outlet_status,
            NVL(SUM(p.amount), 0) AS total, COUNT(p.id) AS cnt
     FROM outlets ot
     LEFT JOIN payments p ON p.outlet_id = ot.id AND p.merchant_id = :merchantId
       AND ${incomeFilter('p.')} AND p.created_at >= ${toQuery(fromIso)} AND p.created_at < ${toQuery(toIso)}
     WHERE ot.merchant_id = :merchantId
     GROUP BY ot.id, ot.code, ot.name, ot.status
     HAVING COUNT(p.id) > 0
     ORDER BY total DESC, ot.code`,
    { merchantId },
  );
  return rows.map((r) => ({
    outlet: { id: r.OUTLET_ID, code: r.OUTLET_CODE, name: r.OUTLET_NAME },
    status: r.OUTLET_STATUS,
    total: Number(r.TOTAL),
    count: Number(r.CNT),
  }));
};

export const findOutletRef = async (merchantId, outletId) => {
  const { rows } = await query(
    'SELECT id, code, name FROM outlets WHERE merchant_id = :merchantId AND id = :outletId',
    { merchantId, outletId },
  );
  const row = rows[0];
  return row ? { id: row.ID, code: row.CODE, name: row.NAME } : null;
};

// helper: Date|string → literal SQL timestamp bind
const toQuery = (d) => `TO_TIMESTAMP('${toUtcParam(d)}', 'YYYY-MM-DD"T"HH24:MI:SS.FF3"Z"')`;
