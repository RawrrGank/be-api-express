// Uji unit logika paket produk (PRD-12, BC-54 sampai BC-56).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  allocateBundleRevenue,
  bundleCostPrice,
  bundleStock,
  expandCartStock,
  sameComposition,
  viaBundleNote,
} from '../../src/modules/pos/pos.bundle.js';
import { toOrder, toProduct } from '../../src/modules/pos/pos.mapper.js';
import { productCreateBody, productUpdateBody } from '../../src/modules/pos/pos.schema.js';

const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

describe('stok turunan paket (BC-54)', () => {
  it('FLOOR(MIN(stok ÷ qty)) dari komponen ber-stok', () => {
    const result = bundleStock([
      { unlimitedStock: false, stockCurrent: 10, quantity: 1 },
      { unlimitedStock: false, stockCurrent: 7, quantity: 2 },
    ]);
    assert.deepEqual(result, { unlimitedStock: false, stockCurrent: 3 });
  });

  it('komponen tanpa stok diabaikan; semua tanpa stok → paket tanpa stok', () => {
    assert.deepEqual(
      bundleStock([
        { unlimitedStock: true, stockCurrent: 0, quantity: 5 },
        { unlimitedStock: false, stockCurrent: 4, quantity: 1 },
      ]),
      { unlimitedStock: false, stockCurrent: 4 },
    );
    assert.deepEqual(bundleStock([{ unlimitedStock: true, stockCurrent: 0, quantity: 1 }, { unlimitedStock: true, stockCurrent: 0, quantity: 1 }]), {
      unlimitedStock: true,
      stockCurrent: 0,
    });
  });

  it('komponen habis → stok paket 0; tanpa komponen → 0', () => {
    assert.equal(bundleStock([{ unlimitedStock: false, stockCurrent: 0, quantity: 1 }, { unlimitedStock: false, stockCurrent: 9, quantity: 1 }]).stockCurrent, 0);
    assert.deepEqual(bundleStock([]), { unlimitedStock: false, stockCurrent: 0 });
  });

  it('harga modal paket = Σ HPP × qty; null bila ada komponen tanpa HPP', () => {
    assert.equal(bundleCostPrice([{ costPrice: 5_000, quantity: 1 }, { costPrice: 2_000, quantity: 2 }]), 9_000);
    assert.equal(bundleCostPrice([{ costPrice: 5_000, quantity: 1 }, { costPrice: null, quantity: 2 }]), null);
  });
});

describe('alokasi pendapatan paket (BC-56)', () => {
  it('proporsional harga jual × qty dan Σ alokasi = total persis', () => {
    // Kopi 18.000 ×1, Roti 12.000 ×2 → bobot 18.000 : 24.000; paket Rp30.000
    const alloc = allocateBundleRevenue(30_000, [
      { sellPrice: 18_000, quantity: 1 },
      { sellPrice: 12_000, quantity: 2 },
    ]);
    assert.deepEqual(alloc, [12_857, 17_143]);
    assert.equal(alloc.reduce((a, b) => a + b, 0), 30_000);
  });

  it('sisa pembulatan masuk ke komponen berbobot terbesar', () => {
    const alloc = allocateBundleRevenue(100, [
      { sellPrice: 1, quantity: 1 },
      { sellPrice: 1, quantity: 1 },
      { sellPrice: 2, quantity: 1 },
    ]);
    assert.deepEqual(alloc, [25, 25, 50]);
    const odd = allocateBundleRevenue(10, [{ sellPrice: 1, quantity: 1 }, { sellPrice: 1, quantity: 1 }, { sellPrice: 1, quantity: 1 }]);
    assert.deepEqual(odd, [4, 3, 3], 'seri → komponen pertama menyerap sisa');
  });

  it('semua harga 0 → proporsi qty', () => {
    assert.deepEqual(allocateBundleRevenue(9, [{ sellPrice: 0, quantity: 1 }, { sellPrice: 0, quantity: 2 }]), [3, 6]);
  });

  it('nominal besar tidak kehilangan presisi', () => {
    const alloc = allocateBundleRevenue(999_999_999_999, [
      { sellPrice: 999_999_999_999, quantity: 999 },
      { sellPrice: 1, quantity: 1 },
    ]);
    assert.equal(alloc.reduce((a, b) => a + b, 0), 999_999_999_999);
  });
});

describe('pecah keranjang ke komponen (BC-54)', () => {
  const productMap = new Map([
    ['kopi', { id: 'kopi', name: 'Kopi', productType: 'SINGLE' }],
    ['roti', { id: 'roti', name: 'Roti', productType: 'SINGLE' }],
    ['hemat', { id: 'hemat', name: 'Paket Hemat', productType: 'BUNDLE' }],
  ]);
  const components = new Map([['hemat', [{ componentId: 'kopi', quantity: 1 }, { componentId: 'roti', quantity: 2 }]]]);

  it('paket + produk satuan yang sama dijumlah; catatan riwayat menyebut paket', () => {
    const { qtyMap, viaBundle } = expandCartStock(
      [{ productId: 'hemat', quantity: 3 }, { productId: 'kopi', quantity: 2 }],
      productMap,
      components,
    );
    assert.deepEqual(Object.fromEntries(qtyMap), { kopi: 5, roti: 6 });
    assert.equal(qtyMap.has('hemat'), false, 'paket tidak punya stok sendiri');
    assert.equal(viaBundleNote(viaBundle.get('roti')), 'Termasuk via paket: Paket Hemat ×6');
    assert.equal(viaBundleNote(undefined), null);
  });

  it('sameComposition mendeteksi perubahan isi paket', () => {
    const a = new Map([['b', [{ componentId: 'x', quantity: 1 }, { componentId: 'y', quantity: 2 }]]]);
    const reordered = new Map([['b', [{ componentId: 'y', quantity: 2 }, { componentId: 'x', quantity: 1 }]]]);
    const changed = new Map([['b', [{ componentId: 'x', quantity: 1 }, { componentId: 'y', quantity: 3 }]]]);
    assert.equal(sameComposition(a, reordered), true);
    assert.equal(sameComposition(a, changed), false);
  });
});

describe('mapper paket', () => {
  it('produk BUNDLE: stok, harga modal, dan tanpa-stok diturunkan dari komponen', () => {
    const view = toProduct(
      { id: 'b', productType: 'BUNDLE', categoryId: 'c', name: 'Paket', sellPrice: 30_000, costPrice: null, unit: 'pkt',
        active: true, unlimitedStock: false, minStockThreshold: null, stockCurrent: 0, stockTotal: 0 },
      [],
      {
        outletId: 'o',
        includeTotal: true,
        outletStocks: [{ outlet: { id: 'o' }, stockCurrent: 0 }],
        components: [
          { componentId: 'k', name: 'Kopi', quantity: 1, sellPrice: 18_000, costPrice: 6_000, active: true, unlimitedStock: false, stockCurrent: 10 },
          { componentId: 'r', name: 'Roti', quantity: 2, sellPrice: 12_000, costPrice: 4_000, active: true, unlimitedStock: false, stockCurrent: 7 },
        ],
      },
    );
    assert.equal(view.productType, 'BUNDLE');
    assert.equal(view.stockCurrent, 3);
    assert.equal(view.stockTotal, 3);
    assert.equal(view.costPrice, 14_000);
    assert.equal(view.outletStocks[0].stockCurrent, 3);
    assert.equal(view.outletStocks[0].low, false);
    assert.equal(view.components.length, 2);
    assert.equal(view.components[1].quantity, 2);
  });

  it('produk SINGLE: components null', () => {
    const view = toProduct({ id: 's', categoryId: 'c', name: 'Kopi', sellPrice: 1, unit: 'pcs', active: true, unlimitedStock: false });
    assert.equal(view.productType, 'SINGLE');
    assert.equal(view.components, null);
  });

  it('order: baris COMPONENT bersarang di bawah paketnya', () => {
    const order = toOrder({
      order: { id: 'o', orderNumber: 'TRX', status: 'PAID', method: 'CASH', grossTotal: 40_000, netTotal: 40_000 },
      items: [
        { id: 'i1', productId: 'b', name: 'Paket', sellPrice: 30_000, costPrice: null, quantity: 1, unit: 'pkt', lineTotal: 30_000, itemType: 'BUNDLE' },
        { id: 'i2', productId: 'r', name: 'Roti', sellPrice: 12_000, costPrice: 4_000, quantity: 2, unit: 'pcs', lineTotal: 17_143, itemType: 'COMPONENT', parentItemId: 'i1' },
        { id: 'i3', productId: 'k', name: 'Kopi', sellPrice: 18_000, costPrice: 6_000, quantity: 1, unit: 'pcs', lineTotal: 12_857, itemType: 'COMPONENT', parentItemId: 'i1' },
        { id: 'i4', productId: 'a', name: 'Air', sellPrice: 10_000, costPrice: null, quantity: 1, unit: 'btl', lineTotal: 10_000, itemType: 'SINGLE' },
      ],
    });
    assert.equal(order.items.length, 2, 'komponen tidak muncul di level atas');
    const bundle = order.items.find((i) => i.productType === 'BUNDLE');
    assert.deepEqual(bundle.components.map((c) => c.name), ['Kopi', 'Roti']);
    assert.equal(bundle.components.reduce((s, c) => s + c.total, 0), bundle.total);
    assert.equal(order.items.find((i) => i.productType === 'SINGLE').components, null);
  });
});

describe('skema paket', () => {
  const base = { categoryId: uuid(1), name: 'Paket Hemat', sellPrice: 30_000, unit: 'pkt' };
  const components = [{ productId: uuid(2), quantity: 1 }, { productId: uuid(3), quantity: 2 }];

  it('SINGLE default, unlimitedStock default false', () => {
    const r = productCreateBody.safeParse(base);
    assert.equal(r.success, true);
    assert.equal(r.data.productType, 'SINGLE');
    assert.equal(r.data.unlimitedStock, false);
  });

  it('BUNDLE wajib components ≥ 2 dan unik; field stok/HPP ditolak', () => {
    assert.equal(productCreateBody.safeParse({ ...base, productType: 'BUNDLE', components }).success, true);
    const missing = productCreateBody.safeParse({ ...base, productType: 'BUNDLE' });
    assert.equal(missing.success, false);
    assert.ok(missing.error.issues.some((i) => i.path.join('.') === 'components'));
    const one = productCreateBody.safeParse({ ...base, productType: 'BUNDLE', components: components.slice(0, 1) });
    assert.equal(one.success, false);
    const dup = productCreateBody.safeParse({ ...base, productType: 'BUNDLE', components: [components[0], components[0]] });
    assert.ok(dup.error.issues.some((i) => i.path.join('.') === 'components.1.productId'));
    const stock = productCreateBody.safeParse({ ...base, productType: 'BUNDLE', components, initialStock: 5, costPrice: 1 });
    assert.deepEqual(stock.error.issues.map((i) => i.path.join('.')).sort(), ['costPrice', 'initialStock']);
  });

  it('components untuk SINGLE ditolak; productType tidak bisa diubah lewat PATCH', () => {
    assert.equal(productCreateBody.safeParse({ ...base, components }).success, false);
    assert.equal(productUpdateBody.safeParse({ productType: 'BUNDLE' }).success, false);
    assert.equal(productUpdateBody.safeParse({ components }).success, true);
  });
});
