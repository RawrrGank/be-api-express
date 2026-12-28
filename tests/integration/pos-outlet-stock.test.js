// Uji integrasi katalog & stok per outlet (PRD-11, revisi BC-51): kategori & produk milik satu outlet,
// stok mengikuti outlet pemilik, dan katalog outlet bisa diisi dengan salin (reset) dari outlet lain.
import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { after, describe, it } from 'node:test';
import { api, cleanupUsers, closeInfra, createUser, initInfra, query, uniq } from '../helpers/integration.js';

const infraReady = await initInfra('pos-outlet-stock.integration');
const createdUserIds = new Set();

const insertOutlet = async (merchantId, merchantCode, seq, { primary = false } = {}) => {
  const outletId = randomUUID();
  const nmid = `ID${randomBytes(8).toString('hex').toUpperCase()}`;
  await query(
    `INSERT INTO outlets (id, merchant_id, code, name, display_name_qris, address, city_code, nmid, status, is_primary)
     VALUES (:id, :m, :code, :name, 'STOK TEST', 'Jl. Uji', 'JKT', :nmid, 'ACTIVE', :primary)`,
    { id: outletId, m: merchantId, code: `${merchantCode}-0${seq}`, name: `Outlet ${seq} ${uniq()}`.slice(0, 40), nmid, primary: primary ? 1 : 0 },
  );
  await query(
    `INSERT INTO qris_static (id, merchant_id, qr_string, nmid, mcc, city, outlet_id)
     VALUES (:id, :merchantId, 'QR_TEST', :nmid, '5812', 'JAKARTA', :outletId)`,
    { id: randomUUID(), merchantId, nmid, outletId },
  );
  return outletId;
};

/** Merchant aktif dengan POS aktif, dua outlet (A = utama, B), satu kategori di outlet A. */
const merchantWithTwoOutlets = async () => {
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
      businessName: `Katalog Outlet ${uniq()}`,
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
  return { owner: { ...owner, token, merchantId }, outletA, outletB, categoryA };
};

const createCategory = async (token, outletId) => {
  const res = await api(token).post('/pos/categories').send({ name: `Kategori ${uniq()}`, ...(outletId && { outletId }) });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.data.id;
};

const createProduct = async (token, categoryId, overrides = {}) => {
  const res = await api(token)
    .post('/pos/products')
    .send({ categoryId, name: `Produk ${uniq()}`, sellPrice: 10_000, unit: 'pcs', ...overrides });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.data;
};

const createCashier = async (ownerToken, outletId) => {
  const res = await api(ownerToken).post('/pos/cashiers').send({ name: `Kasir ${uniq()}`, outletId });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  const login = await api().post('/auth/cashier/login').send({
    username: res.body.data.cashier.username,
    password: res.body.data.initialPassword,
  });
  assert.equal(login.status, 200, JSON.stringify(login.body));
  return { ...res.body.data.cashier, token: login.body.data.tokens.accessToken };
};

const stockAt = async (token, productId) => {
  const res = await api(token).get(`/pos/products/${productId}`);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body.data.stockCurrent;
};

const listProducts = async (token, outletId, { active } = {}) => {
  const res = await api(token).get(`/pos/products?outletId=${outletId}&size=100${active === undefined ? '' : `&active=${active}`}`);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body.data;
};

describe('Katalog & stok per outlet (integrasi)', { skip: !infraReady && 'Oracle/Redis tidak tersedia' }, () => {
  after(async () => {
    await cleanupUsers(createdUserIds).catch((err) => console.error('cleanup katalog outlet gagal:', err.message));
    await closeInfra();
  });

  it('produk milik outlet pembuatnya; outlet lain mulai dengan katalog kosong', async () => {
    const { owner, outletA, outletB, categoryA } = await merchantWithTwoOutlets();
    const product = await createProduct(owner.token, categoryA, { initialStock: 5, minStockThreshold: 3 });

    assert.equal(product.outletId, outletA);
    assert.equal(product.stockCurrent, 5);
    assert.equal(product.stockOutletId, outletA);
    assert.equal(product.stockTotal, 5);
    assert.equal(product.outletStocks.length, 1, 'rincian hanya outlet pemilik');
    assert.equal(product.outletStocks[0].outlet.id, outletA);

    // Outlet B belum punya katalog.
    assert.equal((await listProducts(owner.token, outletB)).length, 0, 'outlet B mulai kosong');
    assert.ok((await listProducts(owner.token, outletA)).some((p) => p.id === product.id));

    // Produk independen di outlet B (butuh kategori milik B).
    const categoryB = await createCategory(owner.token, outletB);
    const productB = await createProduct(owner.token, categoryB, { outletId: outletB, initialStock: 4 });
    assert.equal(productB.outletId, outletB);
    assert.equal((await listProducts(owner.token, outletB)).map((p) => p.id).includes(productB.id), true);
    assert.equal((await listProducts(owner.token, outletA)).some((p) => p.id === productB.id), false, 'produk B tak bocor ke A');
  });

  it('OWNER kelola stok di outlet pemilik produk; stok tak boleh negatif', async () => {
    const { owner, outletA, categoryA } = await merchantWithTwoOutlets();
    const product = await createProduct(owner.token, categoryA, { initialStock: 5 });

    // Stok selalu masuk ke outlet pemilik produk (A); tak ada pilihan outlet (PRD-11).
    const added = await api(owner.token)
      .post(`/pos/products/${product.id}/stock`)
      .send({ type: 'IN', quantity: 10 });
    assert.equal(added.status, 200, JSON.stringify(added.body));
    assert.equal(added.body.data.stockCurrent, 15);
    assert.equal(added.body.data.stockOutletId, outletA);

    const negative = await api(owner.token)
      .post(`/pos/products/${product.id}/stock`)
      .send({ type: 'ADJUSTMENT', quantity: -20, note: 'rusak' });
    assert.equal(negative.status, 409);
    assert.equal(negative.body.error.code, 'INSUFFICIENT_STOCK');

    const history = await api(owner.token).get(`/pos/products/${product.id}/stock/history`);
    assert.equal(history.status, 200, JSON.stringify(history.body));
    assert.ok(history.body.data.every((item) => item.outlet.id === outletA));
  });

  it('stok menipis hanya tampil di outlet pemilik produk, bukan outlet lain (PRD-11)', async () => {
    const { owner, outletA, outletB, categoryA } = await merchantWithTwoOutlets();
    const low = await createProduct(owner.token, categoryA, { initialStock: 1, minStockThreshold: 3 });
    const healthy = await createProduct(owner.token, categoryA, { initialStock: 50, minStockThreshold: 3 });

    const all = await api(owner.token).get('/pos/stock/low');
    assert.equal(all.status, 200, JSON.stringify(all.body));
    const lowRows = all.body.data.filter((r) => r.productId === low.id);
    assert.equal(lowRows.length, 1, 'produk menipis hanya satu baris, di outlet pemiliknya');
    assert.equal(lowRows[0].outlet.id, outletA);
    // Produk berstok cukup milik A tak boleh muncul sebagai menipis (mis. 0 di outlet B).
    assert.equal(all.body.data.some((r) => r.productId === healthy.id), false);

    // Filter outlet B: produk milik A tidak muncul.
    const bLow = await api(owner.token).get(`/pos/stock/low?outletId=${outletB}`);
    assert.equal(bLow.body.data.some((r) => r.productId === low.id || r.productId === healthy.id), false);
  });

  it('stok menipis memuat semua produk aktif yang habis, tanpa produk nonaktif (S8)', async () => {
    const { owner, categoryA } = await merchantWithTwoOutlets();
    const emptyNoLimit = await createProduct(owner.token, categoryA);
    const emptyWithLimit = await createProduct(owner.token, categoryA, { minStockThreshold: 3 });
    await createProduct(owner.token, categoryA, { initialStock: 1 }); // ada stok, tanpa batas
    await createProduct(owner.token, categoryA, { unlimitedStock: true });
    const inactive = await createProduct(owner.token, categoryA, { minStockThreshold: 3 });
    assert.equal((await api(owner.token).patch(`/pos/products/${inactive.id}/status`).send({ active: false })).status, 200);

    const res = await api(owner.token).get('/pos/stock/low');
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual(
      new Map(res.body.data.map((r) => [r.productId, r.minStockThreshold])),
      new Map([[emptyNoLimit.id, null], [emptyWithLimit.id, 3]]),
    );
  });

  it('CASHIER: hanya IN di outletnya; koreksi ditolak; produk outlet lain → 404', async () => {
    const { owner, outletB, categoryA } = await merchantWithTwoOutlets();
    const productA = await createProduct(owner.token, categoryA, { initialStock: 5 });
    const categoryB = await createCategory(owner.token, outletB);
    const productB = await createProduct(owner.token, categoryB, { outletId: outletB, initialStock: 2 });
    const cashierB = await createCashier(owner.token, outletB);

    // Isolasi katalog: kasir B tak bisa melihat produk outlet A.
    assert.equal((await api(cashierB.token).get(`/pos/products/${productA.id}`)).status, 404);
    assert.equal((await listProducts(cashierB.token, outletB)).some((p) => p.id === productA.id), false);
    assert.equal((await api(cashierB.token).get(`/pos/products/${productB.id}`)).status, 200);

    const stockIn = await api(cashierB.token)
      .post(`/pos/products/${productB.id}/stock`)
      .send({ type: 'IN', quantity: 7, note: 'Terima barang' });
    assert.equal(stockIn.status, 200, JSON.stringify(stockIn.body));
    assert.equal(stockIn.body.data.stockCurrent, 9);

    const correction = await api(cashierB.token)
      .post(`/pos/products/${productB.id}/stock`)
      .send({ type: 'ADJUSTMENT', quantity: -1, note: 'hilang' });
    assert.equal(correction.status, 403);

    // Kasir B tak bisa menambah stok produk outlet A (produk tak terlihat → 404).
    assert.equal((await api(cashierB.token).post(`/pos/products/${productA.id}/stock`).send({ type: 'IN', quantity: 1 })).status, 404);
  });

  it('checkout tunai, reservasi/cancel QRIS, dan refund memakai stok outlet produk', async () => {
    const { owner, outletB } = await merchantWithTwoOutlets();
    const categoryB = await createCategory(owner.token, outletB);
    const product = await createProduct(owner.token, categoryB, { outletId: outletB, initialStock: 5 });
    const cashierB = await createCashier(owner.token, outletB);

    const cart = await api(cashierB.token).post('/pos/cart/validate').send({ items: [{ productId: product.id, quantity: 6 }] });
    assert.equal(cart.body.data.valid, false);
    assert.equal(cart.body.data.lines[0].available, 5);
    const overSell = await api(cashierB.token)
      .post('/pos/orders/checkout/cash')
      .send({ items: [{ productId: product.id, quantity: 6 }], cashReceived: 100_000 });
    assert.equal(overSell.status, 422);
    assert.equal(overSell.body.error.code, 'INSUFFICIENT_STOCK');

    const cash = await api(cashierB.token)
      .post('/pos/orders/checkout/cash')
      .send({ items: [{ productId: product.id, quantity: 2 }], cashReceived: 20_000 });
    assert.equal(cash.status, 201, JSON.stringify(cash.body));
    assert.equal(await stockAt(owner.token, product.id), 3);

    const qris = await api(cashierB.token).post('/pos/orders/checkout/qris').send({ items: [{ productId: product.id, quantity: 1 }] });
    assert.equal(qris.status, 201, JSON.stringify(qris.body));
    assert.equal(await stockAt(owner.token, product.id), 2);
    assert.equal((await api(cashierB.token).post(`/pos/orders/${qris.body.data.id}/cancel`)).status, 200);
    assert.equal(await stockAt(owner.token, product.id), 3);

    const refund = await api(owner.token).post(`/pos/orders/${cash.body.data.id}/refund`).send({ reason: 'Salah input' });
    assert.equal(refund.status, 200, JSON.stringify(refund.body));
    assert.equal(await stockAt(owner.token, product.id), 5);

    const history = await api(owner.token).get(`/pos/products/${product.id}/stock/history?size=50`);
    assert.deepEqual(history.body.data.map((item) => item.type).sort(), ['IN', 'REFUND', 'RELEASE', 'SALE', 'SALE'].sort());
  });

  it('checkout bersamaan pada unit stok terakhir: tepat satu berhasil', async () => {
    const { owner, outletB } = await merchantWithTwoOutlets();
    const categoryB = await createCategory(owner.token, outletB);
    const product = await createProduct(owner.token, categoryB, { outletId: outletB, initialStock: 1 });
    const [kasir1, kasir2] = await Promise.all([createCashier(owner.token, outletB), createCashier(owner.token, outletB)]);

    const results = await Promise.all(
      [kasir1, kasir2].map((cashier) =>
        api(cashier.token)
          .post('/pos/orders/checkout/cash')
          .send({ items: [{ productId: product.id, quantity: 1 }], cashReceived: 10_000 }),
      ),
    );
    assert.deepEqual(results.map((res) => res.status).sort(), [201, 422]);
    assert.equal(await stockAt(owner.token, product.id), 0);
  });

  it('produk menjadi tanpa stok menolkan stok di outletnya (satu baris koreksi)', async () => {
    const { owner, outletB } = await merchantWithTwoOutlets();
    const categoryB = await createCategory(owner.token, outletB);
    const product = await createProduct(owner.token, categoryB, { outletId: outletB, initialStock: 6 });

    const unlimited = await api(owner.token).patch(`/pos/products/${product.id}`).send({ unlimitedStock: true });
    assert.equal(unlimited.status, 200, JSON.stringify(unlimited.body));
    assert.equal(unlimited.body.data.stockTotal, 0);
    assert.ok(unlimited.body.data.outletStocks.every((item) => item.stockCurrent === 0));
    const history = await api(owner.token).get(`/pos/products/${product.id}/stock/history`);
    assert.equal(history.body.data.filter((item) => item.type === 'ADJUSTMENT').length, 1);
  });

  it('tambah produk ke beberapa outlet sekaligus (outletIds): satu baris per outlet, stok awal sama, independen', async () => {
    const { owner, outletA, outletB, categoryA } = await merchantWithTwoOutlets();
    const res = await api(owner.token)
      .post('/pos/products')
      .send({ categoryId: categoryA, name: `Multi ${uniq()}`, sellPrice: 15_000, unit: 'pcs', initialStock: 5, outletIds: [outletA, outletB] });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.data.outletId, outletA, 'respons = produk pertama (outlet A)');

    const inA = await listProducts(owner.token, outletA, { active: true });
    const inB = await listProducts(owner.token, outletB, { active: true });
    const a = inA.find((p) => p.name === res.body.data.name);
    const b = inB.find((p) => p.name === res.body.data.name);
    assert.ok(a && b, 'produk ada di kedua outlet');
    assert.notEqual(a.id, b.id, 'baris berbeda per outlet');
    assert.equal(await stockAt(owner.token, a.id), 5);
    assert.equal(await stockAt(owner.token, b.id), 5, 'stok awal sama ke semua outlet');

    // Kategori ikut dibuat di outlet B (dari nama kategori outlet A).
    const catsB = await api(owner.token).get(`/pos/categories?outletId=${outletB}`);
    assert.equal(catsB.body.data.length, 1, 'kategori dibuat di outlet B');

    // Independen: ubah harga di A tidak mengubah B.
    await api(owner.token).patch(`/pos/products/${a.id}`).send({ sellPrice: 99_000 });
    assert.equal((await api(owner.token).get(`/pos/products/${b.id}`)).body.data.sellPrice, 15_000);
  });

  it('salin katalog (reset) dari outlet lain: independen, menjaga riwayat; OWNER only', async () => {
    const { owner, outletA, outletB, categoryA } = await merchantWithTwoOutlets();
    const source = await createProduct(owner.token, categoryA, { initialStock: 5, sellPrice: 12_000 });

    // Salin A → B: B mendapat salinan baru yang berdiri sendiri.
    const copy1 = await api(owner.token).post('/pos/catalog/copy').send({ sourceOutletId: outletA, targetOutletId: outletB });
    assert.equal(copy1.status, 200, JSON.stringify(copy1.body));
    assert.equal(copy1.body.data.productsCopied, 1);
    const bProducts = await listProducts(owner.token, outletB);
    assert.equal(bProducts.length, 1);
    const bProduct = bProducts[0];
    assert.notEqual(bProduct.id, source.id, 'salinan punya id sendiri');
    assert.equal(bProduct.sellPrice, 12_000);

    // Edit harga di B tidak memengaruhi A (tanpa sinkronisasi).
    assert.equal((await api(owner.token).patch(`/pos/products/${bProduct.id}`).send({ sellPrice: 20_000 })).status, 200);
    assert.equal((await api(owner.token).get(`/pos/products/${source.id}`)).body.data.sellPrice, 12_000);

    // Jual salinan B agar punya riwayat, lalu salin ulang (reset) → salinan terjual dinonaktifkan, bukan dihapus.
    await api(owner.token).post(`/pos/products/${bProduct.id}/stock`).send({ type: 'IN', quantity: 3 });
    const sale = await api(owner.token)
      .post('/pos/orders/checkout/cash')
      .send({ items: [{ productId: bProduct.id, quantity: 1 }], cashReceived: 50_000, outletId: outletB });
    assert.equal(sale.status, 201, JSON.stringify(sale.body));

    const copy2 = await api(owner.token).post('/pos/catalog/copy').send({ sourceOutletId: outletA, targetOutletId: outletB });
    assert.equal(copy2.status, 200, JSON.stringify(copy2.body));
    const activeB = await listProducts(owner.token, outletB, { active: true });
    assert.equal(activeB.length, 1, 'hanya salinan baru yang aktif');
    assert.notEqual(activeB[0].id, bProduct.id, 'salinan baru, bukan yang lama');
    const oldCopy = await api(owner.token).get(`/pos/products/${bProduct.id}`);
    assert.equal(oldCopy.status, 200);
    assert.equal(oldCopy.body.data.active, false, 'salinan terjual dinonaktifkan, riwayat tetap ada');
    assert.equal((await api(owner.token).get(`/pos/orders/${sale.body.data.id}`)).status, 200, 'order lama tetap bisa dibuka');
  });

  it('salin katalog: produk tanpa batas stok yang pernah terjual dinonaktifkan, yang belum terjual dihapus', async () => {
    const { owner, outletA, outletB, categoryA } = await merchantWithTwoOutlets();
    await createProduct(owner.token, categoryA);
    const categoryB = await createCategory(owner.token, outletB);
    const sold = await createProduct(owner.token, categoryB, { outletId: outletB, unlimitedStock: true });
    const unsold = await createProduct(owner.token, categoryB, { outletId: outletB, unlimitedStock: true });
    const sale = await api(owner.token)
      .post('/pos/orders/checkout/cash')
      .send({ items: [{ productId: sold.id, quantity: 1 }], cashReceived: 50_000, outletId: outletB });
    assert.equal(sale.status, 201, JSON.stringify(sale.body));

    const copy = await api(owner.token).post('/pos/catalog/copy').send({ sourceOutletId: outletA, targetOutletId: outletB });
    assert.equal(copy.status, 200, JSON.stringify(copy.body));
    const kept = await api(owner.token).get(`/pos/products/${sold.id}`);
    assert.equal(kept.status, 200, 'produk terjual tidak dihapus');
    assert.equal(kept.body.data.active, false);
    assert.equal((await api(owner.token).get(`/pos/products/${unsold.id}`)).status, 404);
  });

  it('salin katalog: sumber tanpa produk aktif ditolak 422 dan katalog tujuan tidak berubah', async () => {
    const { owner, outletA, outletB, categoryA } = await merchantWithTwoOutlets();
    const categoryB = await createCategory(owner.token, outletB);
    const kept = await createProduct(owner.token, categoryB, { outletId: outletB, initialStock: 4 });
    const copy = () => api(owner.token).post('/pos/catalog/copy').send({ sourceOutletId: outletA, targetOutletId: outletB });
    const assertRejected = async () => {
      const res = await copy();
      assert.equal(res.status, 422, JSON.stringify(res.body));
      assert.equal(res.body.error.details[0].field, 'sourceOutletId');
      const active = await listProducts(owner.token, outletB, { active: true });
      assert.deepEqual(active.map((p) => p.id), [kept.id], 'produk tujuan tetap aktif');
      assert.equal(await stockAt(owner.token, kept.id), 4);
    };

    await assertRejected(); // belum pernah ada produk
    const inactive = await createProduct(owner.token, categoryA);
    assert.equal((await api(owner.token).patch(`/pos/products/${inactive.id}/status`).send({ active: false })).status, 200);
    await assertRejected(); // ada produk, tetapi semuanya nonaktif
  });

  it('salin katalog: tolak sumber = tujuan, outlet merchant lain, dan non-OWNER', async () => {
    const { owner, outletA, outletB } = await merchantWithTwoOutlets();
    const other = await merchantWithTwoOutlets();

    assert.equal((await api(owner.token).post('/pos/catalog/copy').send({ sourceOutletId: outletA, targetOutletId: outletA })).status, 422);
    assert.equal((await api(owner.token).post('/pos/catalog/copy').send({ sourceOutletId: other.outletA, targetOutletId: outletB })).status, 404);

    const cashierB = await createCashier(owner.token, outletB);
    assert.equal((await api(cashierB.token).post('/pos/catalog/copy').send({ sourceOutletId: outletA, targetOutletId: outletB })).status, 403);
  });
});
