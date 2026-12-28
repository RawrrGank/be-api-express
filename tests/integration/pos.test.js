// Uji integrasi M4 — POS feature, catalog, stock, dan cashier (Oracle + Redis nyata).
import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { after, describe, it } from 'node:test';
import request from 'supertest';
import {
  api,
  app,
  cleanupUsers,
  closeInfra,
  createUser,
  env,
  initInfra,
  PNG,
  query,
  runId,
  uniq,
} from '../helpers/integration.js';

const infraReady = await initInfra('pos.integration');
const createdUserIds = new Set();
const MERCHANT_CODE_ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';

const ownerWithMerchant = async ({ loginBeforeMerchant = false } = {}) => {
  const owner = await createUser(createdUserIds);
  const merchantId = randomUUID();
  const mid = `1${String(randomInt(1e13, 1e14))}`;
  const nmid = `ID${randomBytes(8).toString('hex').toUpperCase()}`;

  // merchant_code hanya 4 karakter & UNIQUE, sementara file uji lain mengisi tabel yang sama secara paralel.
  // Pakai alfabet penuh [a-z0-9] (36^4) dan ulangi bila kode kebetulan sudah dipakai (ORA-00001).
  let merchantCode;
  for (let attempt = 1; ; attempt++) {
    merchantCode = Array.from({ length: 4 }, () => MERCHANT_CODE_ALPHABET[randomInt(MERCHANT_CODE_ALPHABET.length)]).join('');
    try {
      await query(
        `INSERT INTO merchants
           (id, owner_user_id, status, business_name, merchant_code, mid, nmid, mcc, business_type_code, city_code, activated_at)
         VALUES (:id, :ownerId, 'ACTIVE', :businessName, :merchantCode, :mid, :nmid, '5812', 'FNB', 'JKT',
           SYS_EXTRACT_UTC(SYSTIMESTAMP))`,
        {
          id: merchantId,
          ownerId: owner.id,
          businessName: `POS Test ${uniq()}`,
          merchantCode,
          mid,
          nmid,
        },
      );
      break;
    } catch (err) {
      const codeTaken = err.code === 'ORA-00001' && /UX_MERCHANTS_CODE/i.test(err.message);
      if (!codeTaken || attempt >= 5) throw err;
    }
  }
  await query('UPDATE users SET merchant_id = :merchantId WHERE id = :ownerId', { merchantId, ownerId: owner.id });
  // M9: outlet utama + QRIS statis tertaut (setara hasil QR-01 Tahap 2).
  const outletId = randomUUID();
  await query(
    `INSERT INTO outlets (id, merchant_id, code, name, display_name_qris, address, city_code, nmid, status, is_primary)
     VALUES (:id, :m, :code, 'POS Test', 'POS TEST', 'Jl. Uji', 'JKT', :nmid, 'ACTIVE', 1)`,
    { id: outletId, m: merchantId, code: `${merchantCode}-01`, nmid },
  );
  await query(
    `INSERT INTO qris_static (id, merchant_id, qr_string, nmid, mcc, city, outlet_id)
     VALUES (:id, :merchantId, 'QR_TEST', :nmid, '5812', 'JAKARTA', :outletId)`,
    { id: randomUUID(), merchantId, nmid, outletId },
  );
  if (loginBeforeMerchant) return { ...owner, merchantId };
  const login = await api().post('/auth/login').send({ identifier: owner.email, password: 'rahasia123' });
  assert.equal(login.status, 200, JSON.stringify(login.body));
  return { ...owner, token: login.body.data.tokens.accessToken, merchantId };
};

const activate = async (owner) => {
  const result = await api(owner.token).post('/pos/activate');
  assert.equal(result.status, 200, JSON.stringify(result.body));
};

const createCategory = async (owner, name = `Kategori ${uniq()}`) => {
  const result = await api(owner.token).post('/pos/categories').send({ name });
  assert.equal(result.status, 201, JSON.stringify(result.body));
  return result.body.data;
};

const createProduct = async (owner, categoryId, overrides = {}) => {
  const result = await api(owner.token)
    .post('/pos/products')
    .send({
      categoryId,
      name: `Produk ${uniq()}`,
      sellPrice: 12_000,
      unit: 'pcs',
      ...overrides,
    });
  assert.equal(result.status, 201, JSON.stringify(result.body));
  return result.body.data;
};

describe('M4 POS (integrasi)', { skip: !infraReady && 'Oracle/Redis tidak tersedia' }, () => {
  after(async () => {
    await cleanupUsers(createdUserIds).catch((err) => console.error('cleanup POS gagal:', err.message));
    await closeInfra();
  });

  it('membatasi akses OWNER dan menyediakan status/aktivasi POS', async () => {
    const owner = await ownerWithMerchant();
    const ownerWithOldToken = await ownerWithMerchant({ loginBeforeMerchant: true });
    const verifier = await createUser(createdUserIds, { role: 'VERIFIER' });

    assert.equal((await api().get('/pos/status')).status, 401);
    assert.equal((await api(verifier.token).get('/pos/status')).status, 403);
    assert.deepEqual((await api(owner.token).get('/pos/status')).body.data, { posActive: false });
    await activate(owner);
    assert.deepEqual((await api(owner.token).get('/pos/status')).body.data, { posActive: true });
    assert.equal((await api(ownerWithOldToken.token).post('/pos/activate')).status, 200);
  });

  it('mengelola kategori dan produk, mengisolasi merchant, menjaga stok, serta menyajikan low-stock/history', async () => {
    const owner = await ownerWithMerchant();
    const otherOwner = await ownerWithMerchant();
    await activate(owner);
    await activate(otherOwner);

    const category = await createCategory(owner);
    const duplicateCategory = await api(owner.token).post('/pos/categories').send({ name: category.name });
    assert.equal(duplicateCategory.status, 409);
    assert.equal(duplicateCategory.body.error.code, 'CATEGORY_NAME_ALREADY_USED');

    const product = await createProduct(owner, category.id, {
      name: `Produk Stok ${uniq()}`,
      sku: `SKU-${uniq()}`,
      initialStock: 5,
      minStockThreshold: 5,
    });
    assert.equal(product.stockCurrent, 5);
    assert.equal(product.images.length, 0);
    assert.equal((await api(owner.token).get('/pos/products/not-a-uuid')).status, 422);
    const unlimitedProduct = await createProduct(owner, category.id, {
      unlimitedStock: true,
      initialStock: 9,
      minStockThreshold: 2,
    });
    assert.equal(unlimitedProduct.stockCurrent, 0);
    assert.equal(unlimitedProduct.minStockThreshold, null);

    await createProduct(owner, category.id);
    const pageTwo = await api(owner.token).get('/pos/products?page=2&size=1');
    assert.equal(pageTwo.status, 200, JSON.stringify(pageTwo.body));
    assert.equal(pageTwo.body.data.length, 1);
    assert.deepEqual(pageTwo.body.meta, { page: 2, perPage: 1, total: 3, totalPages: 3 });

    const otherMerchantProduct = await api(otherOwner.token).get(`/pos/products/${product.id}`);
    assert.equal(otherMerchantProduct.status, 404);

    const duplicateSku = await api(owner.token)
      .post('/pos/products')
      .send({
        categoryId: category.id,
        name: `Produk Duplikat ${uniq()}`,
        sku: product.sku,
        sellPrice: 1,
        unit: 'pcs',
      });
    assert.equal(duplicateSku.status, 409);
    assert.equal(duplicateSku.body.error.code, 'SKU_ALREADY_USED');

    const negative = await api(owner.token)
      .post(`/pos/products/${product.id}/stock`)
      .send({ type: 'ADJUSTMENT', quantity: -6, note: 'Stok rusak' });
    assert.equal(negative.status, 409);
    assert.equal(negative.body.error.code, 'INSUFFICIENT_STOCK');

    const adjusted = await api(owner.token)
      .post(`/pos/products/${product.id}/stock`)
      .send({ type: 'ADJUSTMENT', quantity: -2, note: 'Stok rusak' });
    assert.equal(adjusted.status, 200, JSON.stringify(adjusted.body));
    assert.equal(adjusted.body.data.stockCurrent, 3);

    const partialUpdate = await api(owner.token)
      .patch(`/pos/products/${product.id}`)
      .send({ description: 'Kopi pilihan' });
    assert.equal(partialUpdate.status, 200, JSON.stringify(partialUpdate.body));
    assert.equal(partialUpdate.body.data.sku, product.sku);
    assert.equal(partialUpdate.body.data.sellPrice, product.sellPrice);
    assert.equal(partialUpdate.body.data.description, 'Kopi pilihan');

    const lowStock = await api(owner.token).get('/pos/stock/low');
    assert.ok(lowStock.body.data.some((item) => item.productId === product.id && item.stockCurrent === 3));

    const history = await api(owner.token).get(`/pos/products/${product.id}/stock/history`);
    assert.equal(history.status, 200, JSON.stringify(history.body));
    assert.ok(history.body.data.some((item) => item.type === 'ADJUSTMENT' && item.quantity === -2));
    assert.ok(history.body.data.some((item) => item.type === 'IN' && item.quantity === 5));
    assert.ok(history.body.data.every((item) => item.actor === owner.id && item.actorName === 'Budi Santoso'), 'nama pelaku (S24)');
    assert.deepEqual(history.body.meta, { page: 1, perPage: 20, total: 2, totalPages: 1 });

    const unlimited = await api(owner.token)
      .patch(`/pos/products/${product.id}`)
      .send({ unlimitedStock: true, minStockThreshold: 2 });
    assert.equal(unlimited.status, 200, JSON.stringify(unlimited.body));
    assert.equal(unlimited.body.data.stockCurrent, 0);
    assert.equal(unlimited.body.data.minStockThreshold, null);
    assert.equal(
      (
        await api(owner.token)
          .post(`/pos/products/${product.id}/stock`)
          .send({ type: 'IN', quantity: 1 })
      ).status,
      409,
    );
    const resetHistory = await api(owner.token).get(`/pos/products/${product.id}/stock/history`);
    assert.ok(
      resetHistory.body.data.some(
        (item) => item.type === 'ADJUSTMENT' && item.quantity === -3 && item.note === 'Produk diubah menjadi tanpa stok',
      ),
    );

    assert.equal((await api(owner.token).delete(`/pos/categories/${category.id}`)).status, 409);
    assert.equal((await api(owner.token).delete(`/pos/products/${product.id}`)).status, 409);
  });

  it('SKU kosong dibuat otomatis dan berbeda tiap produk (PRD-02, S7)', async () => {
    const owner = await ownerWithMerchant();
    await activate(owner);
    const category = await createCategory(owner);
    const a = await createProduct(owner, category.id);
    const b = await createProduct(owner, category.id, { sku: '' });
    for (const p of [a, b]) assert.match(p.sku ?? '', /^SKU-[0-9A-F]{8}$/);
    assert.notEqual(a.sku, b.sku);
    const found = await api(owner.token).get(`/pos/products?search=${a.sku}`);
    assert.deepEqual(found.body.data.map((p) => p.id), [a.id]);
  });

  it('produk tanpa batas stok yang pernah terjual tidak bisa dihapus (BC-25)', async () => {
    const owner = await ownerWithMerchant();
    await activate(owner);
    const category = await createCategory(owner);
    const sold = await createProduct(owner, category.id, { unlimitedStock: true });
    const unsold = await createProduct(owner, category.id, { unlimitedStock: true });
    const sale = await api(owner.token)
      .post('/pos/orders/checkout/cash')
      .send({ items: [{ productId: sold.id, quantity: 1 }], cashReceived: 50_000 });
    assert.equal(sale.status, 201, JSON.stringify(sale.body));

    const rejected = await api(owner.token).delete(`/pos/products/${sold.id}`);
    assert.equal(rejected.status, 409, JSON.stringify(rejected.body));
    assert.match(rejected.body.error.message, /pernah terjual/);
    assert.equal((await api(owner.token).get(`/pos/products/${sold.id}`)).status, 200);
    // Pengaman DB: hapus langsung pun ditolak foreign key.
    await assert.rejects(query('DELETE FROM products WHERE id = :id', { id: sold.id }), /ORA-02292/);

    assert.equal((await api(owner.token).delete(`/pos/products/${unsold.id}`)).status, 204, 'belum terjual tetap bisa dihapus');
  });

  it('impor template dashboard: kategori dicocokkan tanpa beda huruf, dibuat bila belum ada, baris gagal tidak meninggalkan kategori', async () => {
    const owner = await ownerWithMerchant();
    await activate(owner);
    const minuman = await createCategory(owner, 'Minuman');
    const csv = [
      'nama,kategori,harga_jual,harga_modal,satuan,sku,stok_awal,stok_minimum',
      'Es Teh,MINUMAN,5000,2000,gelas,TEH-1,10,2',
      'Roti Bakar,Makanan,12000,,porsi,,5,',
      'Roti Keju,makanan,15000,,porsi,,5,',
      'Es Teh,Kategori Yatim,5000,,gelas,,1,',
      `Kopi,${'é'.repeat(50)},5000,,gelas,,1,`,
      'Air Mineral,Minuman,3000,,botol,,8,',
    ].join('\n');
    const res = await request(app)
      .post(`${env.apiPrefix}/pos/products/import`)
      .set('Authorization', `Bearer ${owner.token}`)
      .attach('file', Buffer.from(csv), { filename: 'produk.csv', contentType: 'text/csv' });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.data.imported, 4, JSON.stringify(res.body.data));
    assert.deepEqual(res.body.data.errors.map((e) => e.row), [5, 6]);
    assert.match(res.body.data.errors[1].message, /terlalu panjang/);

    const categories = (await api(owner.token).get('/pos/categories')).body.data;
    assert.deepEqual(categories.map((c) => c.name).sort(), ['Makanan', 'Minuman']);
    const products = (await api(owner.token).get(`/pos/products?categoryId=${minuman.id}`)).body.data;
    assert.deepEqual(products.map((p) => [p.name, p.stockCurrent]).sort(), [['Air Mineral', 8], ['Es Teh', 10]]);
    const skuOf = Object.fromEntries(products.map((p) => [p.name, p.sku]));
    assert.equal(skuOf['Es Teh'], 'TEH-1');
    assert.match(skuOf['Air Mineral'] ?? '', /^SKU-[0-9A-F]{8}$/, 'SKU kosong di CSV dibuat otomatis (S7)');
  });

  it('mengimpor baris CSV valid tanpa membatalkan baris invalid dan mengunggah maksimal tiga foto', async () => {
    const owner = await ownerWithMerchant();
    await activate(owner);
    const category = await createCategory(owner);
    const csv = [
      'categoryId,name,sellPrice,unit,initialStock',
      `${category.id},CSV Valid,2500,pcs,2`,
      `${category.id},CSV Invalid,bukan-angka,pcs,1`,
    ].join('\n');

    const imported = await request(app)
      .post(`${env.apiPrefix}/pos/products/import`)
      .set('Authorization', `Bearer ${owner.token}`)
      .attach('file', Buffer.from(csv), { filename: 'produk.csv', contentType: 'text/csv' });
    assert.equal(imported.status, 200, JSON.stringify(imported.body));
    assert.deepEqual(imported.body.data, {
      imported: 1,
      failed: 1,
      errors: [{ row: 3, message: 'sellPrice harus bilangan bulat' }],
    });

    const binary = await request(app)
      .post(`${env.apiPrefix}/pos/products/import`)
      .set('Authorization', `Bearer ${owner.token}`)
      .attach('file', Buffer.from('categoryId,name,sellPrice,unit\0'), {
        filename: 'produk.csv',
        contentType: 'text/csv',
      });
    assert.equal(binary.status, 415);

    const product = (await api(owner.token).get('/pos/products?search=CSV%20Valid')).body.data[0];
    assert.ok(product);
    for (let position = 1; position <= 3; position += 1) {
      const upload = await request(app)
        .post(`${env.apiPrefix}/pos/products/${product.id}/images`)
        .set('Authorization', `Bearer ${owner.token}`)
        .attach('file', PNG, `foto-${position}.png`);
      assert.equal(upload.status, 201, JSON.stringify(upload.body));
      assert.equal(upload.body.data.position, position);
    }
    const overLimit = await request(app)
      .post(`${env.apiPrefix}/pos/products/${product.id}/images`)
      .set('Authorization', `Bearer ${owner.token}`)
      .attach('file', PNG, 'foto-4.png');
    assert.equal(overLimit.status, 409);
    assert.equal(overLimit.body.error.code, 'PRODUCT_IMAGE_LIMIT');

    const detail = await api(owner.token).get(`/pos/products/${product.id}`);
    assert.equal(detail.body.data.images.length, 3);
    const deleted = await api(owner.token).delete(
      `/pos/products/${product.id}/images/${detail.body.data.images[1].id}`,
    );
    assert.equal(deleted.status, 204);
    const reordered = await api(owner.token).get(`/pos/products/${product.id}`);
    assert.deepEqual(reordered.body.data.images.map((image) => image.position), [1, 2]);
  });

  it('membuat dan mengelola akun kasir, menjaga username immutable, serta mencabut sesi', async () => {
    const owner = await ownerWithMerchant();
    await activate(owner);

    const created = await api(owner.token).post('/pos/cashiers').send({ name: 'Dewi Sari' });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const cashier = created.body.data.cashier;
    assert.match(cashier.username, /^[a-z0-9]{4}\.dewi\.sari(?:\.\d+)?$/);
    assert.equal(cashier.active, true);

    const login = await api().post('/auth/cashier/login').send({
      username: cashier.username,
      password: created.body.data.initialPassword,
    });
    assert.equal(login.status, 200, JSON.stringify(login.body));
    assert.equal(login.body.data.user.mustChangePassword, true);

    const history = await api(owner.token).get(`/pos/cashiers/${cashier.id}/login-history`);
    assert.equal(history.status, 200, JSON.stringify(history.body));
    assert.equal(history.body.data.length, 1);
    assert.deepEqual(history.body.meta, { page: 1, perPage: 20, total: 1, totalPages: 1 });

    const renamed = await api(owner.token).patch(`/pos/cashiers/${cashier.id}`).send({ name: 'Dewi Baru' });
    assert.equal(renamed.status, 200, JSON.stringify(renamed.body));
    assert.equal(renamed.body.data.name, 'Dewi Baru');
    assert.equal(renamed.body.data.username, cashier.username);

    const reset = await api(owner.token).post(`/pos/cashiers/${cashier.id}/reset-password`);
    assert.equal(reset.status, 200, JSON.stringify(reset.body));
    assert.equal((await api(login.body.data.tokens.accessToken).get('/auth/me')).status, 401);

    const loginAgain = await api().post('/auth/cashier/login').send({
      username: cashier.username,
      password: reset.body.data.initialPassword,
    });
    assert.equal(loginAgain.status, 200, JSON.stringify(loginAgain.body));
    const disabled = await api(owner.token)
      .patch(`/pos/cashiers/${cashier.id}/status`)
      .send({ active: false });
    assert.equal(disabled.status, 200, JSON.stringify(disabled.body));
    assert.equal(disabled.body.data.active, false);
    assert.equal((await api(loginAgain.body.data.tokens.accessToken).get('/auth/me')).status, 401);
    assert.equal(
      (await api().post('/auth/cashier/login').send({ username: cashier.username, password: reset.body.data.initialPassword }))
        .status,
      403,
    );
  });

  it('menolak deaktivasi saat ada order QRIS PENDING, lalu mematikan POS dan kasir', async () => {
    const owner = await ownerWithMerchant();
    await activate(owner);
    const cashier = await api(owner.token).post('/pos/cashiers').send({ name: 'Kasir Tes' });
    assert.equal(cashier.status, 201);
    const cashierLogin = await api().post('/auth/cashier/login').send({
      username: cashier.body.data.cashier.username,
      password: cashier.body.data.initialPassword,
    });
    assert.equal(cashierLogin.status, 200, JSON.stringify(cashierLogin.body));

    const orderId = randomUUID();
    await query(
      `INSERT INTO orders (id, merchant_id, cashier_user_id, order_number, status, method, gross_total, net_total)
       VALUES (:id, :merchantId, :cashierId, :orderNumber, 'PENDING', 'QRIS', 1000, 1000)`,
      {
        id: orderId,
        merchantId: owner.merchantId,
        cashierId: cashier.body.data.cashier.id,
        orderNumber: `M4-${runId}-${uniq()}`,
      },
    );
    const blocked = await api(owner.token).post('/pos/deactivate');
    assert.equal(blocked.status, 409);
    assert.equal((await api(cashierLogin.body.data.tokens.accessToken).get('/auth/me')).status, 200);
    await query('DELETE FROM orders WHERE id = :id', { id: orderId });

    const deactivated = await api(owner.token).post('/pos/deactivate');
    assert.equal(deactivated.status, 200, JSON.stringify(deactivated.body));
    assert.deepEqual(deactivated.body.data, { posActive: false });
    assert.equal((await api(cashierLogin.body.data.tokens.accessToken).get('/auth/me')).status, 401);
    const [{ IS_ACTIVE: cashierActive }] = (
      await query('SELECT is_active FROM users WHERE id = :id', { id: cashier.body.data.cashier.id })
    ).rows;
    assert.equal(cashierActive, 0);
    assert.equal(
      (
        await api().post('/auth/cashier/login').send({
          username: cashier.body.data.cashier.username,
          password: cashier.body.data.initialPassword,
        })
      ).status,
      403,
    );
  });

  // === M5: POS Orders ===

  const createCashier = async (owner) => {
    const res = await api(owner.token).post('/pos/cashiers').send({ name: `Kasir ${uniq()}` });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const login = await api().post('/auth/cashier/login').send({
      username: res.body.data.cashier.username,
      password: res.body.data.initialPassword,
    });
    assert.equal(login.status, 200);
    return { ...res.body.data.cashier, token: login.body.data.tokens.accessToken };
  };

  const ownerWithPos = async () => {
    const owner = await ownerWithMerchant();
    await activate(owner);
    const category = await createCategory(owner);
    return { owner, category };
  };

  const addProductWithStock = async (owner, categoryId, stock, overrides = {}) => {
    return createProduct(owner, categoryId, { initialStock: stock, ...overrides });
  };

  it('kasir boleh membaca katalog (kategori & produk) tetapi tidak boleh mengubahnya', async () => {
    const { owner, category } = await ownerWithPos();
    const product = await addProductWithStock(owner, category.id, 3);
    const cashier = await createCashier(owner);

    const categories = await api(cashier.token).get('/pos/categories');
    assert.equal(categories.status, 200, JSON.stringify(categories.body));
    assert.ok(categories.body.data.some((c) => c.id === category.id));

    const products = await api(cashier.token).get('/pos/products');
    assert.equal(products.status, 200, JSON.stringify(products.body));
    assert.ok(products.body.data.some((p) => p.id === product.id));

    const detail = await api(cashier.token).get(`/pos/products/${product.id}`);
    assert.equal(detail.status, 200, JSON.stringify(detail.body));
    assert.equal(detail.body.data.stockCurrent, 3);

    assert.equal((await api(cashier.token).post('/pos/categories').send({ name: `X ${uniq()}` })).status, 403);
    assert.equal((await api(cashier.token).delete(`/pos/products/${product.id}`)).status, 403);
    assert.equal((await api(cashier.token).get('/pos/cashiers')).status, 403);
  });

  it('checkout tunai: PAID langsung, stok berkurang, kembalian dihitung, error CASH_INSUFFICIENT dan stok habis', async () => {
    const { owner, category } = await ownerWithPos();
    const product = await addProductWithStock(owner, category.id, 10, { sellPrice: 15_000 });

    const res = await api(owner.token).post('/pos/orders/checkout/cash').send({
      items: [{ productId: product.id, quantity: 2 }],
      cashReceived: 50_000,
    });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const order = res.body.data;
    assert.equal(order.status, 'PAID');
    assert.equal(order.method, 'CASH');
    assert.equal(order.grossTotal, 30_000);
    assert.equal(order.netTotal, 30_000);
    assert.equal(order.cashReceived, 50_000);
    assert.equal(order.change, 20_000);
    assert.ok(/^TRX-\d{8}-\d{4}$/.test(order.orderNumber), `format nomor order salah: ${order.orderNumber}`);
    assert.equal(order.items.length, 1);
    assert.equal(order.items[0].quantity, 2);

    const stock = await api(owner.token).get(`/pos/products/${product.id}`);
    assert.equal(stock.body.data.stockCurrent, 8);

    const insufficient = await api(owner.token).post('/pos/orders/checkout/cash').send({
      items: [{ productId: product.id, quantity: 1 }],
      cashReceived: 1_000,
    });
    assert.equal(insufficient.status, 422);
    assert.equal(insufficient.body.error.code, 'CASH_INSUFFICIENT');

    const outOfStock = await api(owner.token).post('/pos/orders/checkout/cash').send({
      items: [{ productId: product.id, quantity: 100 }],
      cashReceived: 9_999_999,
    });
    assert.equal(outOfStock.status, 422);
    assert.equal(outOfStock.body.error.code, 'INSUFFICIENT_STOCK');
  });

  it('checkout QRIS: PENDING + QR, stok berkurang, cancel-then-reopen mengembalikan QR yang sama', async () => {
    const { owner, category } = await ownerWithPos();
    const product = await addProductWithStock(owner, category.id, 5, { sellPrice: 20_000 });

    const res = await api(owner.token).post('/pos/orders/checkout/qris').send({
      items: [{ productId: product.id, quantity: 1 }],
    });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const order = res.body.data;
    assert.equal(order.status, 'PENDING');
    assert.equal(order.method, 'QRIS');
    assert.ok(order.payment?.qrString, 'qrString harus ada');

    const stockAfter = (await api(owner.token).get(`/pos/products/${product.id}`)).body.data.stockCurrent;
    assert.equal(stockAfter, 4, 'stok harus berkurang meski PENDING');

    const reopen = await api(owner.token).post(`/pos/orders/${order.id}/reopen`);
    assert.equal(reopen.status, 200);
    assert.equal(reopen.body.data.payment?.qrString, order.payment.qrString, 'QR string harus sama');

    const cancel = await api(owner.token).post(`/pos/orders/${order.id}/cancel`);
    assert.equal(cancel.status, 200);
    assert.equal(cancel.body.data.status, 'CANCELLED');

    const stockRestored = (await api(owner.token).get(`/pos/products/${product.id}`)).body.data.stockCurrent;
    assert.equal(stockRestored, 5, 'stok harus kembali setelah cancel');

    const reopenCancelled = await api(owner.token).post(`/pos/orders/${order.id}/reopen`);
    assert.equal(reopenCancelled.status, 422);
  });

  it('list orders: OWNER lihat semua, CASHIER hanya miliknya, filter status', async () => {
    const { owner, category } = await ownerWithPos();
    const cashier = await createCashier(owner);
    const product = await addProductWithStock(owner, category.id, 20, { sellPrice: 5_000 });

    await api(owner.token).post('/pos/orders/checkout/cash').send({
      items: [{ productId: product.id, quantity: 1 }],
      cashReceived: 5_000,
    });
    await api(cashier.token).post('/pos/orders/checkout/cash').send({
      items: [{ productId: product.id, quantity: 1 }],
      cashReceived: 5_000,
    });

    const ownerList = await api(owner.token).get('/pos/orders');
    assert.equal(ownerList.status, 200);
    assert.ok(ownerList.body.data.length >= 2, 'owner harus lihat semua order merchant');

    const cashierList = await api(cashier.token).get('/pos/orders');
    assert.equal(cashierList.status, 200);
    const cashierOrders = cashierList.body.data;
    assert.ok(cashierOrders.length >= 1, 'kasir harus lihat ordernya sendiri');
    assert.ok(
      cashierOrders.every((o) => o.cashierName != null),
      'setiap order kasir harus punya cashierName',
    );

    const paidFilter = await api(owner.token).get('/pos/orders?status=PAID');
    assert.equal(paidFilter.status, 200);
    assert.ok(paidFilter.body.data.every((o) => o.status === 'PAID'));
  });

  it('get order: detail lengkap; CASHIER 404 jika bukan miliknya', async () => {
    const { owner, category } = await ownerWithPos();
    const cashierA = await createCashier(owner);
    const cashierB = await createCashier(owner);
    const product = await addProductWithStock(owner, category.id, 10, { sellPrice: 8_000 });

    const orderRes = await api(cashierA.token).post('/pos/orders/checkout/cash').send({
      items: [{ productId: product.id, quantity: 1 }],
      cashReceived: 10_000,
    });
    assert.equal(orderRes.status, 201);
    const orderId = orderRes.body.data.id;

    const ownerGet = await api(owner.token).get(`/pos/orders/${orderId}`);
    assert.equal(ownerGet.status, 200);
    assert.equal(ownerGet.body.data.items.length, 1);

    const cashierAGet = await api(cashierA.token).get(`/pos/orders/${orderId}`);
    assert.equal(cashierAGet.status, 200);

    const cashierBGet = await api(cashierB.token).get(`/pos/orders/${orderId}`);
    assert.equal(cashierBGet.status, 404, 'kasir lain tidak boleh lihat order bukan miliknya');
  });

  it('refund order: PAID→REFUNDED, stok kembali, error >7 hari dan error jika bukan PAID', async () => {
    const { owner, category } = await ownerWithPos();
    const cashier = await createCashier(owner);
    const product = await addProductWithStock(owner, category.id, 10, { sellPrice: 10_000 });

    const orderRes = await api(cashier.token).post('/pos/orders/checkout/cash').send({
      items: [{ productId: product.id, quantity: 2 }],
      cashReceived: 20_000,
    });
    assert.equal(orderRes.status, 201);
    const orderId = orderRes.body.data.id;

    const cashierRefund = await api(cashier.token).post(`/pos/orders/${orderId}/refund`).send({ reason: 'Test' });
    assert.equal(cashierRefund.status, 403, 'CASHIER tidak boleh refund');

    const refund = await api(owner.token).post(`/pos/orders/${orderId}/refund`).send({ reason: 'Produk rusak' });
    assert.equal(refund.status, 200, JSON.stringify(refund.body));
    assert.equal(refund.body.data.status, 'REFUNDED');
    assert.ok(refund.body.data.refundReason);
    assert.ok(refund.body.data.refundedAt);

    const stockAfterRefund = (await api(owner.token).get(`/pos/products/${product.id}`)).body.data.stockCurrent;
    assert.equal(stockAfterRefund, 10, 'stok harus kembali setelah refund');

    const doubleRefund = await api(owner.token).post(`/pos/orders/${orderId}/refund`).send({ reason: 'Lagi' });
    assert.equal(doubleRefund.status, 422, 'refund order yang sudah REFUNDED harus gagal');

    const expiredOrderId = randomUUID();
    await query(
      `INSERT INTO orders (id, merchant_id, cashier_user_id, order_number, status, method, gross_total, net_total, completed_at)
       VALUES (:id, :merchantId, :cashierId, :orderNumber, 'PAID', 'CASH', 10000, 10000,
         SYS_EXTRACT_UTC(SYSTIMESTAMP) - INTERVAL '8' DAY)`,
      {
        id: expiredOrderId,
        merchantId: owner.merchantId,
        cashierId: cashier.id,
        orderNumber: `TRX-OLD-${uniq()}`,
      },
    );
    const tooLate = await api(owner.token).post(`/pos/orders/${expiredOrderId}/refund`).send({ reason: 'Terlambat' });
    assert.equal(tooLate.status, 409);
    assert.equal(tooLate.body.error.code, 'INVALID_STATUS_TRANSITION');
    await query('DELETE FROM orders WHERE id = :id', { id: expiredOrderId });
  });

  it('batal & refund ganda bersamaan: hanya satu yang berhasil, stok kembali tepat sekali', async () => {
    const { owner, category } = await ownerWithPos();
    const product = await addProductWithStock(owner, category.id, 10);
    const stock = async () => (await api(owner.token).get(`/pos/products/${product.id}`)).body.data.stockCurrent;

    const qris = await api(owner.token).post('/pos/orders/checkout/qris').send({ items: [{ productId: product.id, quantity: 3 }] });
    assert.equal(qris.status, 201, JSON.stringify(qris.body));
    const cancels = await Promise.all([1, 2].map(() => api(owner.token).post(`/pos/orders/${qris.body.data.id}/cancel`)));
    assert.deepEqual(cancels.map((r) => r.status).sort(), [200, 409]);
    assert.equal(await stock(), 10, 'reservasi dilepas tepat sekali');

    const cash = await api(owner.token).post('/pos/orders/checkout/cash').send({ items: [{ productId: product.id, quantity: 2 }], cashReceived: 50_000 });
    assert.equal(cash.status, 201, JSON.stringify(cash.body));
    const refunds = await Promise.all([1, 2].map(() => api(owner.token).post(`/pos/orders/${cash.body.data.id}/refund`).send({ reason: 'uji' })));
    assert.deepEqual(refunds.map((r) => r.status).sort(), [200, 422]);
    assert.equal(await stock(), 10, 'stok refund dikembalikan tepat sekali');
  });

  it('batal ditolak bila pembayarannya sudah lunas duluan (webhook menang balapan) → order tidak jadi CANCELLED', async () => {
    const { owner, category } = await ownerWithPos();
    const product = await addProductWithStock(owner, category.id, 5);
    const res = await api(owner.token).post('/pos/orders/checkout/qris').send({ items: [{ productId: product.id, quantity: 1 }] });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    // Keadaan sesaat ketika webhook sudah melunasi pembayaran tetapi order belum terbaca ulang oleh request batal.
    await query(`UPDATE payments SET status = 'SUCCESS' WHERE id = :id`, { id: res.body.data.payment.paymentId });

    const cancel = await api(owner.token).post(`/pos/orders/${res.body.data.id}/cancel`);
    assert.equal(cancel.status, 409, JSON.stringify(cancel.body));
    const order = (await query('SELECT status FROM orders WHERE id = :id', { id: res.body.data.id })).rows[0];
    assert.equal(order.STATUS, 'PENDING');
    assert.equal((await api(owner.token).get(`/pos/products/${product.id}`)).body.data.stockCurrent, 4, 'stok tidak dilepas');
  });

  it('refund order dengan produk sama di beberapa baris mengembalikan seluruh qty', async () => {
    const { owner, category } = await ownerWithPos();
    const product = await addProductWithStock(owner, category.id, 10);
    const res = await api(owner.token).post('/pos/orders/checkout/cash').send({
      items: [{ productId: product.id, quantity: 2 }, { productId: product.id, quantity: 3 }],
      cashReceived: 100_000,
    });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal((await api(owner.token).get(`/pos/products/${product.id}`)).body.data.stockCurrent, 5);
    const refund = await api(owner.token).post(`/pos/orders/${res.body.data.id}/refund`).send({ reason: 'uji' });
    assert.equal(refund.status, 200, JSON.stringify(refund.body));
    assert.equal((await api(owner.token).get(`/pos/products/${product.id}`)).body.data.stockCurrent, 10);
  });

  it('validasi keranjang: sukses, stok tidak cukup, produk tidak aktif, produk tidak ditemukan', async () => {
    const { owner, category } = await ownerWithPos();
    const inStock = await addProductWithStock(owner, category.id, 3, { sellPrice: 5_000 });
    const noStock = await addProductWithStock(owner, category.id, 1, { sellPrice: 3_000 });
    const inactive = await addProductWithStock(owner, category.id, 10, { sellPrice: 2_000 });
    await api(owner.token).patch(`/pos/products/${inactive.id}/status`).send({ active: false });

    const res = await api(owner.token).post('/pos/cart/validate').send({
      items: [
        { productId: inStock.id, quantity: 2 },
        { productId: noStock.id, quantity: 5 },
        { productId: inactive.id, quantity: 1 },
        { productId: '00000000-0000-4000-8000-000000000099', quantity: 1 },
      ],
    });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.data.valid, false);
    const byId = Object.fromEntries(res.body.data.lines.map((l) => [l.productId, l]));
    assert.equal(byId[inStock.id].ok, true);
    assert.equal(byId[noStock.id].ok, false);
    assert.equal(byId[noStock.id].reason, 'INSUFFICIENT_STOCK');
    assert.equal(byId[inactive.id].ok, false);
    assert.equal(byId[inactive.id].reason, 'PRODUCT_INACTIVE');
    assert.equal(byId['00000000-0000-4000-8000-000000000099'].ok, false);
    assert.equal(byId['00000000-0000-4000-8000-000000000099'].reason, 'NOT_FOUND');

    // seluruh items valid → valid: true
    const ok = await api(owner.token).post('/pos/cart/validate').send({
      items: [{ productId: inStock.id, quantity: 1 }],
    });
    assert.equal(ok.body.data.valid, true);

    // tanpa token → 401
    assert.equal((await api().post('/pos/cart/validate').send({ items: [{ productId: inStock.id, quantity: 1 }] })).status, 401);
  });

  it('struk digital: data sama seperti getOrder; CASHIER milik sendiri bisa; kasir lain 404', async () => {
    const { owner, category } = await ownerWithPos();
    const cashier = await createCashier(owner);
    const otherCashier = await createCashier(owner);
    const product = await addProductWithStock(owner, category.id, 5, { sellPrice: 10_000 });

    const orderRes = await api(cashier.token).post('/pos/orders/checkout/cash').send({
      items: [{ productId: product.id, quantity: 1 }],
      cashReceived: 15_000,
    });
    assert.equal(orderRes.status, 201);
    const orderId = orderRes.body.data.id;

    const receipt = await api(owner.token).get(`/pos/orders/${orderId}/receipt`);
    assert.equal(receipt.status, 200, JSON.stringify(receipt.body));
    assert.equal(receipt.body.data.id, orderId);
    assert.equal(receipt.body.data.status, 'PAID');
    assert.ok(Array.isArray(receipt.body.data.items));

    const cashierReceipt = await api(cashier.token).get(`/pos/orders/${orderId}/receipt`);
    assert.equal(cashierReceipt.status, 200);

    const otherReceipt = await api(otherCashier.token).get(`/pos/orders/${orderId}/receipt`);
    assert.equal(otherReceipt.status, 404, 'kasir lain tidak boleh lihat struk bukan miliknya');
  });

  it('catatan per item: tersimpan di checkout tunai, QRIS, detail, dan struk; >40 karakter 422', async () => {
    const { owner, category } = await ownerWithPos();
    const kopi = await addProductWithStock(owner, category.id, 10, { sellPrice: 10_000 });
    const roti = await addProductWithStock(owner, category.id, 10, { sellPrice: 10_000 });
    const byProduct = (order, id) => order.items.find((i) => i.productId === id);

    const cash = await api(owner.token).post('/pos/orders/checkout/cash').send({
      items: [{ productId: kopi.id, quantity: 1, note: '  less sugar  ' }, { productId: roti.id, quantity: 1 }],
      cashReceived: 50_000,
    });
    assert.equal(cash.status, 201, JSON.stringify(cash.body));
    const detail = await api(owner.token).get(`/pos/orders/${cash.body.data.id}`);
    const receipt = await api(owner.token).get(`/pos/orders/${cash.body.data.id}/receipt`);
    for (const res of [cash, detail, receipt]) {
      assert.equal(byProduct(res.body.data, kopi.id).note, 'less sugar');
      assert.equal('note' in byProduct(res.body.data, roti.id), false, 'item tanpa catatan tidak punya field note');
    }

    const qris = await api(owner.token).post('/pos/orders/checkout/qris').send({ items: [{ productId: kopi.id, quantity: 1, note: 'catatan qris' }] });
    assert.equal(qris.status, 201, JSON.stringify(qris.body));
    assert.equal(byProduct(qris.body.data, kopi.id).note, 'catatan qris');

    const blank = await api(owner.token).post('/pos/orders/checkout/cash').send({
      items: [{ productId: kopi.id, quantity: 1, note: '   ' }], cashReceived: 10_000,
    });
    assert.equal(blank.status, 201, JSON.stringify(blank.body));
    assert.equal('note' in blank.body.data.items[0], false);

    // Batas kolom dihitung per karakter (CHAR), jadi 40 karakter multibyte tetap muat.
    const wide = 'é'.repeat(40);
    const max = await api(owner.token).post('/pos/orders/checkout/cash').send({
      items: [{ productId: kopi.id, quantity: 1, note: wide }], cashReceived: 10_000,
    });
    assert.equal(max.status, 201, JSON.stringify(max.body));
    assert.equal(max.body.data.items[0].note, wide);

    const tooLong = await api(owner.token).post('/pos/orders/checkout/cash').send({
      items: [{ productId: kopi.id, quantity: 1, note: 'a'.repeat(41) }], cashReceived: 10_000,
    });
    assert.equal(tooLong.status, 422, JSON.stringify(tooLong.body));
  });

  it('laporan penjualan dan per kasir: nilai terhitung benar, default hari ini, kasir tidak ditemukan → array kosong', async () => {
    const { owner, category } = await ownerWithPos();
    const cashier = await createCashier(owner);
    const product = await addProductWithStock(owner, category.id, 20, { sellPrice: 10_000, costPrice: 4_000 });

    // 2 order PAID tunai
    for (let i = 0; i < 2; i += 1) {
      const r = await api(cashier.token).post('/pos/orders/checkout/cash').send({
        items: [{ productId: product.id, quantity: 2 }],
        cashReceived: 25_000,
      });
      assert.equal(r.status, 201, JSON.stringify(r.body));
    }

    const sales = await api(owner.token).get('/pos/reports/sales');
    assert.equal(sales.status, 200, JSON.stringify(sales.body));
    const s = sales.body.data;
    assert.ok(s.grossSales >= 40_000, 'grossSales minimal 40.000');
    assert.ok(s.netSales >= 40_000, 'netSales minimal 40.000');
    assert.ok(s.transactionCount >= 2, 'minimal 2 transaksi');
    assert.ok(s.cashTotal >= 40_000, 'cashTotal minimal 40.000');
    assert.ok(s.grossProfit !== undefined, 'grossProfit ada (ada costPrice)');
    assert.ok(Array.isArray(s.topProducts));

    const cashierReport = await api(owner.token).get('/pos/reports/cashiers');
    assert.equal(cashierReport.status, 200, JSON.stringify(cashierReport.body));
    const cr = cashierReport.body.data;
    assert.ok(Array.isArray(cr));
    const entry = cr.find((c) => c.cashierId === cashier.id);
    assert.ok(entry, 'kasir yang bertransaksi harus muncul');
    assert.ok(entry.netSales >= 40_000);
    assert.ok(entry.transactionCount >= 2);

    // filter tanggal: kemarin → transaksi hari ini tidak masuk
    const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
    const emptyRange = await api(owner.token).get(`/pos/reports/sales?dateFrom=${yesterday}&dateTo=${yesterday}`);
    assert.equal(emptyRange.status, 200);
    assert.equal(emptyRange.body.data.transactionCount, 0);

    // CASHIER tidak boleh akses laporan → 403
    assert.equal((await api(cashier.token).get('/pos/reports/sales')).status, 403);
  });
});
