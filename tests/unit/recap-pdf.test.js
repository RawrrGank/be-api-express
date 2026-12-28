import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildRecap } from '../../src/modules/analytics/recap.js';
import { buildRecapPdf } from '../../src/utils/recap-pdf.js';

const outlet = { id: 'o1', code: 'OUT-01', name: 'Pusat' };
const dates = Array.from({ length: 31 }, (_, i) => `2026-12-${String(i + 1).padStart(2, '0')}`);
const incomeRows = dates.map((date) => ({ date, outlet, source: 'POS', count: 3, total: 150_000, mdr: 450 }));
const orderRows = [{ date: dates[0], outlet, method: 'CASH', count: 1, gross: 60_000, discount: 5000, net: 55_000, refundCount: 1, refundTotal: 20_000 }];
const product = (i) => ({ outlet, name: `Produk ${i}`, singleQuantity: 1, bundleQuantity: 0, quantity: 1, total: 10_000, cost: i % 2 ? 4000 : null });
const base = { merchantName: 'TOKO BUDI', monthLabel: 'Desember 2026', periodLabel: '1–31 Desember 2026', recap: buildRecap({ dates, incomeRows, orderRows, outlets: [outlet] }) };

const pagesOf = (buf) => {
  assert.ok(Buffer.isBuffer(buf));
  const s = buf.toString('latin1');
  assert.ok(s.startsWith('%PDF-'));
  assert.ok(s.trimEnd().endsWith('%%EOF'));
  return s.match(/\/Type \/Page\b(?!s)/g).length;
};

describe('recap-pdf.buildRecapPdf (ANL-03)', () => {
  it('rincian 31 hari muat dalam satu halaman setelah ringkasan', async () => {
    assert.equal(pagesOf(await buildRecapPdf({ ...base, previous: { label: 'November', total: 4_000_000 } })), 2);
  });

  it('tanpa data dan tanpa pembanding tetap menghasilkan PDF valid', async () => {
    const recap = buildRecap({ dates: [], incomeRows: [], orderRows: [], outlets: [] });
    assert.equal(pagesOf(await buildRecapPdf({ ...base, merchantName: '', recap, previous: { label: 'November', total: 0 } })), 1);
  });

  it('produk yang banyak berlanjut ke halaman berikutnya', async () => {
    const productSales = { productBreakdown: Array.from({ length: 120 }, (_, i) => product(i)), bundleSales: [{ outlet, name: 'Paket', quantity: 1, total: 10_000 }] };
    assert.ok(pagesOf(await buildRecapPdf({ ...base, productSales })) > 4);
  });

  it('emoji dan karakter non-ASCII tidak merusak PDF; rekap satu outlet', async () => {
    const recap = buildRecap({ dates, incomeRows, orderRows });
    pagesOf(await buildRecapPdf({ ...base, merchantName: 'Kopi Señor (é) ☕', outlet, recap }));
  });
});
