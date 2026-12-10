import { query } from '../../lib/oracle.js';
import { toUtcParam } from '../../utils/sql.js';

/**
 * Kueri analitik pada PAYMENTS (hanya status SUCCESS, BC-40) dan ORDERS.
 * Waktu di DB = UTC; konversi ke WIB dilakukan lewat AT TIME ZONE 'Asia/Jakarta'.
 */

const WIB = `AT TIME ZONE 'Asia/Jakarta'`;
// EXTRACT(HOUR FROM <timestamptz>) mengembalikan jam UTC, bukan jam lokal — pakai TO_CHAR agar jam WIB benar (ANL-02).
const wibHour = (col) => `TO_NUMBER(TO_CHAR(FROM_TZ(${col}, 'UTC') ${WIB}, 'HH24'))`;
const wibDay = (col) => `TO_CHAR(FROM_TZ(${col}, 'UTC') ${WIB}, 'YYYY-MM-DD')`;

/** Dashboard revenue: total hari ini, 7 hari, 30 hari + rincian harian 7 hari. */
export const getRevenueSummary = async (merchantId, { today0, since7, since30 }) => {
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
       WHERE merchant_id = :merchantId AND status = 'SUCCESS' AND created_at >= ${toQuery(since30)}`,
      { merchantId },
    ),
    query(
      `SELECT ${wibDay('created_at')} AS day, COUNT(*) AS cnt, NVL(SUM(amount), 0) AS total
       FROM payments
       WHERE merchant_id = :merchantId AND status = 'SUCCESS' AND created_at >= ${toQuery(since7)}
       GROUP BY ${wibDay('created_at')}
       ORDER BY day`,
      { merchantId },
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

/** Distribusi jam (0–23) transaksi SUCCESS 7 hari terakhir. */
export const getBusyHoursData = async (merchantId, since7) => {
  const { rows } = await query(
    `SELECT ${wibHour('created_at')} AS h, COUNT(*) AS cnt
     FROM payments
     WHERE merchant_id = :merchantId AND status = 'SUCCESS' AND created_at >= ${toQuery(since7)}
     GROUP BY ${wibHour('created_at')}
     ORDER BY h`,
    { merchantId },
  );
  return rows.map((r) => ({ hour: Number(r.H), count: Number(r.CNT) }));
};

/** Rincian per sumber dalam rentang tanggal. */
export const getSourceBreakdown = async (merchantId, fromIso, toIso) => {
  const { rows } = await query(
    `SELECT source, NVL(SUM(amount), 0) AS total, COUNT(*) AS cnt
     FROM payments
     WHERE merchant_id = :merchantId AND status = 'SUCCESS'
       AND created_at >= ${toQuery(fromIso)} AND created_at < ${toQuery(toIso)}
     GROUP BY source`,
    { merchantId },
  );
  const map = Object.fromEntries(rows.map((r) => [r.SOURCE, { total: Number(r.TOTAL), count: Number(r.CNT) }]));
  return {
    staticQris: map['STATIC_QRIS'] ?? { total: 0, count: 0 },
    receivePayment: map['TERIMA_PEMBAYARAN'] ?? { total: 0, count: 0 },
    pos: map['POS'] ?? { total: 0, count: 0 },
  };
};

/** Rekap bulanan: revenue harian + rincian per sumber + ringkasan POS (order per metode). */
export const getMonthlyRecap = async (merchantId, { monthStart, monthEnd }) => {
  const [daily, source, posOrders] = await Promise.all([
    query(
      `SELECT ${wibDay('created_at')} AS day, COUNT(*) AS cnt, NVL(SUM(amount), 0) AS total
       FROM payments
       WHERE merchant_id = :merchantId AND status = 'SUCCESS'
         AND created_at >= ${toQuery(monthStart)} AND created_at < ${toQuery(monthEnd)}
       GROUP BY ${wibDay('created_at')} ORDER BY day`,
      { merchantId },
    ),
    query(
      `SELECT source, NVL(SUM(amount), 0) AS total, COUNT(*) AS cnt
       FROM payments
       WHERE merchant_id = :merchantId AND status = 'SUCCESS'
         AND created_at >= ${toQuery(monthStart)} AND created_at < ${toQuery(monthEnd)}
       GROUP BY source`,
      { merchantId },
    ),
    query(
      // Hanya order PAID yang dihitung sebagai penjualan (konsisten dengan getSalesReport; BC-40)
      `SELECT method, COUNT(*) AS cnt, NVL(SUM(net_total), 0) AS total
       FROM orders
       WHERE merchant_id = :merchantId AND status = 'PAID'
         AND created_at >= ${toQuery(monthStart)} AND created_at < ${toQuery(monthEnd)}
       GROUP BY method`,
      { merchantId },
    ),
  ]);
  return {
    daily: daily.rows.map((d) => ({ date: d.DAY, total: Number(d.TOTAL), count: Number(d.CNT) })),
    bySource: Object.fromEntries(source.rows.map((r) => [r.SOURCE, { total: Number(r.TOTAL), count: Number(r.CNT) }])),
    posOrders: Object.fromEntries(posOrders.rows.map((r) => [r.METHOD, { total: Number(r.TOTAL), count: Number(r.CNT) }])),
  };
};

// helper: Date|string → literal SQL timestamp bind
const toQuery = (d) => `TO_TIMESTAMP('${toUtcParam(d)}', 'YYYY-MM-DD"T"HH24:MI:SS.FF3"Z"')`;
