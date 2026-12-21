import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildRecapPdf } from '../../src/utils/recap-pdf.js';

const sample = {
  merchantName: 'TOKO BUDI',
  month: '2026-12',
  monthLabel: 'Desember 2026',
  daily: [
    { date: '2026-12-01', total: 150000, count: 3, mdr: 450, net: 149550 },
    { date: '2026-12-02', total: 90000, count: 2, mdr: 270, net: 89730 },
  ],
  bySource: {
    STATIC_QRIS: { total: 100000, count: 2, mdr: 300, net: 99700 },
    TERIMA_PEMBAYARAN: { total: 50000, count: 1, mdr: 150, net: 49850 },
    POS: { total: 90000, count: 2, mdr: 270, net: 89730 },
  },
  posOrders: { CASH: { total: 60000, count: 1 }, QRIS: { total: 30000, count: 1 } },
  byOutlet: [{ outlet: { code: 'OUT-01', name: 'Pusat' }, total: 240000, count: 5, mdr: 720, net: 239280 }],
};

const isValidPdf = (buf) => {
  assert.ok(Buffer.isBuffer(buf));
  const s = buf.toString('latin1');
  assert.ok(s.startsWith('%PDF-'));
  assert.ok(s.trimEnd().endsWith('%%EOF'));
};

describe('recap-pdf.buildRecapPdf (ANL-03)', () => {
  it('mengembalikan Buffer PDF yang valid', async () => {
    isValidPdf(await buildRecapPdf(sample));
  });

  it('kosong (tanpa data) tetap menghasilkan PDF valid', async () => {
    isValidPdf(await buildRecapPdf({ merchantName: '', month: '2026-12', monthLabel: 'Desember 2026', daily: [], bySource: {}, posOrders: {} }));
  });

  it('nama dengan karakter non-ASCII tidak merusak PDF', async () => {
    isValidPdf(await buildRecapPdf({ ...sample, merchantName: 'Kopi Señor (é) ☕' }));
  });

  it('rekap bulan penuh tidak terpotong: banyak hari tetap PDF valid & lebih besar (multi-halaman)', async () => {
    const daily = Array.from({ length: 60 }, (_, i) => ({ date: `2026-12-${String((i % 28) + 1).padStart(2, '0')}`, total: 100000 + i, count: i + 1 }));
    const big = await buildRecapPdf({ ...sample, daily });
    isValidPdf(big);
    const small = await buildRecapPdf(sample);
    assert.ok(big.length > small.length);
  });
});
