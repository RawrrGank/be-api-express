import { FieldErrorCode } from '../../constants/error-codes.js';
import { AppError } from '../../utils/app-error.js';
import { jakartaStartOfDay, toJakartaIso } from '../../utils/datetime.js';
import { buildRecapCsv } from '../../utils/recap-csv.js';
import { buildRecapPdf } from '../../utils/recap-pdf.js';
import { resolveOutletId } from '../../middlewares/auth.js';
import * as merchantRepo from '../merchant/merchant.repository.js';
import * as posRepo from '../pos/pos.repository.js';
import * as repo from './analytics.repository.js';
import { buildRecap } from './recap.js';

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

const MONTH_NAMES = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];

/**
 * Rentang WIB sebuah bulan rekap dan pembandingnya. Bulan berjalan berhenti di hari ini dan dibandingkan dengan
 * tanggal yang sama bulan lalu, sama seperti layar Laporan.
 */
export const recapPeriod = (month, now = new Date()) => {
  const [year, mo] = month.split('-').map(Number);
  const lastDay = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
  const pad = (n) => String(n).padStart(2, '0');
  const today = wibDateStr(now);
  const from = `${month}-01`;
  const monthEnd = `${month}-${pad(lastDay(year, mo))}`;
  const running = today >= from && today < monthEnd;
  const to = running ? today : monthEnd;

  const [prevYear, prevMo] = mo === 1 ? [year - 1, 12] : [year, mo - 1];
  const prevMonth = `${prevYear}-${pad(prevMo)}`;
  const prevDay = running ? Math.min(Number(to.slice(8)), lastDay(prevYear, prevMo)) : lastDay(prevYear, prevMo);
  const prevName = MONTH_NAMES[prevMo - 1];
  const start = (date) => startOfWibDate(date).toISOString();
  return {
    monthLabel: `${MONTH_NAMES[mo - 1]} ${year}`,
    periodLabel: `${to === from ? '1' : `1–${Number(to.slice(8))}`} ${MONTH_NAMES[mo - 1]} ${year}`,
    dates: from > today ? [] : datesBetween(from, to),
    monthStart: start(from),
    monthEnd: start(shiftDateStr(monthEnd, 1)),
    previousStart: start(`${prevMonth}-01`),
    previousEnd: start(shiftDateStr(`${prevMonth}-${pad(prevDay)}`, 1)),
    previousLabel: running ? `${prevDay === 1 ? '1' : `1–${prevDay}`} ${prevName}` : prevName,
  };
};

const slug = (text) => text.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

/** GET /analytics/revenue/export — rekap bulanan: PDF lengkap, atau CSV satu tabel sesuai `dataset`. */
export const exportRevenue = async (user, { month, format, dataset, outletId: requestedOutletId }) => {
  const outletId = await ownedOutletId(user, requestedOutletId);
  const period = recapPeriod(month);
  const { monthStart, monthEnd } = period;
  const [merchant, rows, outlet, productSales] = await Promise.all([
    merchantRepo.findMerchantById(user.merchantId),
    repo.getMonthlyRecap(user.merchantId, { ...period, outletId }),
    outletId ? repo.findOutletRef(user.merchantId, outletId) : null,
    // Penjualan paket & rincian produk (PRD-12, ANL-03); rentang order sama dengan ringkasan order kasir (created_at).
    posRepo.getProductSales(user.merchantId, { fromIso: monthStart, toIso: monthEnd, outletId, dateColumn: 'created_at' }),
  ]);
  const outletSlug = outlet ? slug(`${outlet.code}-${outlet.name}`) : 'semua-outlet';

  if (format === 'csv') {
    return {
      contentType: 'text/csv; charset=utf-8',
      fileName: `rekap-${dataset}_${month}_${outletSlug}.csv`,
      buffer: buildRecapCsv(dataset, { ...rows, productSales }),
    };
  }
  return {
    contentType: 'application/pdf',
    fileName: `rekap_${month}_${outletSlug}.pdf`,
    buffer: await buildRecapPdf({
      merchantName: merchant?.businessName,
      monthLabel: period.monthLabel,
      periodLabel: period.periodLabel,
      outlet,
      recap: buildRecap({ dates: period.dates, ...rows }),
      productSales,
      previous: { label: period.previousLabel, total: rows.previousTotal },
    }),
  };
};
