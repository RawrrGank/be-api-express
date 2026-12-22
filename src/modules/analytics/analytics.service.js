import { FieldErrorCode } from '../../constants/error-codes.js';
import { AppError } from '../../utils/app-error.js';
import { jakartaStartOfDay, toJakartaIso } from '../../utils/datetime.js';
import { buildRecapPdf } from '../../utils/recap-pdf.js';
import { resolveOutletId } from '../../middlewares/auth.js';
import * as merchantRepo from '../merchant/merchant.repository.js';
import * as posRepo from '../pos/pos.repository.js';
import * as repo from './analytics.repository.js';

const DAY_MS = 24 * 60 * 60 * 1000;

// Panjang rentang bawaan (hari kalender WIB, termasuk hari ini) bila dateFrom/dateTo tidak dikirim.
export const DEFAULT_RANGE_DAYS = { revenueDaily: 7, busyHours: 7, bySource: 30, byOutlet: 30 };

/** Awal hari WIB N hari ke belakang dari `now`. */
const daysAgo = (now, n) => new Date(jakartaStartOfDay(now).getTime() - n * DAY_MS);

const wibDateStr = (d) => toJakartaIso(d).slice(0, 10);
const startOfWibDate = (dateStr) => new Date(`${dateStr}T00:00:00+07:00`);
const shiftDateStr = (dateStr, days) => wibDateStr(new Date(startOfWibDate(dateStr).getTime() + days * DAY_MS));

const rangeError = (field, code, message) => AppError.validation([{ field, code, message }]);

/**
 * Tanggal WIB paling awal yang boleh difilter: hari ini (WIB) mundur 6 bulan kalender (BC-39).
 * Tanggal dipotong ke akhir bulan bila tidak ada (31 Agu → 28/29 Feb), bukan meluap ke bulan berikutnya.
 */
export const earliestFilterDateWib = (todayStr, months = 6) => {
  const [y, m, d] = todayStr.split('-').map(Number);
  const total = y * 12 + (m - 1) - months;
  const ty = Math.floor(total / 12);
  const tm = (total % 12) + 1;
  const lastDay = new Date(Date.UTC(ty, tm, 0)).getUTCDate();
  return `${ty}-${String(tm).padStart(2, '0')}-${String(Math.min(d, lastDay)).padStart(2, '0')}`;
};

/**
 * dateFrom/dateTo (YYYY-MM-DD, inklusif, batas hari WIB — BC-38) → rentang SQL [fromIso, toIso).
 * Bawaan: dateTo = hari ini; dateFrom = dateTo − (defaultDays − 1).
 * Ditolak bila dateFrom > 6 bulan ke belakang (BC-39), dateTo melewati hari ini, atau dateFrom > dateTo.
 */
export const resolveRange = ({ dateFrom, dateTo } = {}, defaultDays, now = new Date()) => {
  const today = wibDateStr(now);
  const to = dateTo ?? today;
  const from = dateFrom ?? shiftDateStr(to, -(defaultDays - 1));
  if (to > today) throw rangeError('dateTo', FieldErrorCode.TOO_LARGE, 'dateTo tidak boleh melewati hari ini');
  if (from > to) throw rangeError('dateTo', FieldErrorCode.TOO_SMALL, 'dateTo tidak boleh sebelum dateFrom');
  if (from < earliestFilterDateWib(today)) {
    throw rangeError('dateFrom', FieldErrorCode.TOO_SMALL, 'Filter paling jauh 6 bulan ke belakang (BC-39)');
  }
  return {
    dateFrom: from,
    dateTo: to,
    fromIso: startOfWibDate(from).toISOString(),
    toIso: new Date(startOfWibDate(to).getTime() + DAY_MS).toISOString(),
  };
};

/** Semua tanggal (YYYY-MM-DD) dari `from` s.d. `to` inklusif. */
const datesBetween = (from, to) => {
  const out = [];
  for (let d = from; d <= to; d = shiftDateStr(d, 1)) out.push(d);
  return out;
};

const ownedOutletId = async (user, outletId) =>
  outletId ? resolveOutletId(user, outletId, null, { requireActive: false }) : null;

/**
 * GET /analytics/revenue — ringkasan hari ini / 7 hari / 30 hari (selalu relatif ke sekarang)
 * + rincian harian untuk rentang dateFrom..dateTo (bawaan 7 hari terakhir). Hanya QRIS SUCCESS (ANL-01, POS-03).
 */
export const getRevenueDashboard = async (user, { outletId: requestedOutletId, dateFrom, dateTo } = {}) => {
  const now = new Date();
  const range = resolveRange({ dateFrom, dateTo }, DEFAULT_RANGE_DAYS.revenueDaily, now);
  const outletId = await ownedOutletId(user, requestedOutletId);
  // Jendela "N hari" = hari ini + (N-1) hari sebelumnya, konsisten dengan grafik 7 bar (hari-6..hari ini).
  const { agg, daily } = await repo.getRevenueSummary(user.merchantId, {
    today0: jakartaStartOfDay(now),
    since7: daysAgo(now, 6),
    since30: daysAgo(now, 29),
    dailyFrom: range.fromIso,
    dailyTo: range.toIso,
    outletId,
  });
  // Isi hari-hari tanpa transaksi dengan nol agar grafik lengkap sepanjang rentang
  const dailyMap = new Map(daily.map((d) => [d.date, d]));
  return {
    todayTotal: agg.todayTotal,
    todayCount: agg.todayCount,
    last7DaysTotal: agg.last7DaysTotal,
    last7DaysCount: agg.last7DaysCount,
    last30DaysTotal: agg.last30DaysTotal,
    transactionCount: agg.last30DaysCount,
    avgAmount: agg.avgAmount,
    dateFrom: range.dateFrom,
    dateTo: range.dateTo,
    daily: datesBetween(range.dateFrom, range.dateTo).map((date) => dailyMap.get(date) ?? { date, total: 0, count: 0 }),
  };
};

/** GET /analytics/busy-hours — distribusi jam WIB transaksi QRIS SUCCESS dalam rentang (bawaan 7 hari, ANL-02). */
export const getBusyHours = async (user, { outletId: requestedOutletId, dateFrom, dateTo } = {}) => {
  const range = resolveRange({ dateFrom, dateTo }, DEFAULT_RANGE_DAYS.busyHours);
  const outletId = await ownedOutletId(user, requestedOutletId);
  const rows = await repo.getBusyHoursData(user.merchantId, range.fromIso, range.toIso, outletId);
  const hourMap = new Map(rows.map((r) => [r.hour, r.count]));
  const hours = Array.from({ length: 24 }, (_, h) => ({ hour: h, count: hourMap.get(h) ?? 0 }));
  return { dateFrom: range.dateFrom, dateTo: range.dateTo, hours };
};

/** GET /analytics/by-source — rincian per sumber dalam rentang tanggal (bawaan 30 hari, ANL-04). */
export const getRevenueBySource = async (user, { dateFrom, dateTo, outletId: requestedOutletId } = {}) => {
  const range = resolveRange({ dateFrom, dateTo }, DEFAULT_RANGE_DAYS.bySource);
  const outletId = await ownedOutletId(user, requestedOutletId);
  return repo.getSourceBreakdown(user.merchantId, range.fromIso, range.toIso, outletId);
};

/** GET /analytics/by-outlet — perbandingan antaroutlet (bawaan 30 hari, ANL-06). */
export const getRevenueByOutlet = async (user, { dateFrom, dateTo } = {}) => {
  const range = resolveRange({ dateFrom, dateTo }, DEFAULT_RANGE_DAYS.byOutlet);
  return repo.getRevenueByOutlet(user.merchantId, range.fromIso, range.toIso);
};

/** GET /analytics/revenue/export — rekap bulanan sebagai PDF atau CSV. */
export const exportRevenue = async (user, { month, format, outletId: requestedOutletId }) => {
  const outletId = await ownedOutletId(user, requestedOutletId);
  const [year, mo] = month.split('-').map(Number);
  const monthStart = new Date(`${month}-01T00:00:00+07:00`).toISOString();
  const monthEnd = new Date(new Date(monthStart).getTime() + daysInMonth(year, mo) * DAY_MS).toISOString();
  const monthLabel = new Date(`${month}-15T00:00:00Z`).toLocaleString('id-ID', { month: 'long', year: 'numeric', timeZone: 'UTC' });

  const merchant = await merchantRepo.findMerchantById(user.merchantId);
  const [{ daily, bySource, posOrders, byOutlet }, outlet, productSales] = await Promise.all([
    repo.getMonthlyRecap(user.merchantId, { monthStart, monthEnd, outletId }),
    outletId ? repo.findOutletRef(user.merchantId, outletId) : null,
    // Penjualan paket & rincian produk (PRD-12, ANL-03); rentang order sama dengan ringkasan order POS (created_at).
    posRepo.getProductSales(user.merchantId, { fromIso: monthStart, toIso: monthEnd, outletId, dateColumn: 'created_at' }),
  ]);
  const outletLabel = outlet ? `${outlet.code} - ${outlet.name}` : null;

  if (format === 'csv') {
    return {
      contentType: 'text/csv',
      fileName: `rekap-${month}.csv`,
      buffer: buildCsv(monthLabel, daily, bySource, posOrders, { byOutlet, outletLabel, productSales }),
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
      productSales,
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

const outletName = (o) => (o ? `${o.code} - ${o.name}` : '-');

const buildCsv = (monthLabel, daily, bySource, posOrders, { byOutlet = null, outletLabel = null, productSales = null } = {}) => {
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
  if (productSales?.bundleSales.length) {
    lines.push('', 'Penjualan Paket', csvRow('Outlet', 'Paket', 'Terjual', 'Pendapatan (Rp)'));
    for (const b of productSales.bundleSales) lines.push(csvRow(outletName(b.outlet), b.name, b.quantity, b.total));
  }
  if (productSales?.productBreakdown.length) {
    lines.push('', 'Rincian Produk', csvRow('Outlet', 'Produk', 'Satuan', 'Via Paket', 'Total Terjual', 'Pendapatan (Rp)', 'HPP (Rp)'));
    for (const p of productSales.productBreakdown) {
      lines.push(csvRow(outletName(p.outlet), p.name, p.singleQuantity, p.bundleQuantity, p.quantity, p.total, p.cost ?? ''));
    }
  }
  if (byOutlet) {
    lines.push('', 'Rincian Per Outlet', csvRow('Kode', 'Nama', 'Bruto (Rp)', 'MDR (Rp)', 'Dana Bersih (Rp)', 'Transaksi'));
    for (const row of byOutlet) lines.push(csvRow(row.outlet.code, row.outlet.name, row.total, mdrOf(row), netOf(row), row.count));
  }
  lines.push('', 'Rincian Harian', csvRow('Tanggal', 'Bruto (Rp)', 'MDR (Rp)', 'Dana Bersih (Rp)', 'Transaksi'));
  for (const d of daily) lines.push(csvRow(d.date, d.total, mdrOf(d), netOf(d), d.count));
  return Buffer.from(lines.join('\r\n'), 'utf-8');
};
