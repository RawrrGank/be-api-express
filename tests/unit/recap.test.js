import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { recapPeriod } from '../../src/modules/analytics/analytics.service.js';
import { buildRecap } from '../../src/modules/analytics/recap.js';

const a = { id: 'a', code: 'A', name: 'Tebet' };
const b = { id: 'b', code: 'B', name: 'Senayan' };
const c = { id: 'c', code: 'C', name: 'Baru' };
const sum = (rows, key) => rows.reduce((s, r) => s + r[key], 0);

describe('recap.buildRecap (ANL-03)', () => {
  const incomeRows = [
    { date: '2026-11-01', outlet: a, source: 'STATIC_QRIS', count: 2, total: 50_000, mdr: 0 },
    { date: '2026-11-01', outlet: b, source: 'POS', count: 1, total: 700_000, mdr: 2100 },
    { date: '2026-11-03', outlet: null, source: 'POS', count: 1, total: 10_000, mdr: 0 },
  ];
  const orderRows = [
    { date: '2026-11-01', outlet: b, method: 'CASH', count: 1, gross: 30_000, discount: 2000, net: 28_000, refundCount: 0, refundTotal: 0 },
    { date: '2026-11-01', outlet: b, method: 'QRIS', count: 1, gross: 10_000, discount: 0, net: 10_000, refundCount: 1, refundTotal: 700_000 },
  ];
  const recap = buildRecap({ dates: ['2026-11-01', '2026-11-02', '2026-11-03'], incomeRows, orderRows, outlets: [a, b, c] });

  it('total per sumber, per outlet, dan harian sama persis', () => {
    assert.deepEqual(recap.total, { count: 4, total: 760_000, mdr: 2100, net: 757_900 });
    for (const rows of [recap.bySource, recap.byOutlet, recap.daily]) {
      for (const key of ['count', 'total', 'mdr', 'net']) assert.equal(sum(rows, key), recap.total[key], key);
    }
  });

  it('hari kosong dan outlet tanpa transaksi tetap tampil; pembayaran tanpa outlet tidak hilang', () => {
    assert.deepEqual(recap.daily[1], { date: '2026-11-02', count: 0, total: 0, mdr: 0, net: 0 });
    assert.deepEqual(recap.byOutlet.map((r) => [r.outlet.name, r.total]), [['Tebet', 50_000], ['Senayan', 700_000], ['Baru', 0], ['Tanpa outlet', 10_000]]);
  });

  it('tunai tidak masuk uang masuk; diskon dan refund tercatat di penjualan kasir', () => {
    assert.deepEqual(recap.orders.map((o) => [o.label, o.net]), [['Tunai', 28_000], ['QRIS', 10_000]]);
    assert.equal(recap.ordersTotal.discount, 2000);
    assert.equal(recap.ordersTotal.refundTotal, 700_000);
  });

  it('rekap satu outlet tidak memuat tabel outlet', () => {
    assert.equal(buildRecap({ dates: [], incomeRows: [], orderRows: [] }).byOutlet, null);
  });
});

describe('recapPeriod', () => {
  it('bulan selesai: semua tanggal, dibanding bulan sebelumnya penuh', () => {
    const p = recapPeriod('2026-11', new Date('2026-12-28T05:00:00Z'));
    assert.equal(p.dates.length, 30);
    assert.equal(p.periodLabel, '1–30 November 2026');
    assert.equal(p.previousLabel, 'Oktober');
    assert.equal(p.monthStart, '2026-10-31T17:00:00.000Z');
    assert.equal(p.monthEnd, '2026-11-30T17:00:00.000Z');
    assert.equal(p.previousEnd, p.monthStart);
  });

  it('bulan berjalan berhenti di hari ini (WIB) dan dibanding tanggal yang sama', () => {
    const p = recapPeriod('2026-12', new Date('2026-12-27T18:00:00Z')); // 28 Des 01.00 WIB
    assert.equal(p.dates.at(-1), '2026-12-28');
    assert.equal(p.previousLabel, '1–28 November');
    assert.equal(p.previousEnd, '2026-11-28T17:00:00.000Z');
  });

  it('Januari mundur ke Desember; Februari lebih pendek; bulan depan kosong', () => {
    const now = new Date('2027-03-31T05:00:00Z');
    assert.equal(recapPeriod('2027-01', now).previousStart, '2026-11-30T17:00:00.000Z');
    assert.equal(recapPeriod('2027-03', now).previousLabel, 'Februari');
    assert.equal(recapPeriod('2027-03', new Date('2027-03-30T05:00:00Z')).previousLabel, '1–28 Februari');
    assert.deepEqual(recapPeriod('2027-04', now).dates, []);
  });
});
