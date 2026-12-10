import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildRecapPdf } from '../../src/utils/recap-pdf.js';

const sample = {
  merchantName: 'TOKO BUDI',
  month: '2026-12',
  monthLabel: 'Desember 2026',
  daily: [
    { date: '2026-12-01', total: 150000, count: 3 },
    { date: '2026-12-02', total: 90000, count: 2 },
  ],
  bySource: {
    STATIC_QRIS: { total: 100000, count: 2 },
    TERIMA_PEMBAYARAN: { total: 50000, count: 1 },
    POS: { total: 90000, count: 2 },
  },
  posOrders: { CASH: { total: 60000, count: 1 }, QRIS: { total: 30000, count: 1 } },
};

describe('recap-pdf.buildRecapPdf (ANL-03)', () => {
  const pdf = buildRecapPdf(sample);
  const asLatin1 = pdf.toString('latin1');

  it('mengembalikan Buffer PDF 1.4 yang diakhiri %%EOF', () => {
    assert.ok(Buffer.isBuffer(pdf));
    assert.ok(asLatin1.startsWith('%PDF-1.4'));
    assert.ok(asLatin1.trimEnd().endsWith('%%EOF'));
  });

  it('offset xref sejajar dengan jumlah objek (struktur valid)', () => {
    const size = Number(asLatin1.match(/\/Size (\d+)/)[1]);
    const nObj = (asLatin1.match(/\d+ 0 obj/g) ?? []).length;
    assert.equal(size, nObj + 1); // +1 untuk free object 0
  });

  it('kosong (tanpa data) tetap menghasilkan PDF valid', () => {
    const empty = buildRecapPdf({ merchantName: '', month: '2026-12', monthLabel: 'Desember 2026', daily: [], bySource: {}, posOrders: {} });
    assert.ok(empty.toString('latin1').startsWith('%PDF-1.4'));
  });

  it('karakter non-ASCII pada nama merchant tidak merusak stream', () => {
    const out = buildRecapPdf({ ...sample, merchantName: 'Kopi Señor (é) \\test' });
    assert.ok(out.toString('latin1').includes('%%EOF'));
  });
});
