/**
 * CSV rekap bulanan (ANL-03): satu berkas = satu tabel, baris pertama = judul kolom.
 * Pemisah titik koma + UTF-8 BOM supaya langsung terbagi per kolom di Excel berformat wilayah Indonesia.
 * Sel angka dibiarkan numerik (tanpa "Rp") agar bisa dijumlah dan dipivot.
 */
import { METHOD_LABELS, NO_OUTLET, SOURCE_LABELS } from '../modules/analytics/recap.js';

const BOM = '\uFEFF';

const cell = (value) => {
  if (typeof value === 'number') return String(value);
  let text = String(value ?? '');
  // Nama produk/outlet diisi pengguna: awalan ini dibaca Excel sebagai rumus (CSV injection).
  if (/^\s*[=+\-@]/.test(text) && text !== '-') text = `'${text}`;
  return /[";,\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

const outletCells = (row) => {
  const outlet = row.outlet ?? NO_OUTLET;
  return [outlet.code, outlet.name];
};

const DATASETS = {
  'uang-masuk': {
    header: ['Tanggal', 'Kode Outlet', 'Nama Outlet', 'Sumber', 'Transaksi', 'Uang Masuk (Rp)', 'MDR (Rp)', 'Dana Bersih (Rp)'],
    rows: ({ incomeRows }) => incomeRows.map((r) => [
      r.date, ...outletCells(r), SOURCE_LABELS[r.source] ?? r.source, r.count, r.total, r.mdr, r.total - r.mdr,
    ]),
  },
  'order-kasir': {
    header: [
      'Tanggal', 'Kode Outlet', 'Nama Outlet', 'Metode', 'Order Lunas', 'Penjualan Kotor (Rp)', 'Diskon (Rp)',
      'Penjualan Bersih (Rp)', 'Order Refund', 'Nilai Refund (Rp)',
    ],
    rows: ({ orderRows }) => orderRows.map((r) => [
      r.date, ...outletCells(r), METHOD_LABELS[r.method] ?? r.method, r.count, r.gross, r.discount, r.net, r.refundCount, r.refundTotal,
    ]),
  },
  produk: {
    header: [
      'Kode Outlet', 'Nama Outlet', 'Produk', 'Terjual Satuan', 'Terjual Lewat Paket', 'Total Terjual', 'Pendapatan (Rp)', 'HPP (Rp)',
    ],
    rows: ({ productSales }) => productSales.productBreakdown.map((p) => [
      ...outletCells(p), p.name, p.singleQuantity, p.bundleQuantity, p.quantity, p.total, p.cost,
    ]),
  },
  paket: {
    header: ['Kode Outlet', 'Nama Outlet', 'Paket', 'Terjual', 'Pendapatan (Rp)'],
    rows: ({ productSales }) => productSales.bundleSales.map((b) => [...outletCells(b), b.name, b.quantity, b.total]),
  },
};

export const RECAP_DATASETS = Object.keys(DATASETS);

/** @returns {Buffer} isi berkas CSV untuk `dataset`. */
export const buildRecapCsv = (dataset, data) => {
  const { header, rows } = DATASETS[dataset];
  const lines = [header, ...rows(data)].map((row) => row.map(cell).join(';'));
  return Buffer.from(`${BOM}${lines.join('\r\n')}\r\n`, 'utf-8');
};
