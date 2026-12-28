// Uji integrasi paket produk / bundle (PRD-12, BC-54 sampai BC-56): stok paket turunan dari komponen,
// checkout memotong stok komponen di outlet order, snapshot & alokasi di order, guard katalog, salin katalog, laporan.
import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { after, describe, it } from 'node:test';
import { api, cleanupUsers, closeInfra, createUser, initInfra, query, uniq } from '../helpers/integration.js';

const infraReady = await initInfra('pos-bundle.integration');
const createdUserIds = new Set();

const insertOutlet = async (merchantId, merchantCode, seq, { primary = false } = {}) => {
  const outletId = randomUUID();
  const nmid = `ID${randomBytes(8).toString('hex').toUpperCase()}`;
  await query(
    `INSERT INTO outlets (id, merchant_id, code, name, display_name_qris, address, city_code, nmid, status, is_primary)
     VALUES (:id, :m, :code, :name, 'PAKET TEST', 'Jl. Uji', 'JKT', :nmid, 'ACTIVE', :primary)`,
    { id: outletId, m: merchantId, code: `${merchantCode}-0${seq}`, name: `Outlet ${seq} ${uniq()}`.slice(0, 40), nmid, primary: primary ? 1 : 0 },
  );
  await query(
    `INSERT INTO qris_static (id, merchant_id, qr_string, nmid, mcc, city, outlet_id)
     VALUES (:id, :merchantId, 'QR_TEST', :nmid, '5812', 'JAKARTA', :outletId)`,
    { id: randomUUID(), merchantId, nmid, outletId },
  );
  return outletId;
};

const createCategory = async (token, outletId) => {
  const res = await api(token).post('/pos/categories').send({ name: `Kategori ${uniq()}`, ...(outletId && { outletId }) });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.data.id;
};

/** Merchant aktif + POS aktif, outlet A (utama) & B, kategori di masing-masing. */
const setup = async () => {
  const owner = await createUser(createdUserIds);
  const merchantId = randomUUID();
  const merchantCode = randomBytes(2).toString('hex');
  await query(
    `INSERT INTO merchants
       (id, owner_user_id, status, business_name, merchant_code, mid, nmid, mcc, business_type_code, city_code, activated_at)
     VALUES (:id, :ownerId, 'ACTIVE', :businessName, :merchantCode, :mid, :nmid, '5812', 'FNB', 'JKT',
       SYS_EXTRACT_UTC(SYSTIMESTAMP))`,
    {
      id: merchantId,
      ownerId: owner.id,
      businessName: `Paket ${uniq()}`,
      merchantCode,
      mid: `1${String(randomInt(1e13, 1e14))}`,
      nmid: `ID${randomBytes(8).toString('hex').toUpperCase()}`,
    },
  );
  await query('UPDATE users SET merchant_id = :merchantId WHERE id = :ownerId', { merchantId, ownerId: owner.id });
  const outletA = await insertOutlet(merchantId, merchantCode, 1, { primary: true });
  const outletB = await insertOutlet(merchantId, merchantCode, 2);
  const login = await api().post('/auth/login').send({ identifier: owner.email, password: 'rahasia123' });
  assert.equal(login.status, 200, JSON.stringify(login.body));
  const token = login.body.data.tokens.accessToken;
  assert.equal((await api(token).post('/pos/activate')).status, 200);
  const categoryA = await createCategory(token);
  const categoryB = await createCategory(token, outletB);
  return { token, merchantId, outletA, outletB, categoryA, categoryB };
};

const createProduct = async (token, categoryId, overrides = {}) => {
  const res = await api(token)
    .post('/pos/products')
    .send({ categoryId, name: `Produk ${uniq()}`, sellPrice: 10_000, unit: 'pcs', ...overrides });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.data;
};

/** Kopi (18rb, HPP 6rb, stok 10) + Roti (12rb, HPP 4rb, stok 7) + Paket Hemat (1 Kopi + 2 Roti, 30rb). */
const withBundle = async () => {
  const ctx = await setup();
  const kopi = await createProduct(ctx.token, ctx.categoryA, { name: `Kopi ${uniq()}`, sellPrice: 18_000, costPrice: 6_000, initialStock: 10, minStockThreshold: 2 });
  const roti = await createProduct(ctx.token, ctx.categoryA, { name: `Roti ${uniq()}`, sellPrice: 12_000, costPrice: 4_000, initialStock: 7 });
  const bundle = await createProduct(ctx.token, ctx.categoryA, {
    name: `Paket Hemat ${uniq()}`,
    sellPrice: 30_000,
    unit: 'pkt',
    productType: 'BUNDLE',
    components: [{ productId: kopi.id, quantity: 1 }, { productId: roti.id, quantity: 2 }],
  });
  return { ...ctx, kopi, roti, bundle };
};

const stockOf = async (token, productId) => {
  const res = await api(token).get(`/pos/products/${productId}`);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body.data.stockCurrent;
};

describe('Paket produk / bundle (integrasi)', { skip: !infraReady && 'Oracle/Redis tidak tersedia' }, () => {
  after(async () => {
    await cleanupUsers(createdUserIds).catch((err) => console.error('cleanup paket gagal:', err.message));
    await closeInfra();
  });

  it('buat paket: stok, harga modal, dan isi diturunkan dari komponen; paket tanpa stok sendiri', async () => {
    const { token, outletA, kopi, roti, bundle } = await withBundle();
    assert.equal(bundle.productType, 'BUNDLE');
    assert.equal(bundle.stockCurrent, 3, 'min(10 ÷ 1, 7 ÷ 2) = 3');
    assert.equal(bundle.stockTotal, 3);
    assert.equal(bundle.costPrice, 14_000);
    assert.equal(bundle.unlimitedStock, false);
    assert.equal(bundle.minStockThreshold, null);
    assert.equal(bundle.outletStocks[0].stockCurrent, 3);
    assert.deepEqual(bundle.components.map((c) => [c.productId, c.quantity]).sort(), [[kopi.id, 1], [roti.id, 2]].sort());

    const list = await api(token).get(`/pos/products?outletId=${outletA}&productType=BUNDLE`);
    assert.equal(list.status, 200, JSON.stringify(list.body));
    assert.deepEqual(list.body.data.map((p) => p.id), [bundle.id]);
    assert.equal(list.body.data[0].stockCurrent, 3);
    const singles = await api(token).get(`/pos/products?outletId=${outletA}&productType=SINGLE`);
    assert.equal(singles.body.data.some((p) => p.id === bundle.id), false);

    const adjust = await api(token).post(`/pos/products/${bundle.id}/stock`).send({ type: 'IN', quantity: 5 });
    assert.equal(adjust.status, 409);
    assert.equal(adjust.body.error.code, 'CONFLICT');
    const history = await api(token).get(`/pos/products/${bundle.id}/stock/history`);
    assert.equal(history.body.data.length, 0, 'paket tidak punya riwayat stok sendiri');

    // Stok komponen berubah → stok paket ikut.
    await api(token).post(`/pos/products/${roti.id}/stock`).send({ type: 'IN', quantity: 13 });
    assert.equal(await stockOf(token, bundle.id), 10, 'min(10, 20 ÷ 2) = 10');
    const opsRows = await query('SELECT COUNT(*) AS n FROM outlet_product_stock WHERE product_id = :id', { id: bundle.id });
    assert.equal(Number(opsRows.rows[0].N), 0);
  });

  it('validasi isi paket: outlet lain, nonaktif, paket bersarang, jenis, dan field stok ditolak 422', async () => {
    const { token, categoryA, categoryB, outletB, kopi, roti, bundle } = await withBundle();
    const other = await createProduct(token, categoryB, { outletId: outletB });
    const inactive = await createProduct(token, categoryA);
    assert.equal((await api(token).patch(`/pos/products/${inactive.id}/status`).send({ active: false })).status, 200);

    const send = (components, extra = {}) =>
      api(token).post('/pos/products').send({
        categoryId: categoryA, name: `Paket ${uniq()}`, sellPrice: 5_000, unit: 'pkt', productType: 'BUNDLE', components, ...extra,
      });
    const crossOutlet = await send([{ productId: kopi.id, quantity: 1 }, { productId: other.id, quantity: 1 }]);
    assert.equal(crossOutlet.status, 422);
    assert.deepEqual(crossOutlet.body.error.details.map((d) => d.field), ['components.1.productId']);
    const nested = await send([{ productId: kopi.id, quantity: 1 }, { productId: bundle.id, quantity: 1 }]);
    assert.equal(nested.status, 422);
    assert.match(nested.body.error.details[0].message, /paket/);
    const withInactive = await send([{ productId: inactive.id, quantity: 1 }, { productId: roti.id, quantity: 1 }]);
    assert.deepEqual(withInactive.body.error.details.map((d) => d.field), ['components.0.productId']);
    const stockField = await send([{ productId: kopi.id, quantity: 1 }, { productId: roti.id, quantity: 1 }], { initialStock: 3 });
    assert.equal(stockField.status, 422);

    const singleWithComponents = await api(token).patch(`/pos/products/${kopi.id}`).send({ components: [{ productId: roti.id, quantity: 1 }, { productId: inactive.id, quantity: 1 }] });
    assert.equal(singleWithComponents.status, 422);
    const bundleCost = await api(token).patch(`/pos/products/${bundle.id}`).send({ costPrice: 1_000 });
    assert.equal(bundleCost.status, 422);
    assert.equal(bundleCost.body.error.details[0].field, 'costPrice');
    const typeChange = await api(token).patch(`/pos/products/${bundle.id}`).send({ productType: 'SINGLE' });
    assert.equal(typeChange.status, 422);
  });

  it('checkout tunai: paket + produk satuan dijumlah, snapshot & alokasi, ever_sold, catatan riwayat', async () => {
    const { token, kopi, roti, bundle } = await withBundle();
    const cart = await api(token).post('/pos/cart/validate').send({ items: [{ productId: bundle.id, quantity: 4 }] });
    assert.equal(cart.body.data.valid, false);
    assert.equal(cart.body.data.lines[0].productType, 'BUNDLE');
    assert.equal(cart.body.data.lines[0].available, 3);

    // 2 paket + 1 roti satuan = roti 5 (stok 7), kopi 2.
    const res = await api(token).post('/pos/orders/checkout/cash').send({
      items: [{ productId: bundle.id, quantity: 2 }, { productId: roti.id, quantity: 1 }],
      cashReceived: 100_000,
    });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const order = res.body.data;
    assert.equal(order.grossTotal, 72_000);
    assert.equal(order.items.length, 2, 'komponen bersarang, bukan baris atas');
    const line = order.items.find((i) => i.productType === 'BUNDLE');
    assert.equal(line.total, 60_000);
    assert.equal(line.costPrice, null);
    assert.equal(line.components.reduce((s, c) => s + c.total, 0), 60_000, 'Σ alokasi = total paket');
    assert.deepEqual(
      line.components.map((c) => [c.productId, c.quantity, c.total]).sort(),
      [[kopi.id, 2, 25_714], [roti.id, 4, 34_286]].sort(),
    );

    assert.equal(await stockOf(token, kopi.id), 8);
    assert.equal(await stockOf(token, roti.id), 2);
    assert.equal(await stockOf(token, bundle.id), 1);

    const sold = await query(
      `SELECT id, ever_sold FROM products WHERE id IN (:a, :b, :c)`,
      { a: kopi.id, b: roti.id, c: bundle.id },
    );
    assert.ok(sold.rows.every((r) => r.EVER_SOLD === 1), 'paket & komponen ditandai pernah terjual');

    const history = await api(token).get(`/pos/products/${roti.id}/stock/history`);
    const sale = history.body.data.find((h) => h.type === 'SALE');
    assert.equal(sale.quantity, -5, 'satu baris agregat per produk');
    assert.match(sale.note, /Termasuk via paket: .*×4/);

    // Komponen kurang → 422 menyebut komponen + paket.
    const short = await api(token).post('/pos/orders/checkout/cash').send({ items: [{ productId: bundle.id, quantity: 2 }], cashReceived: 100_000 });
    assert.equal(short.status, 422);
    assert.equal(short.body.error.code, 'INSUFFICIENT_STOCK');
    assert.match(short.body.error.message, /Roti.*dipakai paket/);

    const detail = await api(token).get(`/pos/orders/${order.id}/receipt`);
    assert.equal(detail.status, 200);
    assert.equal(detail.body.data.items.find((i) => i.productType === 'BUNDLE').components.length, 2);

    // Paket yang pernah terjual tidak bisa dihapus.
    assert.equal((await api(token).delete(`/pos/products/${bundle.id}`)).status, 409);
  });

  it('catatan pada paket hanya melekat di baris paket, bukan komponennya', async () => {
    const { token, bundle } = await withBundle();
    const res = await api(token).post('/pos/orders/checkout/cash').send({
      items: [{ productId: bundle.id, quantity: 1, note: 'Pisahkan roti' }], cashReceived: 30_000,
    });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const [line] = res.body.data.items;
    assert.equal(line.note, 'Pisahkan roti');
    assert.equal(line.components.some((c) => 'note' in c), false);

    const rows = await query('SELECT item_type, note FROM order_items WHERE order_id = :id', { id: res.body.data.id });
    assert.deepEqual(rows.rows.filter((r) => r.NOTE).map((r) => r.ITEM_TYPE), ['BUNDLE']);
  });

  it('QRIS cancel & refund mengembalikan stok komponen tanpa baris stok paket', async () => {
    const { token, kopi, roti, bundle } = await withBundle();
    const qris = await api(token).post('/pos/orders/checkout/qris').send({ items: [{ productId: bundle.id, quantity: 3 }] });
    assert.equal(qris.status, 201, JSON.stringify(qris.body));
    assert.equal(await stockOf(token, roti.id), 1);
    assert.equal((await api(token).post(`/pos/orders/${qris.body.data.id}/cancel`)).status, 200);
    assert.equal(await stockOf(token, roti.id), 7);
    assert.equal(await stockOf(token, kopi.id), 10);

    const cash = await api(token).post('/pos/orders/checkout/cash').send({ items: [{ productId: bundle.id, quantity: 1 }], cashReceived: 30_000 });
    assert.equal(cash.status, 201, JSON.stringify(cash.body));
    const refund = await api(token).post(`/pos/orders/${cash.body.data.id}/refund`).send({ reason: 'Salah pesanan' });
    assert.equal(refund.status, 200, JSON.stringify(refund.body));
    assert.equal(await stockOf(token, roti.id), 7);
    assert.equal(await stockOf(token, kopi.id), 10);
    const opsRows = await query('SELECT COUNT(*) AS n FROM outlet_product_stock WHERE product_id = :id', { id: bundle.id });
    assert.equal(Number(opsRows.rows[0].N), 0, 'tidak ada stok fiktif untuk paket');
  });

  it('guard katalog: komponen paket aktif tak bisa dinonaktifkan/dihapus; paket berkomponen nonaktif tak bisa diaktifkan', async () => {
    const { token, kopi, roti, bundle } = await withBundle();
    const deactivate = await api(token).patch(`/pos/products/${kopi.id}/status`).send({ active: false });
    assert.equal(deactivate.status, 409);
    assert.equal(deactivate.body.error.code, 'PRODUCT_USED_IN_BUNDLE');
    const remove = await api(token).delete(`/pos/products/${roti.id}`);
    assert.equal(remove.status, 409);

    assert.equal((await api(token).patch(`/pos/products/${bundle.id}/status`).send({ active: false })).status, 200);
    assert.equal((await api(token).patch(`/pos/products/${kopi.id}/status`).send({ active: false })).status, 200);
    // Komponen paket nonaktif tetap tidak bisa dihapus (FK + BC-55).
    const removeInactiveBundleComponent = await api(token).delete(`/pos/products/${roti.id}`);
    assert.equal(removeInactiveBundleComponent.status, 409);
    assert.equal(removeInactiveBundleComponent.body.error.code, 'PRODUCT_USED_IN_BUNDLE');

    const activate = await api(token).patch(`/pos/products/${bundle.id}/status`).send({ active: true });
    assert.equal(activate.status, 409);
    assert.equal(activate.body.error.code, 'PRODUCT_INACTIVE');

    // Paket belum pernah terjual boleh dihapus; isinya ikut terhapus, sehingga komponen tidak lagi terikat paket
    // (roti tetap tak bisa dihapus karena punya riwayat stok awal, BC-25).
    assert.equal((await api(token).delete(`/pos/products/${bundle.id}`)).status, 204);
    const links = await query('SELECT COUNT(*) AS n FROM bundle_components WHERE bundle_id = :id', { id: bundle.id });
    assert.equal(Number(links.rows[0].N), 0);
    const afterBundleGone = await api(token).delete(`/pos/products/${roti.id}`);
    assert.equal(afterBundleGone.status, 409);
    assert.equal(afterBundleGone.body.error.code, 'CONFLICT');
  });

  it('paket hanya satu outlet: outletIds lebih dari satu outlet ditolak 422; satu outlet tetap bisa', async () => {
    const { token, categoryA, outletA, outletB, kopi, roti } = await withBundle();
    const send = (outletIds) =>
      api(token).post('/pos/products').send({
        categoryId: categoryA, name: `Paket ${uniq()}`, sellPrice: 25_000, unit: 'pkt', productType: 'BUNDLE',
        components: [{ productId: kopi.id, quantity: 1 }, { productId: roti.id, quantity: 1 }], outletIds,
      });
    const multi = await send([outletA, outletB]);
    assert.equal(multi.status, 422, JSON.stringify(multi.body));
    assert.deepEqual(multi.body.error.details.map((d) => d.field), ['outletIds']);
    const count = await query('SELECT COUNT(*) AS n FROM products WHERE outlet_id = :o AND product_type = :t', { o: outletB, t: 'BUNDLE' });
    assert.equal(Number(count.rows[0].N), 0, 'tidak ada paket setengah jadi di outlet lain');

    const single = await send([outletA]);
    assert.equal(single.status, 201, JSON.stringify(single.body));
    assert.equal(single.body.data.productType, 'BUNDLE');
    assert.equal(single.body.data.components.length, 2);
  });

  it('komponen yang terjual lewat paket tidak bisa dihapus walau sudah dikeluarkan dari paket (BC-25)', async () => {
    const { token, categoryA } = await setup();
    // Tanpa batas stok = tanpa riwayat stok, jadi satu-satunya jejak penjualan adalah baris COMPONENT di order_items.
    const [a, b, c] = await Promise.all([1, 2, 3].map(() => createProduct(token, categoryA, { unlimitedStock: true })));
    const bundle = await createProduct(token, categoryA, {
      name: `Paket ${uniq()}`, sellPrice: 15_000, unit: 'pkt', productType: 'BUNDLE',
      components: [{ productId: a.id, quantity: 1 }, { productId: b.id, quantity: 1 }],
    });
    const sale = await api(token).post('/pos/orders/checkout/cash').send({ items: [{ productId: bundle.id, quantity: 1 }], cashReceived: 15_000 });
    assert.equal(sale.status, 201, JSON.stringify(sale.body));

    const edit = await api(token).patch(`/pos/products/${bundle.id}`).send({
      components: [{ productId: b.id, quantity: 1 }, { productId: c.id, quantity: 1 }],
    });
    assert.equal(edit.status, 200, JSON.stringify(edit.body));
    const remove = await api(token).delete(`/pos/products/${a.id}`);
    assert.equal(remove.status, 409, JSON.stringify(remove.body));
    assert.match(remove.body.error.message, /pernah terjual/);
    // Produk yang belum pernah terjual & sudah lepas dari paket tetap bisa dihapus.
    const free = await createProduct(token, categoryA, { unlimitedStock: true });
    assert.equal((await api(token).delete(`/pos/products/${free.id}`)).status, 204);
  });

  it('ubah isi paket tidak mengubah order lama (BC-24)', async () => {
    const { token, categoryA, kopi, bundle } = await withBundle();
    const cash = await api(token).post('/pos/orders/checkout/cash').send({ items: [{ productId: bundle.id, quantity: 1 }], cashReceived: 30_000 });
    assert.equal(cash.status, 201, JSON.stringify(cash.body));
    const teh = await createProduct(token, categoryA, { name: `Teh ${uniq()}`, sellPrice: 8_000, unlimitedStock: true });
    const patch = await api(token).patch(`/pos/products/${bundle.id}`).send({
      sellPrice: 25_000,
      components: [{ productId: kopi.id, quantity: 2 }, { productId: teh.id, quantity: 1 }],
    });
    assert.equal(patch.status, 200, JSON.stringify(patch.body));
    assert.equal(patch.body.data.stockCurrent, 4, 'kopi 9 ÷ 2; teh tanpa stok diabaikan');
    assert.equal(patch.body.data.costPrice, null, 'teh tanpa harga modal');

    const old = await api(token).get(`/pos/orders/${cash.body.data.id}`);
    const line = old.body.data.items[0];
    assert.equal(line.sellPrice, 30_000);
    assert.equal(line.components.length, 2);
    assert.equal(line.components.some((c) => c.productId === teh.id), false);
  });

  it('laporan penjualan: paket, rincian produk, dan produk terlaris tanpa hitungan ganda', async () => {
    const { token, kopi, roti, bundle } = await withBundle();
    const res = await api(token).post('/pos/orders/checkout/cash').send({
      items: [{ productId: bundle.id, quantity: 2 }, { productId: kopi.id, quantity: 1 }],
      cashReceived: 100_000,
    });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const report = await api(token).get('/pos/reports/sales');
    assert.equal(report.status, 200, JSON.stringify(report.body));
    const r = report.body.data;
    assert.equal(r.grossSales, 78_000);
    assert.deepEqual(r.bundleSales.map((b) => [b.productId, b.quantity, b.total]), [[bundle.id, 2, 60_000]]);
    const kopiRow = r.productBreakdown.find((p) => p.productId === kopi.id);
    assert.deepEqual([kopiRow.quantity, kopiRow.singleQuantity, kopiRow.bundleQuantity], [3, 1, 2]);
    assert.equal(kopiRow.cost, 18_000);
    assert.equal(r.productBreakdown.some((p) => p.productId === bundle.id), false);
    assert.equal(r.productBreakdown.reduce((s, p) => s + p.total, 0), r.grossSales, 'Σ produk = penjualan kotor');
    assert.equal(r.topProducts.some((p) => p.productId === bundle.id), false);
    assert.equal(r.topProducts.find((p) => p.productId === roti.id).bundleQuantity, 4);
    assert.equal(r.grossProfit, 78_000 - (3 * 6_000 + 4 * 4_000), 'HPP dari komponen');

    const month = new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 7);
    const exportCsv = async (dataset) => {
      const csv = await api(token).get(`/analytics/revenue/export?month=${month}&format=csv&dataset=${dataset}`);
      assert.equal(csv.status, 200);
      return csv.text;
    };
    assert.match(await exportCsv('paket'), new RegExp(`;${bundle.name};2;60000\\r\\n`));
    assert.match(await exportCsv('produk'), new RegExp(`;${kopi.name};1;2;3;\\d+;18000\\r\\n`));
    assert.match(await exportCsv('order-kasir'), /;Tunai;1;78000;0;78000;0;0\r\n/);
    const pdf = await api(token).get(`/analytics/revenue/export?month=${month}`);
    assert.equal(pdf.status, 200);
  });

  it('salin katalog membawa paket dengan komponen terpetakan; paket laku di tujuan dinonaktifkan saat reset', async () => {
    const { token, outletA, outletB, categoryA, kopi, roti, bundle } = await withBundle();
    // Paket kedua yang nonaktif (komponennya juga nonaktif): hanya paket & produk AKTIF yang disalin.
    const susu = await createProduct(token, categoryA, { name: `Susu ${uniq()}`, initialStock: 5 });
    const skipped = await createProduct(token, categoryA, {
      name: `Paket Susu ${uniq()}`, sellPrice: 20_000, unit: 'pkt', productType: 'BUNDLE',
      components: [{ productId: susu.id, quantity: 1 }, { productId: kopi.id, quantity: 1 }],
    });
    assert.equal((await api(token).patch(`/pos/products/${skipped.id}/status`).send({ active: false })).status, 200);
    assert.equal((await api(token).patch(`/pos/products/${susu.id}/status`).send({ active: false })).status, 200);

    const copy = await api(token).post('/pos/catalog/copy').send({ sourceOutletId: outletA, targetOutletId: outletB });
    assert.equal(copy.status, 200, JSON.stringify(copy.body));
    assert.equal(copy.body.data.bundlesCopied, 1);
    assert.equal(copy.body.data.bundlesSkipped, 0);
    assert.equal(copy.body.data.productsCopied, 2, 'kopi & roti aktif');

    const target = await api(token).get(`/pos/products?outletId=${outletB}&productType=BUNDLE`);
    assert.equal(target.body.data.length, 1);
    const copied = target.body.data[0];
    assert.notEqual(copied.id, bundle.id);
    const targetSingles = (await api(token).get(`/pos/products?outletId=${outletB}&productType=SINGLE`)).body.data;
    assert.deepEqual(copied.components.map((c) => c.productId).sort(), targetSingles.map((p) => p.id).sort());
    assert.ok(![kopi.id, roti.id].some((id) => copied.components.some((c) => c.productId === id)), 'komponen menunjuk salinan');
    assert.equal(copied.stockCurrent, 0, 'outlet tujuan mulai tanpa stok');

    // Paket salinan pernah dijual (stok diisi dulu), lalu salin ulang → paket lama dinonaktifkan, bukan dihapus.
    for (const p of targetSingles) await api(token).post(`/pos/products/${p.id}/stock`).send({ type: 'IN', quantity: 5 });
    const sale = await api(token).post('/pos/orders/checkout/cash').send({ items: [{ productId: copied.id, quantity: 1 }], cashReceived: 30_000, outletId: outletB });
    assert.equal(sale.status, 201, JSON.stringify(sale.body));
    const again = await api(token).post('/pos/catalog/copy').send({ sourceOutletId: outletA, targetOutletId: outletB });
    assert.equal(again.status, 200, JSON.stringify(again.body));
    const old = await api(token).get(`/pos/products/${copied.id}`);
    assert.equal(old.status, 200);
    assert.equal(old.body.data.active, false);
    const activeBundles = (await api(token).get(`/pos/products?outletId=${outletB}&productType=BUNDLE&active=true`)).body.data;
    assert.equal(activeBundles.length, 1);
    assert.notEqual(activeBundles[0].id, copied.id);
  });
});
