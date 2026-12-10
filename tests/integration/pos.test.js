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

const ownerWithMerchant = async ({ loginBeforeMerchant = false } = {}) => {
  const owner = await createUser(createdUserIds);
  const merchantId = randomUUID();
  const merchantCode = randomBytes(2).toString('hex');
  const mid = `1${String(randomInt(1e13, 1e14))}`;
  const nmid = `ID${randomBytes(8).toString('hex').toUpperCase()}`;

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
  await query('UPDATE users SET merchant_id = :merchantId WHERE id = :ownerId', { merchantId, ownerId: owner.id });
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
    assert.match(cashier.username, /^[a-f0-9]{4}\.dewi\.sari(?:\.\d+)?$/);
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
});
