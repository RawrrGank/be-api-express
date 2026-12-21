// Uji integrasi stok per outlet (revisi BC-51): katalog bersama, jumlah stok per outlet (Oracle + Redis nyata).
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

/** Merchant aktif dengan POS aktif, dua outlet (A = utama, B), satu kategori. */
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
      businessName: `Stok Outlet ${uniq()}`,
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
  const category = await api(token).post('/pos/categories').send({ name: `Kategori ${uniq()}` });
  assert.equal(category.status, 201, JSON.stringify(category.body));
  return { owner: { ...owner, token, merchantId }, outletA, outletB, categoryId: category.body.data.id };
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

const stockAt = async (token, productId, outletId) => {
  const res = await api(token).get(`/pos/products/${productId}${outletId ? `?outletId=${outletId}` : ''}`);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body.data.stockCurrent;
};

describe('Stok per outlet (integrasi)', { skip: !infraReady && 'Oracle/Redis tidak tersedia' }, () => {
  after(async () => {
    await cleanupUsers(createdUserIds).catch((err) => console.error('cleanup stok outlet gagal:', err.message));
    await closeInfra();
  });

  it('stok awal masuk outlet utama; OWNER melihat stok per outlet, total, dan bisa menambah stok outlet lain', async () => {
    const { owner, outletA, outletB, categoryId } = await merchantWithTwoOutlets();
    const product = await createProduct(owner.token, categoryId, { initialStock: 5, minStockThreshold: 3 });

    assert.equal(product.stockCurrent, 5);
    assert.equal(product.stockOutletId, outletA);
    assert.equal(product.stockTotal, 5);
    const byOutlet = Object.fromEntries(product.outletStocks.map((item) => [item.outlet.id, item.stockCurrent]));
    assert.deepEqual(byOutlet, { [outletA]: 5, [outletB]: 0 });
    assert.equal(product.outletStocks[0].outlet.id, outletA, 'outlet utama tampil pertama');
    assert.equal(product.outletStocks.find((item) => item.outlet.id === outletB).low, true);

    // Produk dengan stok awal di outlet B.
    const productB = await createProduct(owner.token, categoryId, { initialStock: 4, outletId: outletB });
    assert.equal(await stockAt(owner.token, productB.id, outletA), 0);
    assert.equal(await stockAt(owner.token, productB.id, outletB), 4);

    const adjusted = await api(owner.token)
      .post(`/pos/products/${product.id}/stock`)
      .send({ type: 'IN', quantity: 10, outletId: outletB });
    assert.equal(adjusted.status, 200, JSON.stringify(adjusted.body));
    assert.equal(adjusted.body.data.stockCurrent, 10);
    assert.equal(adjusted.body.data.stockOutletId, outletB);
    assert.equal(adjusted.body.data.stockTotal, 15);
    assert.equal(await stockAt(owner.token, product.id, outletA), 5);

    const list = await api(owner.token).get(`/pos/products?outletId=${outletB}`);
    assert.equal(list.status, 200, JSON.stringify(list.body));
    const listed = list.body.data.find((item) => item.id === product.id);
    assert.equal(listed.stockCurrent, 10);
    assert.equal(listed.stockTotal, 15);
    assert.equal(listed.outletStocks, undefined, 'rincian per outlet hanya di detail');

    // Koreksi tidak boleh membuat stok outlet negatif walau total cukup.
    const negative = await api(owner.token)
      .post(`/pos/products/${product.id}/stock`)
      .send({ type: 'ADJUSTMENT', quantity: -6, note: 'rusak', outletId: outletA });
    assert.equal(negative.status, 409);
    assert.equal(negative.body.error.code, 'INSUFFICIENT_STOCK');

    const allHistory = await api(owner.token).get(`/pos/products/${product.id}/stock/history`);
    assert.equal(allHistory.status, 200, JSON.stringify(allHistory.body));
    assert.equal(allHistory.body.data.length, 2);
    assert.deepEqual(allHistory.body.data.map((item) => item.outlet.id).sort(), [outletA, outletB].sort());
    const historyB = await api(owner.token).get(`/pos/products/${product.id}/stock/history?outletId=${outletB}`);
    assert.equal(historyB.body.data.length, 1);
    assert.deepEqual(
      { type: historyB.body.data[0].type, before: historyB.body.data[0].stockBefore, after: historyB.body.data[0].stockAfter },
      { type: 'IN', before: 0, after: 10 },
    );
  });

  it('CASHIER hanya melihat dan menambah (IN) stok outletnya; koreksi ditolak; outletId dari request diabaikan', async () => {
    const { owner, outletA, outletB, categoryId } = await merchantWithTwoOutlets();
    const product = await createProduct(owner.token, categoryId, { initialStock: 5, minStockThreshold: 2 });
    const cashierB = await createCashier(owner.token, outletB);

    const detail = await api(cashierB.token).get(`/pos/products/${product.id}?outletId=${outletA}`);
    assert.equal(detail.status, 200, JSON.stringify(detail.body));
    assert.equal(detail.body.data.stockCurrent, 0);
    assert.equal(detail.body.data.stockOutletId, outletB);
    assert.equal(detail.body.data.stockTotal, undefined);
    assert.equal(detail.body.data.outletStocks, undefined);

    const stockIn = await api(cashierB.token)
      .post(`/pos/products/${product.id}/stock`)
      .send({ type: 'IN', quantity: 7, note: 'Terima barang supplier', outletId: outletA });
    assert.equal(stockIn.status, 200, JSON.stringify(stockIn.body));
    assert.equal(stockIn.body.data.stockCurrent, 7);
    assert.equal(stockIn.body.data.stockOutletId, outletB);
    assert.equal(await stockAt(owner.token, product.id, outletA), 5, 'stok outlet A tidak tersentuh');

    const correction = await api(cashierB.token)
      .post(`/pos/products/${product.id}/stock`)
      .send({ type: 'ADJUSTMENT', quantity: -1, note: 'hilang' });
    assert.equal(correction.status, 403);

    const history = await api(cashierB.token).get(`/pos/products/${product.id}/stock/history?outletId=${outletA}`);
    assert.equal(history.status, 200, JSON.stringify(history.body));
    assert.ok(history.body.data.length >= 1);
    assert.ok(history.body.data.every((item) => item.outlet.id === outletB), 'kasir hanya melihat riwayat outletnya');

    // Stok menipis: kasir hanya outletnya; OWNER bisa filter per outlet.
    await api(owner.token)
      .post(`/pos/products/${product.id}/stock`)
      .send({ type: 'ADJUSTMENT', quantity: -3, note: 'rusak', outletId: outletA });
    const lowCashier = await api(cashierB.token).get('/pos/stock/low');
    assert.equal(lowCashier.status, 200, JSON.stringify(lowCashier.body));
    assert.equal(lowCashier.body.data.some((item) => item.productId === product.id), false);
    const lowA = await api(owner.token).get(`/pos/stock/low?outletId=${outletA}`);
    assert.deepEqual(
      lowA.body.data.filter((item) => item.productId === product.id).map((item) => [item.outlet.id, item.stockCurrent]),
      [[outletA, 2]],
    );
    const lowAll = await api(owner.token).get('/pos/stock/low');
    assert.ok(lowAll.body.data.every((item) => item.outlet?.id));
  });

  it('checkout, release QRIS, dan refund memakai stok outlet tempat order dibuat', async () => {
    const { owner, outletA, outletB, categoryId } = await merchantWithTwoOutlets();
    const product = await createProduct(owner.token, categoryId, { initialStock: 5 });
    const cashierB = await createCashier(owner.token, outletB);
    await api(owner.token).post(`/pos/products/${product.id}/stock`).send({ type: 'IN', quantity: 3, outletId: outletB });

    // Keranjang di outlet B tidak boleh memakai stok outlet A.
    const cart = await api(cashierB.token).post('/pos/cart/validate').send({ items: [{ productId: product.id, quantity: 4 }] });
    assert.equal(cart.status, 200, JSON.stringify(cart.body));
    assert.equal(cart.body.data.valid, false);
    assert.equal(cart.body.data.lines[0].available, 3);
    const overSell = await api(cashierB.token)
      .post('/pos/orders/checkout/cash')
      .send({ items: [{ productId: product.id, quantity: 4 }], cashReceived: 100_000 });
    assert.equal(overSell.status, 422);
    assert.equal(overSell.body.error.code, 'INSUFFICIENT_STOCK');

    const cash = await api(cashierB.token)
      .post('/pos/orders/checkout/cash')
      .send({ items: [{ productId: product.id, quantity: 2 }], cashReceived: 20_000 });
    assert.equal(cash.status, 201, JSON.stringify(cash.body));
    assert.equal(await stockAt(owner.token, product.id, outletB), 1);
    assert.equal(await stockAt(owner.token, product.id, outletA), 5);

    // QRIS di B: reservasi memotong stok B, cancel mengembalikannya ke B.
    const qris = await api(cashierB.token).post('/pos/orders/checkout/qris').send({ items: [{ productId: product.id, quantity: 1 }] });
    assert.equal(qris.status, 201, JSON.stringify(qris.body));
    assert.equal(await stockAt(owner.token, product.id, outletB), 0);
    assert.equal((await api(cashierB.token).post(`/pos/orders/${qris.body.data.id}/cancel`)).status, 200);
    assert.equal(await stockAt(owner.token, product.id, outletB), 1);

    // OWNER checkout di outlet A, lalu refund order kasir B → stok kembali ke B, bukan ke outlet utama.
    const ownerSale = await api(owner.token)
      .post('/pos/orders/checkout/cash')
      .send({ items: [{ productId: product.id, quantity: 1 }], cashReceived: 10_000, outletId: outletA });
    assert.equal(ownerSale.status, 201, JSON.stringify(ownerSale.body));
    assert.equal(await stockAt(owner.token, product.id, outletA), 4);
    const refund = await api(owner.token).post(`/pos/orders/${cash.body.data.id}/refund`).send({ reason: 'Salah input' });
    assert.equal(refund.status, 200, JSON.stringify(refund.body));
    assert.equal(await stockAt(owner.token, product.id, outletB), 3);
    assert.equal(await stockAt(owner.token, product.id, outletA), 4);

    const historyB = await api(owner.token).get(`/pos/products/${product.id}/stock/history?outletId=${outletB}&size=50`);
    assert.deepEqual(historyB.body.data.map((item) => item.type).sort(), ['IN', 'REFUND', 'RELEASE', 'SALE', 'SALE'].sort());
  });

  it('checkout bersamaan pada stok outlet terakhir: tepat satu yang berhasil', async () => {
    const { owner, outletB, categoryId } = await merchantWithTwoOutlets();
    const product = await createProduct(owner.token, categoryId, { initialStock: 9 });
    await api(owner.token).post(`/pos/products/${product.id}/stock`).send({ type: 'IN', quantity: 1, outletId: outletB });
    const [kasir1, kasir2] = await Promise.all([createCashier(owner.token, outletB), createCashier(owner.token, outletB)]);

    const results = await Promise.all(
      [kasir1, kasir2].map((cashier) =>
        api(cashier.token)
          .post('/pos/orders/checkout/cash')
          .send({ items: [{ productId: product.id, quantity: 1 }], cashReceived: 10_000 }),
      ),
    );
    assert.deepEqual(results.map((res) => res.status).sort(), [201, 422]);
    assert.equal(await stockAt(owner.token, product.id, outletB), 0);
  });

  it('produk menjadi tanpa stok menolkan stok di semua outlet; outlet merchant lain → 404', async () => {
    const { owner, outletB, categoryId } = await merchantWithTwoOutlets();
    const other = await merchantWithTwoOutlets();
    const product = await createProduct(owner.token, categoryId, { initialStock: 2 });
    await api(owner.token).post(`/pos/products/${product.id}/stock`).send({ type: 'IN', quantity: 4, outletId: outletB });

    const foreign = await api(owner.token).get(`/pos/products/${product.id}?outletId=${other.outletA}`);
    assert.equal(foreign.status, 404);
    const foreignAdjust = await api(owner.token)
      .post(`/pos/products/${product.id}/stock`)
      .send({ type: 'IN', quantity: 1, outletId: other.outletA });
    assert.equal(foreignAdjust.status, 404);

    const unlimited = await api(owner.token).patch(`/pos/products/${product.id}`).send({ unlimitedStock: true });
    assert.equal(unlimited.status, 200, JSON.stringify(unlimited.body));
    assert.equal(unlimited.body.data.stockTotal, 0);
    assert.ok(unlimited.body.data.outletStocks.every((item) => item.stockCurrent === 0));
    const history = await api(owner.token).get(`/pos/products/${product.id}/stock/history`);
    const zeroed = history.body.data.filter((item) => item.type === 'ADJUSTMENT');
    assert.equal(zeroed.length, 2, 'satu baris koreksi per outlet');
  });
});
