import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildRecapCsv } from '../../src/utils/recap-csv.js';

const outlet = { id: 'o1', code: 'OUT-01', name: 'Tebet' };
const productSales = { productBreakdown: [], bundleSales: [] };
const linesOf = (dataset, data) => buildRecapCsv(dataset, { incomeRows: [], orderRows: [], productSales, ...data }).toString('utf-8').split('\r\n');

describe('recap-csv.buildRecapCsv (ANL-03)', () => {
  it('uang-masuk: BOM, titik koma, satu tabel, dan angka murni', () => {
    const lines = linesOf('uang-masuk', { incomeRows: [{ date: '2026-11-02', outlet, source: 'TERIMA_PEMBAYARAN', count: 2, total: 1_600_000, mdr: 4800 }] });
    assert.deepEqual(lines, [
      '\uFEFFTanggal;Kode Outlet;Nama Outlet;Sumber;Transaksi;Uang Masuk (Rp);MDR (Rp);Dana Bersih (Rp)',
      '2026-11-02;OUT-01;Tebet;Terima Pembayaran;2;1600000;4800;1595200',
      '',
    ]);
  });

  it('order-kasir: tunai, diskon, dan refund ikut tercatat', () => {
    const row = { date: '2026-11-02', outlet, method: 'CASH', count: 3, gross: 90_000, discount: 5000, net: 85_000, refundCount: 1, refundTotal: 20_000 };
    assert.equal(linesOf('order-kasir', { orderRows: [row] })[1], '2026-11-02;OUT-01;Tebet;Tunai;3;90000;5000;85000;1;20000');
  });

  it('produk & paket: HPP kosong dibiarkan kosong', () => {
    const sales = {
      productBreakdown: [{ outlet, name: 'Kopi Susu', singleQuantity: 1, bundleQuantity: 2, quantity: 3, total: 54_000, cost: null }],
      bundleSales: [{ outlet, name: 'Paket Hemat', quantity: 2, total: 60_000 }],
    };
    assert.equal(linesOf('produk', { productSales: sales })[1], 'OUT-01;Tebet;Kopi Susu;1;2;3;54000;');
    assert.equal(linesOf('paket', { productSales: sales })[1], 'OUT-01;Tebet;Paket Hemat;2;60000');
  });

  it('teks berawalan rumus dinetralkan; pemisah dan kutip di-escape', () => {
    const named = (name) => linesOf('paket', { productSales: { ...productSales, bundleSales: [{ outlet, name, quantity: 1, total: 1 }] } })[1];
    assert.equal(named('=SUM(A1)'), "OUT-01;Tebet;'=SUM(A1);1;1");
    assert.equal(named('@cmd'), "OUT-01;Tebet;'@cmd;1;1");
    assert.equal(named('Kopi; "Susu"'), 'OUT-01;Tebet;"Kopi; ""Susu""";1;1');
  });

  it('baris tanpa outlet tidak hilang; tanpa data hanya judul kolom', () => {
    assert.match(linesOf('uang-masuk', { incomeRows: [{ date: '2026-11-02', outlet: null, source: 'POS', count: 1, total: 10, mdr: 0 }] })[1], /;-;Tanpa outlet;/);
    assert.equal(linesOf('order-kasir', {}).filter(Boolean).length, 1);
  });
});
