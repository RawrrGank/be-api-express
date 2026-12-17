// Uji integrasi backfill M9: outlet utama merchant lama + tautan seluruh data historis.
import { randomInt, randomUUID } from 'node:crypto';

const h = await import('../helpers/integration.js');
const { cleanupUsers, closeInfra, createSimAccount, createUser, initInfra, query, uniq } = h;
const { backfillOutlets } = await import('../../scripts/backfill-outlets.js');

const { default: assert } = await import('node:assert/strict');
const { after, describe, it } = await import('node:test');

const infraReady = await initInfra('outlet-backfill.integration');
const createdUserIds = new Set();

const merchantCode = () => Array.from({ length: 4 }, () => 'abcdefghijklmnopqrstuvwxyz0123456789'[randomInt(36)]).join('');

const seedLegacyMerchant = async () => {
  const owner = await createUser(createdUserIds);
  const sim = await createSimAccount(createdUserIds, { nik: `32${String(randomInt(1e9, 1e10))}${String(randomInt(1e4, 1e5))}` });
  const merchantId = randomUUID();
  const code = merchantCode();
  const nmid = `ID10${String(randomInt(1e10, 1e11))}`;
  const oldQr = `LEGACY-QR-${uniq()}`;
  const paymentId = randomUUID();
  const orderId = randomUUID();
  const settlementId = randomUUID();
  const categoryId = randomUUID();
  const productId = randomUUID();
  const stockHistoryId = randomUUID();
  const cashierId = randomUUID();
  const [{ PASSWORD_HASH: passwordHash }] = (await query('SELECT password_hash FROM users WHERE id = :id', { id: owner.id })).rows;

  await query(
    `INSERT INTO applications
       (id, owner_user_id, status, business_address, city_code, location_lat, location_lng, decided_at)
     VALUES (:id, :ownerId, 'APPROVED', 'Jl. Lama No. 1', '3174', -6.2, 106.8, SYS_EXTRACT_UTC(SYSTIMESTAMP))`,
    { id: randomUUID(), ownerId: owner.id },
  );
  await query(
    `INSERT INTO merchants
       (id, owner_user_id, status, business_name, display_name_qris, merchant_code, mid, nmid, mcc,
        business_type_code, city_code, scale, settlement_account_id, activated_at, settlement_last_run_at)
     VALUES
       (:id, :ownerId, 'ACTIVE', :name, 'TOKO LAMA', :code, :mid, :nmid, '5812',
        'FNB', '3174', 'MIKRO', :accountId, SYS_EXTRACT_UTC(SYSTIMESTAMP),
        SYS_EXTRACT_UTC(SYSTIMESTAMP) - INTERVAL '1' HOUR)`,
    {
      id: merchantId,
      ownerId: owner.id,
      name: `Toko Backfill ${uniq()}`,
      code,
      mid: `1${String(randomInt(1e13, 1e14))}`,
      nmid,
      accountId: sim.id,
    },
  );
  await query('UPDATE users SET merchant_id = :merchantId WHERE id = :ownerId', { merchantId, ownerId: owner.id });
  await query(
    `INSERT INTO qris_static (id, merchant_id, qr_string, nmid, mid, mcc, city)
     VALUES (:id, :merchantId, :qr, :nmid, '1234', '5812', 'JAKARTA')`,
    { id: randomUUID(), merchantId, qr: oldQr, nmid },
  );
  await query(
    `INSERT INTO users (id, merchant_id, role, name, username, password_hash, is_verified)
     VALUES (:id, :merchantId, 'CASHIER', 'Kasir Lama', :username, :passwordHash, 1)`,
    { id: cashierId, merchantId, username: `${code}.kasir`, passwordHash },
  );
  await query(
    `INSERT INTO payments (id, merchant_id, source, method, amount, status)
     VALUES (:id, :merchantId, 'STATIC_QRIS', 'QRIS', 10000, 'SUCCESS')`,
    { id: paymentId, merchantId },
  );
  await query(
    `INSERT INTO orders (id, merchant_id, order_number, status, method, gross_total, net_total)
     VALUES (:id, :merchantId, :orderNumber, 'PAID', 'CASH', 10000, 10000)`,
    { id: orderId, merchantId, orderNumber: `TRX-${uniq()}` },
  );
  await query(
    `INSERT INTO settlements
       (id, merchant_id, sim_account_id, status, period_start, period_end, actor)
     VALUES (:id, :merchantId, :accountId, 'SUCCESS', SYS_EXTRACT_UTC(SYSTIMESTAMP) - INTERVAL '2' HOUR,
       SYS_EXTRACT_UTC(SYSTIMESTAMP) - INTERVAL '1' HOUR, 'SYSTEM')`,
    { id: settlementId, merchantId, accountId: sim.id },
  );
  await query('INSERT INTO categories (id, merchant_id, name) VALUES (:id, :merchantId, :name)', {
    id: categoryId,
    merchantId,
    name: `Kategori ${uniq()}`,
  });
  await query(
    `INSERT INTO products (id, merchant_id, category_id, name, sell_price)
     VALUES (:id, :merchantId, :categoryId, 'Produk Lama', 10000)`,
    { id: productId, merchantId, categoryId },
  );
  await query(
    `INSERT INTO stock_history
       (id, product_id, merchant_id, movement_type, quantity, stock_before, stock_after)
     VALUES (:id, :productId, :merchantId, 'SALE', 1, 10, 9)`,
    { id: stockHistoryId, productId, merchantId },
  );
  return { merchantId, code, nmid, oldQr, paymentId, orderId, settlementId, stockHistoryId, cashierId, sim };
};

describe('M9 outlet backfill (integrasi)', { skip: !infraReady && 'Oracle/Redis tidak tersedia' }, () => {
  after(async () => {
    await cleanupUsers(createdUserIds).catch((err) => console.error('cleanup outlet backfill gagal:', err.message));
    await closeInfra();
  });

  it('dry-run tidak mengubah data; apply menautkan outlet utama dan seluruh data lama, aman dijalankan ulang', async () => {
    const legacy = await seedLegacyMerchant();
    const dryRun = await backfillOutlets({ merchantId: legacy.merchantId, log: () => {} });
    assert.equal(dryRun.candidates, 1);
    assert.equal(dryRun.applied, false);
    assert.equal(
      (await query('SELECT COUNT(*) AS n FROM outlets WHERE merchant_id = :id', { id: legacy.merchantId })).rows[0].N,
      0,
    );
    assert.equal((await query('SELECT outlet_id FROM qris_static WHERE merchant_id = :id', { id: legacy.merchantId })).rows[0].OUTLET_ID, null);

    const applied = await backfillOutlets({ apply: true, merchantId: legacy.merchantId, log: () => {} });
    assert.equal(applied.candidates, 1);
    const [{ ID: outletId, CODE, NMID, IS_PRIMARY, SETTLEMENT_ACCOUNT_ID, SETTLEMENT_LAST_RUN_AT }] = (
      await query('SELECT * FROM outlets WHERE merchant_id = :id', { id: legacy.merchantId })
    ).rows;
    assert.equal(CODE, `${legacy.code}-01`);
    assert.equal(NMID, legacy.nmid);
    assert.equal(IS_PRIMARY, 1);
    assert.equal(SETTLEMENT_ACCOUNT_ID, legacy.sim.id);
    assert.ok(SETTLEMENT_LAST_RUN_AT);

    const [{ OUTLET_ID: qrisOutletId, QR_STRING: qrString }] = (
      await query('SELECT outlet_id, qr_string FROM qris_static WHERE merchant_id = :id', { id: legacy.merchantId })
    ).rows;
    assert.equal(qrisOutletId, outletId);
    assert.equal(qrString, legacy.oldQr, 'QR tercetak tidak berubah');

    for (const [table, id] of [
      ['payments', legacy.paymentId],
      ['orders', legacy.orderId],
      ['settlements', legacy.settlementId],
      ['stock_history', legacy.stockHistoryId],
      ['users', legacy.cashierId],
    ]) {
      const [{ OUTLET_ID: linkedOutletId }] = (await query(`SELECT outlet_id FROM ${table} WHERE id = :id`, { id })).rows;
      assert.equal(linkedOutletId, outletId, `${table} tertaut ke outlet utama`);
    }

    const rerun = await backfillOutlets({ apply: true, merchantId: legacy.merchantId, log: () => {} });
    assert.equal(rerun.candidates, 0, 'merchant yang sudah dibackfill tidak diproses lagi');
    assert.equal(
      (await query('SELECT COUNT(*) AS n FROM outlets WHERE merchant_id = :id', { id: legacy.merchantId })).rows[0].N,
      1,
    );
  });
});
