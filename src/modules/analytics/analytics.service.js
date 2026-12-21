import { jakartaStartOfDay, toJakartaIso } from '../../utils/datetime.js';
import { buildRecapPdf } from '../../utils/recap-pdf.js';
import { resolveOutletId } from '../../middlewares/auth.js';
import * as merchantRepo from '../merchant/merchant.repository.js';
import * as repo from './analytics.repository.js';

const DAY_MS = 24 * 60 * 60 * 1000;

/** Awal hari WIB N hari ke belakang dari `now`. */
const daysAgo = (now, n) => new Date(jakartaStartOfDay(now).getTime() - n * DAY_MS);

/** GET /analytics/revenue — dashboard: hari ini / 7 hari / 30 hari + rincian harian 7 hari. */
const ownedOutletId = async (user, outletId) =>
  outletId ? resolveOutletId(user, outletId, null, { requireActive: false }) : null;

export const getRevenueDashboard = async (user, { outletId: requestedOutletId } = {}) => {
  const now = new Date();
  const outletId = await ownedOutletId(user, requestedOutletId);
  // Jendela "N hari" = hari ini + (N-1) hari sebelumnya, konsisten dengan grafik 7 bar (hari-6..hari ini).
  const { agg, daily } = await repo.getRevenueSummary(user.merchantId, {
    today0: jakartaStartOfDay(now),
    since7: daysAgo(now, 6),
    since30: daysAgo(now, 29),
    outletId,
  });
  // Isi hari-hari tanpa transaksi dengan nol agar grafik lengkap 7 hari
  const dailyMap = new Map(daily.map((d) => [d.date, d]));
  const days7 = Array.from({ length: 7 }, (_, i) => {
    const d = daysAgo(now, 6 - i);
    const dateStr = toJakartaIso(d).slice(0, 10);
    return dailyMap.get(dateStr) ?? { date: dateStr, total: 0, count: 0 };
  });
  return {
    todayTotal: agg.todayTotal,
    todayCount: agg.todayCount,
    last7DaysTotal: agg.last7DaysTotal,
    last7DaysCount: agg.last7DaysCount,
    last30DaysTotal: agg.last30DaysTotal,
    transactionCount: agg.last30DaysCount,
    avgAmount: agg.avgAmount,
    daily: days7,
  };
};

/** GET /analytics/busy-hours — distribusi jam WIB transaksi 7 hari terakhir. */
export const getBusyHours = async (user, { outletId: requestedOutletId } = {}) => {
  const outletId = await ownedOutletId(user, requestedOutletId);
  const since7 = daysAgo(new Date(), 7);
  const rows = await repo.getBusyHoursData(user.merchantId, since7, outletId);
  const hourMap = new Map(rows.map((r) => [r.hour, r.count]));
  const hours = Array.from({ length: 24 }, (_, h) => ({ hour: h, count: hourMap.get(h) ?? 0 }));
  return { hours };
};

/** GET /analytics/by-source — rincian per sumber dalam rentang tanggal. */
export const getRevenueBySource = async (user, { dateFrom, dateTo, outletId: requestedOutletId }) => {
  const now = new Date();
  const outletId = await ownedOutletId(user, requestedOutletId);
  const fromIso = dateFrom ? new Date(`${dateFrom}T00:00:00+07:00`).toISOString() : daysAgo(now, 30).toISOString();
  const toIso = dateTo ? new Date(new Date(`${dateTo}T00:00:00+07:00`).getTime() + DAY_MS).toISOString() : new Date().toISOString();
  return repo.getSourceBreakdown(user.merchantId, fromIso, toIso, outletId);
};

export const getRevenueByOutlet = async (user, { dateFrom, dateTo }) => {
  const now = new Date();
  const fromIso = dateFrom ? new Date(`${dateFrom}T00:00:00+07:00`).toISOString() : daysAgo(now, 29).toISOString();
  const toIso = dateTo ? new Date(new Date(`${dateTo}T00:00:00+07:00`).getTime() + DAY_MS).toISOString() : now.toISOString();
  return repo.getRevenueByOutlet(user.merchantId, fromIso, toIso);
};

/** GET /analytics/revenue/export — rekap bulanan sebagai PDF atau CSV. */
export const exportRevenue = async (user, { month, format, outletId: requestedOutletId }) => {
  const outletId = await ownedOutletId(user, requestedOutletId);
  const [year, mo] = month.split('-').map(Number);
  const monthStart = new Date(`${month}-01T00:00:00+07:00`).toISOString();
  const monthEnd = new Date(new Date(monthStart).getTime() + daysInMonth(year, mo) * DAY_MS).toISOString();
  const monthLabel = new Date(`${month}-15T00:00:00Z`).toLocaleString('id-ID', { month: 'long', year: 'numeric', timeZone: 'UTC' });

  const merchant = await merchantRepo.findMerchantById(user.merchantId);
  const [{ daily, bySource, posOrders, byOutlet }, outlet] = await Promise.all([
    repo.getMonthlyRecap(user.merchantId, { monthStart, monthEnd, outletId }),
    outletId ? repo.findOutletRef(user.merchantId, outletId) : null,
  ]);
  const outletLabel = outlet ? `${outlet.code} - ${outlet.name}` : null;

  if (format === 'csv') {
    return {
      contentType: 'text/csv',
      fileName: `rekap-${month}.csv`,
      buffer: buildCsv(monthLabel, daily, bySource, posOrders, { byOutlet, outletLabel }),
    };
  }
  return {
    contentType: 'application/pdf',
    fileName: `rekap-${month}.pdf`,
    buffer: await buildRecapPdf({
      merchantName: merchant?.businessName ?? '',
      month,
      monthLabel,
      daily,
      bySource,
      posOrders,
      byOutlet,
      outletLabel,
    }),
  };
};

const daysInMonth = (year, month) => new Date(year, month, 0).getDate();

// Sel angka dibiarkan numerik (tanpa "Rp") agar Excel bisa menjumlah/sort; teks di-escape bila memuat koma/kutip.
const csvCell = (v) => {
  const s = String(v ?? '');
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const csvRow = (...cells) => cells.map(csvCell).join(',');

const mdrOf = (o) => o?.mdr ?? 0;
const netOf = (o) => o?.net ?? ((o?.total ?? 0) - mdrOf(o)); // Net = Bruto − MDR

const buildCsv = (monthLabel, daily, bySource, posOrders, { byOutlet = null, outletLabel = null } = {}) => {
  const totalBruto = daily.reduce((s, d) => s + d.total, 0);
  const totalMdr = daily.reduce((s, d) => s + mdrOf(d), 0);
  const src = (key) => bySource[key] ?? { total: 0, count: 0 };
  const lines = [
    csvRow('Rekap Revenue', monthLabel),
    ...(outletLabel ? [csvRow('Outlet', outletLabel)] : []),
    '',
    csvRow('Total Penerimaan (Rp)', totalBruto),
    csvRow('Total MDR (Rp)', totalMdr),
    csvRow('Dana Bersih (Rp)', totalBruto - totalMdr),
    csvRow('Jumlah Transaksi', daily.reduce((s, d) => s + d.count, 0)),
    '',
    'Rincian Per Sumber',
    csvRow('Sumber', 'Bruto (Rp)', 'MDR (Rp)', 'Dana Bersih (Rp)', 'Transaksi'),
    ...[['QRIS Statis', 'STATIC_QRIS'], ['Terima Pembayaran', 'TERIMA_PEMBAYARAN'], ['POS Kasir', 'POS']].map(([label, key]) =>
      csvRow(label, src(key).total, mdrOf(src(key)), netOf(src(key)), src(key).count),
    ),
  ];
  if (Object.values(posOrders).some((v) => v.count > 0)) {
    lines.push('', 'Ringkasan Order POS', csvRow('Metode', 'Total (Rp)', 'Order'));
    for (const [method, v] of Object.entries(posOrders)) lines.push(csvRow(method, v.total, v.count));
  }
  if (byOutlet) {
    lines.push('', 'Rincian Per Outlet', csvRow('Kode', 'Nama', 'Bruto (Rp)', 'MDR (Rp)', 'Dana Bersih (Rp)', 'Transaksi'));
    for (const row of byOutlet) lines.push(csvRow(row.outlet.code, row.outlet.name, row.total, mdrOf(row), netOf(row), row.count));
  }
  lines.push('', 'Rincian Harian', csvRow('Tanggal', 'Bruto (Rp)', 'MDR (Rp)', 'Dana Bersih (Rp)', 'Transaksi'));
  for (const d of daily) lines.push(csvRow(d.date, d.total, mdrOf(d), netOf(d), d.count));
  return Buffer.from(lines.join('\r\n'), 'utf-8');
};
