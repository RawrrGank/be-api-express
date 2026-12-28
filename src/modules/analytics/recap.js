/**
 * Data rekap bulanan (ANL-03). Semua tabel diturunkan dari baris yang sama (tanggal × outlet × sumber),
 * sehingga total per sumber, per outlet, dan harian selalu sama.
 */
export const SOURCE_LABELS = { STATIC_QRIS: 'QRIS Statis', TERIMA_PEMBAYARAN: 'Terima Pembayaran', POS: 'POS Kasir' };
export const METHOD_LABELS = { CASH: 'Tunai', QRIS: 'QRIS' };
export const NO_OUTLET = { id: null, code: '-', name: 'Tanpa outlet' };

const INCOME_KEYS = ['count', 'total', 'mdr'];
const ORDER_KEYS = ['count', 'gross', 'discount', 'net', 'refundCount', 'refundTotal'];

const sumBy = (rows, keys) => Object.fromEntries(keys.map((key) => [key, rows.reduce((sum, row) => sum + row[key], 0)]));
const income = (rows) => {
  const sum = sumBy(rows, INCOME_KEYS);
  return { ...sum, net: sum.total - sum.mdr }; // Dana bersih = uang masuk − MDR
};

/**
 * @param {string[]} dates semua tanggal yang tercakup; hari tanpa transaksi tetap tampil dengan nilai 0.
 * @param {object[]} incomeRows pembayaran QRIS SUCCESS per tanggal × outlet × sumber.
 * @param {object[]} orderRows order kasir per tanggal × outlet × metode.
 * @param {object[]|null} outlets semua outlet merchant; null bila rekap disaring ke satu outlet.
 */
export const buildRecap = ({ dates, incomeRows, orderRows, outlets = null }) => {
  const outletKey = (row) => row.outlet?.id ?? null;
  const allDates = [...new Set([...dates, ...incomeRows.map((row) => row.date)])].sort();
  const sources = [...new Set([...Object.keys(SOURCE_LABELS), ...incomeRows.map((row) => row.source)])];
  const withoutOutlet = incomeRows.some((row) => outletKey(row) === null) ? [NO_OUTLET] : [];
  return {
    total: income(incomeRows),
    daily: allDates.map((date) => ({ date, ...income(incomeRows.filter((row) => row.date === date)) })),
    bySource: sources.map((source) => ({
      label: SOURCE_LABELS[source] ?? source,
      ...income(incomeRows.filter((row) => row.source === source)),
    })),
    byOutlet: outlets && [...outlets, ...withoutOutlet].map((outlet) => ({
      outlet,
      ...income(incomeRows.filter((row) => outletKey(row) === outlet.id)),
    })),
    orders: Object.entries(METHOD_LABELS).map(([method, label]) => ({
      method,
      label,
      ...sumBy(orderRows.filter((row) => row.method === method), ORDER_KEYS),
    })),
    ordersTotal: sumBy(orderRows, ORDER_KEYS),
  };
};
