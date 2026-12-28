import { randomUUID } from 'node:crypto';
import { query } from '../../lib/oracle.js';
import { exec, isoUtc, isUniqueViolation, NOW_UTC, toUtcParam, utcParam } from '../../utils/sql.js';

const CATEGORY_COLUMNS = `c.id, c.merchant_id, c.outlet_id, c.name, ${isoUtc('c.created_at')} AS created_at`;
const PRODUCT_COLUMNS = `
  p.id, p.merchant_id, p.outlet_id, p.category_id, p.name, p.sku, p.sell_price, p.cost_price, p.unit, p.description,
  p.active, p.unlimited_stock, p.min_stock_threshold, p.product_type,
  ${isoUtc('p.created_at')} AS created_at, ${isoUtc('p.updated_at')} AS updated_at`;

// Stok per outlet: stok outlet terpilih (baris belum ada = 0) + total seluruh outlet merchant.
const STOCK_COLUMNS = `,
  NVL((SELECT s.stock_current FROM outlet_product_stock s
        WHERE s.product_id = p.id AND s.outlet_id = :stockOutletId), 0) AS stock_current,
  NVL((SELECT SUM(s.stock_current) FROM outlet_product_stock s WHERE s.product_id = p.id), 0) AS stock_total`;

const productColumns = (outletId) => (outletId ? `${PRODUCT_COLUMNS}${STOCK_COLUMNS}` : PRODUCT_COLUMNS);
const stockBinds = (outletId) => (outletId ? { stockOutletId: outletId } : {});

/** Bind list untuk klausa IN (...). */
const inList = (ids, prefix = 'id') => {
  const binds = {};
  const placeholders = ids.map((id, i) => {
    binds[`${prefix}${i}`] = id;
    return `:${prefix}${i}`;
  });
  return { binds, sql: placeholders.join(', ') };
};

const toCategoryRow = (r) =>
  r && {
    id: r.ID,
    merchantId: r.MERCHANT_ID,
    outletId: r.OUTLET_ID,
    name: r.NAME,
    productCount: r.PRODUCT_COUNT,
    createdAt: r.CREATED_AT,
  };

const toProductRow = (r) =>
  r && {
    id: r.ID,
    merchantId: r.MERCHANT_ID,
    outletId: r.OUTLET_ID,
    categoryId: r.CATEGORY_ID,
    name: r.NAME,
    sku: r.SKU,
    sellPrice: r.SELL_PRICE,
    costPrice: r.COST_PRICE,
    unit: r.UNIT,
    description: r.DESCRIPTION,
    active: r.ACTIVE === 1,
    stockCurrent: r.STOCK_CURRENT ?? null,
    stockTotal: r.STOCK_TOTAL ?? null,
    unlimitedStock: r.UNLIMITED_STOCK === 1,
    minStockThreshold: r.MIN_STOCK_THRESHOLD,
    productType: r.PRODUCT_TYPE ?? 'SINGLE',
    createdAt: r.CREATED_AT,
    updatedAt: r.UPDATED_AT,
  };

const toImageRow = (r) => ({
  id: r.ID,
  productId: r.PRODUCT_ID,
  fileKey: r.FILE_KEY,
  url: r.URL,
  position: r.SORT_ORDER,
});

const toCashierRow = (r) =>
  r && {
    id: r.ID,
    merchantId: r.MERCHANT_ID,
    name: r.NAME,
    username: r.USERNAME,
    active: r.IS_ACTIVE === 1,
    lastLoginAt: r.LAST_LOGIN_AT,
    createdAt: r.CREATED_AT,
    outletId: r.OUTLET_ID ?? null,
    outletCode: r.OUTLET_CODE ?? null,
    outletName: r.OUTLET_NAME ?? null,
    outletStatus: r.OUTLET_STATUS ?? null,
  };

const CATEGORY_FROM = `FROM categories c
  WHERE c.outlet_id = :outletId`;

export const listCategories = async (outletId, conn = null) => {
  const { rows } = await (conn ? exec(conn, buildListCategoriesSql(), { outletId }) : query(buildListCategoriesSql(), { outletId }));
  return rows.map(toCategoryRow);
};

const buildListCategoriesSql = () =>
  `SELECT ${CATEGORY_COLUMNS},
     (SELECT COUNT(*) FROM products p WHERE p.category_id = c.id) AS product_count
   ${CATEGORY_FROM} ORDER BY LOWER(c.name), c.id`;

export const findCategory = async (merchantId, categoryId, conn, { forUpdate = false } = {}) => {
  const { rows } = await exec(
    conn,
    `SELECT ${CATEGORY_COLUMNS}
       ${forUpdate ? '' : ', (SELECT COUNT(*) FROM products p WHERE p.category_id = c.id) AS product_count'}
     FROM categories c
     WHERE c.merchant_id = :merchantId AND c.id = :categoryId${forUpdate ? ' FOR UPDATE OF c.name' : ''}`,
    { merchantId, categoryId },
  );
  return toCategoryRow(rows[0]) ?? null;
};

export const insertCategory = async ({ id, merchantId, outletId, name }, conn) => {
  await exec(
    conn,
    `INSERT INTO categories (id, merchant_id, outlet_id, name) VALUES (:id, :merchantId, :outletId, :name)`,
    { id, merchantId, outletId, name },
  );
};

/**
 * Kategori satu outlet berdasarkan nama (untuk sebar produk ke beberapa outlet / salin katalog, PRD-11).
 * `ignoreCase` (impor CSV): tanpa beda huruf besar/kecil; ejaan yang persis sama didahulukan.
 */
export const findCategoryByName = async (outletId, name, conn, { ignoreCase = false } = {}) => {
  const { rows } = await exec(
    conn,
    `SELECT ${CATEGORY_COLUMNS} FROM categories c WHERE c.outlet_id = :outletId AND ${
      ignoreCase ? 'LOWER(c.name) = LOWER(:name) ORDER BY DECODE(c.name, :name, 0, 1), c.id' : 'c.name = :name'
    }`,
    { outletId, name },
  );
  return toCategoryRow(rows[0]) ?? null;
};

export const updateCategory = async ({ merchantId, categoryId, name }, conn) => {
  const { rowsAffected } = await exec(
    conn,
    `UPDATE categories SET name = :name WHERE merchant_id = :merchantId AND id = :categoryId`,
    { merchantId, categoryId, name },
  );
  return rowsAffected === 1;
};

export const deleteCategory = async (merchantId, categoryId, conn) => {
  const { rowsAffected } = await exec(
    conn,
    `DELETE FROM categories WHERE merchant_id = :merchantId AND id = :categoryId`,
    { merchantId, categoryId },
  );
  return rowsAffected === 1;
};

export const countProductsInCategory = async (categoryId, conn) => {
  const { rows } = await exec(conn, 'SELECT COUNT(*) AS n FROM products WHERE category_id = :categoryId', { categoryId });
  return Number(rows[0].N);
};

const productFilters = ({ outletId, search, categoryId, active, productType }) => {
  const clauses = ['p.outlet_id = :outletId'];
  const binds = { outletId };
  if (search) {
    clauses.push("(LOWER(p.name) LIKE :search ESCAPE '\\' OR LOWER(NVL(p.sku, '')) LIKE :search ESCAPE '\\')");
    binds.search = `%${search.toLowerCase().replace(/[\\%_]/g, '\\$&')}%`;
  }
  if (categoryId) {
    clauses.push('p.category_id = :categoryId');
    binds.categoryId = categoryId;
  }
  if (active !== undefined) {
    clauses.push('p.active = :active');
    binds.active = active ? 1 : 0;
  }
  if (productType) {
    clauses.push('p.product_type = :productType');
    binds.productType = productType;
  }
  return { where: clauses.join(' AND '), binds };
};

export const listProducts = async ({ outletId, search, categoryId, active, productType, offset, limit }) => {
  const { where, binds } = productFilters({ outletId, search, categoryId, active, productType });
  const [{ rows }, count] = await Promise.all([
    query(
      `SELECT ${productColumns(outletId)} FROM products p WHERE ${where}
       ORDER BY LOWER(p.name), p.id OFFSET :offset ROWS FETCH NEXT :limit ROWS ONLY`,
      { ...binds, ...stockBinds(outletId), offset, limit },
    ),
    query(`SELECT COUNT(*) AS n FROM products p WHERE ${where}`, binds),
  ]);
  return { items: rows.map(toProductRow), total: Number(count.rows[0].N) };
};

/** `outletId` mengisi stockCurrent (stok outlet itu) & stockTotal; tanpa outletId kolom stok tidak dibaca. */
export const findProduct = async (merchantId, productId, conn, { forUpdate = false, outletId = null } = {}) => {
  const { rows } = await exec(
    conn,
    `SELECT ${productColumns(forUpdate ? null : outletId)} FROM products p
     WHERE p.merchant_id = :merchantId AND p.id = :productId${forUpdate ? ' FOR UPDATE OF p.id' : ''}`,
    { merchantId, productId, ...stockBinds(forUpdate ? null : outletId) },
  );
  return toProductRow(rows[0]) ?? null;
};

export const insertProduct = async (
  {
    id,
    merchantId,
    outletId,
    categoryId,
    name,
    sku,
    sellPrice,
    costPrice,
    unit,
    description,
    unlimitedStock,
    minStockThreshold,
    active = true,
    productType = 'SINGLE',
  },
  conn,
) => {
  // Stok tidak lagi di products (kolom stock_current deprecated); stok awal ditulis ke outlet_product_stock.
  await exec(
    conn,
    `INSERT INTO products
       (id, merchant_id, outlet_id, category_id, name, sku, sell_price, cost_price, unit, description,
        unlimited_stock, min_stock_threshold, active, product_type)
     VALUES
       (:id, :merchantId, :outletId, :categoryId, :name, :sku, :sellPrice, :costPrice, :unit, :description,
        :unlimitedStock, :minStockThreshold, :active, :productType)`,
    {
      id,
      merchantId,
      outletId,
      categoryId,
      name,
      sku: sku || null,
      sellPrice,
      costPrice: costPrice ?? null,
      unit,
      description: description ?? null,
      unlimitedStock: unlimitedStock ? 1 : 0,
      minStockThreshold: minStockThreshold ?? null,
      active: active ? 1 : 0,
      productType,
    },
  );
};

export const updateProduct = async ({ merchantId, productId, ...product }, conn) => {
  const { rowsAffected } = await exec(
    conn,
    `UPDATE products SET category_id = :categoryId, name = :name, sku = :sku, sell_price = :sellPrice,
       cost_price = :costPrice, unit = :unit, description = :description, unlimited_stock = :unlimitedStock,
       min_stock_threshold = :minStockThreshold, updated_at = ${NOW_UTC}
     WHERE merchant_id = :merchantId AND id = :productId`,
    {
      merchantId,
      productId,
      categoryId: product.categoryId,
      name: product.name,
      sku: product.sku || null,
      sellPrice: product.sellPrice,
      costPrice: product.costPrice ?? null,
      unit: product.unit,
      description: product.description ?? null,
      unlimitedStock: product.unlimitedStock ? 1 : 0,
      minStockThreshold: product.minStockThreshold ?? null,
    },
  );
  return rowsAffected === 1;
};

export const setProductStatus = async (merchantId, productId, active, conn) => {
  const { rowsAffected } = await exec(
    conn,
    `UPDATE products SET active = :active, updated_at = ${NOW_UTC}
     WHERE merchant_id = :merchantId AND id = :productId`,
    { merchantId, productId, active: active ? 1 : 0 },
  );
  return rowsAffected === 1;
};

// ---------------- Paket produk / bundle (M12, PRD-12) ----------------

/**
 * Kunci batch produk merchant dalam satu statement (urut id) — konvensi urutan kunci yang sama dengan checkout,
 * dipakai saat paket & komponennya harus dikunci bersama (buat/ubah paket, aktif/nonaktif).
 */
export const lockProducts = async (merchantId, productIds, conn) => {
  const ids = [...new Set(productIds)].sort();
  if (!ids.length) return [];
  const { binds, sql } = inList(ids);
  const { rows } = await exec(
    conn,
    `SELECT ${PRODUCT_COLUMNS} FROM products p
     WHERE p.merchant_id = :merchantId AND p.id IN (${sql})
     ORDER BY p.id FOR UPDATE OF p.id`,
    { merchantId, ...binds },
  );
  return rows.map(toProductRow);
};

/**
 * Isi paket beserta data terkini komponennya. Stok komponen = stok di outlet pemilik komponen (= outlet paket).
 * Mengembalikan Map<bundleId, komponen[]> urut nama komponen.
 */
export const listBundleComponents = async (bundleIds, conn = null) => {
  const ids = [...new Set(bundleIds)];
  const result = new Map(ids.map((id) => [id, []]));
  if (!ids.length) return result;
  const { binds, sql } = inList(ids);
  const { rows } = await exec(
    conn,
    `SELECT bc.bundle_id, bc.component_id, bc.quantity, cp.name, cp.sku, cp.unit, cp.sell_price, cp.cost_price,
            cp.active, cp.unlimited_stock, cp.product_type, cp.outlet_id, NVL(s.stock_current, 0) AS stock_current
       FROM bundle_components bc
       JOIN products cp ON cp.id = bc.component_id
       LEFT JOIN outlet_product_stock s ON s.product_id = cp.id AND s.outlet_id = cp.outlet_id
      WHERE bc.bundle_id IN (${sql})
      ORDER BY bc.bundle_id, LOWER(cp.name), cp.id`,
    binds,
  );
  for (const r of rows) {
    result.get(r.BUNDLE_ID).push({
      componentId: r.COMPONENT_ID,
      quantity: Number(r.QUANTITY),
      name: r.NAME,
      sku: r.SKU,
      unit: r.UNIT,
      sellPrice: Number(r.SELL_PRICE),
      costPrice: r.COST_PRICE == null ? null : Number(r.COST_PRICE),
      active: r.ACTIVE === 1,
      unlimitedStock: r.UNLIMITED_STOCK === 1,
      productType: r.PRODUCT_TYPE,
      outletId: r.OUTLET_ID,
      stockCurrent: Number(r.STOCK_CURRENT),
    });
  }
  return result;
};

/** Ganti seluruh isi paket. */
export const replaceBundleComponents = async (bundleId, components, conn) => {
  await exec(conn, 'DELETE FROM bundle_components WHERE bundle_id = :bundleId', { bundleId });
  for (const { productId, quantity } of components) {
    await exec(
      conn,
      'INSERT INTO bundle_components (bundle_id, component_id, quantity) VALUES (:bundleId, :componentId, :quantity)',
      { bundleId, componentId: productId, quantity },
    );
  }
};

/** Hapus baris isi paket yang merujuk produk ini, sebagai paket maupun sebagai komponen (sebelum DELETE products). */
export const deleteBundleLinksOfProduct = async (productId, conn) => {
  await exec(conn, 'DELETE FROM bundle_components WHERE bundle_id = :productId OR component_id = :productId', { productId });
};

/** Paket yang memakai produk ini sebagai komponen. */
export const findBundlesUsingComponent = async (productId, conn) => {
  const { rows } = await exec(
    conn,
    `SELECT p.id, p.name, p.active FROM bundle_components bc JOIN products p ON p.id = bc.bundle_id
      WHERE bc.component_id = :productId ORDER BY LOWER(p.name), p.id`,
    { productId },
  );
  return rows.map((r) => ({ id: r.ID, name: r.NAME, active: r.ACTIVE === 1 }));
};

/** Tandai produk pernah terjual (BC-25, BC-55): produk satuan, paket, dan komponen lewat paket. */
export const markProductsSold = async (productIds, conn) => {
  const ids = [...new Set(productIds)];
  if (!ids.length) return;
  const { binds, sql } = inList(ids);
  await exec(conn, `UPDATE products SET ever_sold = 1 WHERE ever_sold = 0 AND id IN (${sql})`, binds);
};

// ---------------- Stok per outlet ----------------
// Urutan kunci di semua alur: baris products dulu, lalu baris outlet_product_stock (urut product_id),
// supaya checkout, adjust, ubah produk, release, dan refund tidak saling deadlock.

/**
 * Pastikan baris stok (outlet, produk) ada (stok 0 bila baru), lalu kunci.
 * Mengembalikan Map<productId, stokSaatIni>. Panggil di dalam transaksi setelah baris produk dikunci.
 */
export const lockOutletStocks = async (merchantId, outletId, productIds, conn) => {
  const ids = [...new Set(productIds)].sort();
  if (!ids.length) return new Map();
  for (const productId of ids) {
    try {
      await exec(
        conn,
        `INSERT INTO outlet_product_stock (id, merchant_id, outlet_id, product_id)
         SELECT :id, :merchantId, :outletId, :productId FROM dual
          WHERE NOT EXISTS (
            SELECT 1 FROM outlet_product_stock WHERE outlet_id = :outletId AND product_id = :productId)`,
        { id: randomUUID(), merchantId, outletId, productId },
      );
    } catch (err) {
      // Transaksi lain baru saja membuat baris yang sama; cukup pakai baris itu.
      if (!isUniqueViolation(err, 'UX_OPS_OUTLET_PRODUCT')) throw err;
    }
  }
  const { binds, sql } = inList(ids);
  const { rows } = await exec(
    conn,
    `SELECT product_id, stock_current FROM outlet_product_stock
      WHERE outlet_id = :outletId AND product_id IN (${sql})
      ORDER BY product_id FOR UPDATE`,
    { outletId, ...binds },
  );
  return new Map(rows.map((r) => [r.PRODUCT_ID, Number(r.STOCK_CURRENT)]));
};

export const setOutletStock = async (outletId, productId, stockCurrent, conn) => {
  await exec(
    conn,
    `UPDATE outlet_product_stock SET stock_current = :stockCurrent, updated_at = ${NOW_UTC}
      WHERE outlet_id = :outletId AND product_id = :productId`,
    { outletId, productId, stockCurrent },
  );
};

/** Baca stok satu outlet tanpa lock (validasi keranjang). Produk tanpa baris = 0. */
export const findOutletStocks = async (outletId, productIds) => {
  if (!productIds.length) return new Map();
  const { binds, sql } = inList(productIds);
  const { rows } = await query(
    `SELECT product_id, stock_current FROM outlet_product_stock
      WHERE outlet_id = :outletId AND product_id IN (${sql})`,
    { outletId, ...binds },
  );
  return new Map(rows.map((r) => [r.PRODUCT_ID, Number(r.STOCK_CURRENT)]));
};

/** Kunci semua baris stok > 0 milik produk (dipakai saat produk diubah menjadi tanpa stok). */
export const lockPositiveOutletStocksOfProduct = async (productId, conn) => {
  const { rows } = await exec(
    conn,
    `SELECT outlet_id, stock_current FROM outlet_product_stock
      WHERE product_id = :productId AND stock_current > 0
      ORDER BY outlet_id FOR UPDATE`,
    { productId },
  );
  return rows.map((r) => ({ outletId: r.OUTLET_ID, stockCurrent: Number(r.STOCK_CURRENT) }));
};

export const deleteOutletStocksOfProduct = async (productId, conn) => {
  await exec(conn, 'DELETE FROM outlet_product_stock WHERE product_id = :productId', { productId });
};

/** Stok produk di outlet pemiliknya (katalog per outlet, PRD-11); satu baris. */
export const listProductOutletStocks = async (productId) => {
  const { rows } = await query(
    `SELECT o.id, o.code, o.name, o.status, NVL(s.stock_current, 0) AS stock_current
       FROM products p
       JOIN outlets o ON o.id = p.outlet_id
       LEFT JOIN outlet_product_stock s ON s.outlet_id = o.id AND s.product_id = p.id
      WHERE p.id = :productId`,
    { productId },
  );
  return rows.map((r) => ({
    outlet: { id: r.ID, code: r.CODE, name: r.NAME, status: r.STATUS },
    stockCurrent: Number(r.STOCK_CURRENT),
  }));
};

export const findOutletSummary = async (outletId) => {
  const { rows } = await query('SELECT id, code, name FROM outlets WHERE id = :outletId', { outletId });
  return rows[0] ? { id: rows[0].ID, code: rows[0].CODE, name: rows[0].NAME } : null;
};

export const deleteProduct = async (merchantId, productId, conn) => {
  const { rowsAffected } = await exec(
    conn,
    `DELETE FROM products WHERE merchant_id = :merchantId AND id = :productId`,
    { merchantId, productId },
  );
  return rowsAffected === 1;
};

/** Produk pernah masuk order (BC-25). Produk tanpa batas stok tidak punya riwayat stok, jadi order_items acuannya. */
export const hasOrderItems = async (productId, conn) => {
  const { rows } = await exec(conn, 'SELECT 1 FROM order_items WHERE product_id = :productId FETCH FIRST 1 ROWS ONLY', {
    productId,
  });
  return rows.length > 0;
};

export const countStockHistory = async (productId, conn) => {
  const { rows } = await exec(conn, 'SELECT COUNT(*) AS n FROM stock_history WHERE product_id = :productId', {
    productId,
  });
  return Number(rows[0].N);
};

export const listProductImages = async (productId, conn) => {
  const { rows } = await exec(
    conn,
    `SELECT id, product_id, file_key, url, sort_order FROM product_images
     WHERE product_id = :productId ORDER BY sort_order, id`,
    { productId },
  );
  return rows.map(toImageRow);
};

export const listProductImagesForProducts = async (productIds) => {
  if (!productIds.length) return [];
  const binds = {};
  const placeholders = productIds.map((id, i) => {
    binds[`id${i}`] = id;
    return `:id${i}`;
  });
  const { rows } = await query(
    `SELECT id, product_id, file_key, url, sort_order FROM product_images
     WHERE product_id IN (${placeholders.join(', ')}) ORDER BY product_id, sort_order, id`,
    binds,
  );
  return rows.map(toImageRow);
};

export const findProductImage = async (productId, imageId, conn) => {
  const { rows } = await exec(
    conn,
    `SELECT id, product_id, file_key, url, sort_order FROM product_images
     WHERE product_id = :productId AND id = :imageId`,
    { productId, imageId },
  );
  return rows[0] ? toImageRow(rows[0]) : null;
};

export const countProductImages = async (productId, conn) => {
  const { rows } = await exec(conn, 'SELECT COUNT(*) AS n FROM product_images WHERE product_id = :productId', {
    productId,
  });
  return Number(rows[0].N);
};

export const insertProductImage = async ({ id, productId, fileKey, url, position }, conn) => {
  await exec(
    conn,
    `INSERT INTO product_images (id, product_id, file_key, url, sort_order)
     VALUES (:id, :productId, :fileKey, :url, :position)`,
    { id, productId, fileKey, url: url ?? null, position },
  );
};

export const deleteProductImage = async (productId, imageId, conn) => {
  const { rowsAffected } = await exec(
    conn,
    'DELETE FROM product_images WHERE product_id = :productId AND id = :imageId',
    { productId, imageId },
  );
  return rowsAffected === 1;
};

export const setProductImagePosition = async (imageId, position, conn) => {
  await exec(conn, 'UPDATE product_images SET sort_order = :position WHERE id = :imageId', { imageId, position });
};

export const insertStockHistory = async (
  { id, productId, merchantId, type, quantity, stockBefore, stockAfter, actor, note, orderId = null, outletId = null },
  conn,
) => {
  await exec(
    conn,
    `INSERT INTO stock_history
       (id, product_id, merchant_id, movement_type, quantity, stock_before, stock_after, actor, note, order_id, outlet_id)
     VALUES (:id, :productId, :merchantId, :type, :quantity, :stockBefore, :stockAfter, :actor, :note, :orderId, :outletId)`,
    { id, productId, merchantId, type, quantity, stockBefore, stockAfter, actor, note: note ?? null, orderId, outletId },
  );
};

export const listStockHistory = async ({ merchantId, productId, outletId, offset, limit }) => {
  const where = `h.merchant_id = :merchantId AND h.product_id = :productId${outletId ? ' AND h.outlet_id = :outletId' : ''}`;
  const binds = { merchantId, productId, ...(outletId ? { outletId } : {}) };
  const [{ rows }, count] = await Promise.all([
    query(
      `SELECT h.id, h.movement_type, h.quantity, h.stock_before, h.stock_after, h.actor, u.name AS actor_name, h.note, h.order_id,
              h.outlet_id, o.code AS outlet_code, o.name AS outlet_name,
              ${isoUtc('h.created_at')} AS created_at
       FROM stock_history h LEFT JOIN outlets o ON o.id = h.outlet_id LEFT JOIN users u ON u.id = h.actor
       WHERE ${where}
       ORDER BY h.created_at DESC, h.id DESC OFFSET :offset ROWS FETCH NEXT :limit ROWS ONLY`,
      { ...binds, offset, limit },
    ),
    query(`SELECT COUNT(*) AS n FROM stock_history h WHERE ${where}`, binds),
  ]);
  return {
    items: rows.map((r) => ({
      id: r.ID,
      type: r.MOVEMENT_TYPE,
      quantity: r.QUANTITY,
      stockBefore: r.STOCK_BEFORE,
      stockAfter: r.STOCK_AFTER,
      actor: r.ACTOR,
      actorName: r.ACTOR_NAME ?? null,
      note: r.NOTE,
      orderId: r.ORDER_ID,
      outletId: r.OUTLET_ID ?? null,
      outletCode: r.OUTLET_CODE ?? null,
      outletName: r.OUTLET_NAME ?? null,
      createdAt: r.CREATED_AT,
    })),
    total: Number(count.rows[0].N),
  };
};

/**
 * Produk yang stoknya ≤ ambang minimum, di outlet pemilik produk (katalog per outlet, PRD-11).
 * Tanpa outletId: produk pada outlet AKTIF; dengan outletId: hanya produk outlet itu (boleh nonaktif).
 */
export const listLowStock = async (merchantId, outletId = null) => {
  const { rows } = await query(
    `SELECT p.id, p.name, NVL(s.stock_current, 0) AS stock_current, p.min_stock_threshold,
            o.id AS outlet_id, o.code AS outlet_code, o.name AS outlet_name
       FROM products p
       JOIN outlets o ON o.id = p.outlet_id
       LEFT JOIN outlet_product_stock s ON s.product_id = p.id AND s.outlet_id = o.id
      WHERE p.merchant_id = :merchantId AND p.unlimited_stock = 0 AND p.product_type = 'SINGLE'
        AND p.active = 1 AND (NVL(s.stock_current, 0) = 0 OR NVL(s.stock_current, 0) <= p.min_stock_threshold)
        AND ${outletId ? 'o.id = :outletId' : "o.status = 'ACTIVE'"}
      ORDER BY NVL(s.stock_current, 0), LOWER(p.name), p.id, o.code`,
    { merchantId, ...(outletId ? { outletId } : {}) },
  );
  return rows.map((r) => ({
    productId: r.ID,
    name: r.NAME,
    stockCurrent: r.STOCK_CURRENT,
    minStockThreshold: r.MIN_STOCK_THRESHOLD,
    outletId: r.OUTLET_ID,
    outletCode: r.OUTLET_CODE,
    outletName: r.OUTLET_NAME,
  }));
};

export const listCashiers = async (merchantId, outletId = null) => {
  const outletFilter = outletId ? 'AND u.outlet_id = :outletId' : '';
  const { rows } = await query(
    `SELECT u.id, u.merchant_id, u.name, u.username, u.is_active, u.outlet_id,
            o.code AS outlet_code, o.name AS outlet_name, o.status AS outlet_status,
            ${isoUtc('u.last_login_at')} AS last_login_at, ${isoUtc('u.created_at')} AS created_at
     FROM users u LEFT JOIN outlets o ON o.id = u.outlet_id
     WHERE u.merchant_id = :merchantId AND u.role = 'CASHIER' ${outletFilter}
     ORDER BY LOWER(u.name), u.id`,
    { merchantId, ...(outletId ? { outletId } : {}) },
  );
  return rows.map(toCashierRow);
};

export const findCashier = async (merchantId, cashierId, conn, { forUpdate = false } = {}) => {
  if (forUpdate) {
    const { rows } = await exec(
      conn,
      `SELECT id FROM users WHERE merchant_id = :merchantId AND id = :cashierId AND role = 'CASHIER' FOR UPDATE`,
      { merchantId, cashierId },
    );
    if (!rows[0]) return null;
  }
  const { rows } = await exec(
    conn,
    `SELECT u.id, u.merchant_id, u.name, u.username, u.is_active, u.outlet_id,
            o.code AS outlet_code, o.name AS outlet_name, o.status AS outlet_status,
            ${isoUtc('u.last_login_at')} AS last_login_at, ${isoUtc('u.created_at')} AS created_at
     FROM users u LEFT JOIN outlets o ON o.id = u.outlet_id
     WHERE u.merchant_id = :merchantId AND u.id = :cashierId AND u.role = 'CASHIER'`,
    { merchantId, cashierId },
  );
  return toCashierRow(rows[0]) ?? null;
};

export const usernameExists = async (username, conn) => {
  const { rows } = await exec(conn, "SELECT COUNT(*) AS n FROM users WHERE username = :username", { username });
  return Number(rows[0].N) > 0;
};

export const insertCashier = async ({ id, merchantId, outletId, name, username, passwordHash }, conn) => {
  await exec(
    conn,
    `INSERT INTO users (id, merchant_id, outlet_id, role, name, username, password_hash, is_verified, is_active, must_change_password)
     VALUES (:id, :merchantId, :outletId, 'CASHIER', :name, :username, :passwordHash, 1, 1, 1)`,
    { id, merchantId, outletId, name, username, passwordHash },
  );
};

export const updateCashier = async ({ merchantId, cashierId, name, outletId }, conn) => {
  const updates = [];
  const binds = { merchantId, cashierId };
  if (name !== undefined) {
    updates.push('name = :name');
    binds.name = name;
  }
  if (outletId !== undefined) {
    updates.push('outlet_id = :outletId');
    binds.outletId = outletId;
  }
  const { rowsAffected } = await exec(
    conn,
    `UPDATE users SET ${updates.join(', ')}, updated_at = ${NOW_UTC}
     WHERE merchant_id = :merchantId AND id = :cashierId AND role = 'CASHIER'`,
    binds,
  );
  return rowsAffected === 1;
};

export const updateCashierPassword = async ({ merchantId, cashierId, passwordHash }, conn) => {
  const { rowsAffected } = await exec(
    conn,
    `UPDATE users SET password_hash = :passwordHash, must_change_password = 1,
       failed_login_count = 0, locked_until = NULL, updated_at = ${NOW_UTC}
     WHERE merchant_id = :merchantId AND id = :cashierId AND role = 'CASHIER'`,
    { merchantId, cashierId, passwordHash },
  );
  return rowsAffected === 1;
};

export const setCashierActive = async ({ merchantId, cashierId, active }, conn) => {
  const { rowsAffected } = await exec(
    conn,
    `UPDATE users SET is_active = :active, updated_at = ${NOW_UTC}
     WHERE merchant_id = :merchantId AND id = :cashierId AND role = 'CASHIER'`,
    { merchantId, cashierId, active: active ? 1 : 0 },
  );
  return rowsAffected === 1;
};

export const listCashierIds = async (merchantId, conn, { activeOnly = false } = {}) => {
  const { rows } = await exec(
    conn,
    `SELECT id FROM users WHERE merchant_id = :merchantId AND role = 'CASHIER'${activeOnly ? ' AND is_active = 1' : ''}`,
    { merchantId },
  );
  return rows.map((r) => r.ID);
};

export const listCashierLoginHistory = async ({ merchantId, cashierId, offset, limit }) => {
  const where = `lh.user_id = :cashierId AND EXISTS (
    SELECT 1 FROM users u WHERE u.id = lh.user_id AND u.merchant_id = :merchantId AND u.role = 'CASHIER'
  )`;
  const binds = { merchantId, cashierId };
  const [{ rows }, count] = await Promise.all([
    query(
      `SELECT ${isoUtc('lh.logged_at')} AS logged_at_iso, lh.device, lh.ip
       FROM login_history lh WHERE ${where}
       ORDER BY lh.logged_at DESC, lh.id DESC OFFSET :offset ROWS FETCH NEXT :limit ROWS ONLY`,
      { ...binds, offset, limit },
    ),
    query(`SELECT COUNT(*) AS n FROM login_history lh WHERE ${where}`, binds),
  ]);
  return {
    items: rows.map((r) => ({ at: r.LOGGED_AT_ISO, device: r.DEVICE, ip: r.IP })),
    total: Number(count.rows[0].N),
  };
};

export const lockMerchant = async (merchantId, conn) => {
  const { rows } = await conn.execute('SELECT id, pos_active FROM merchants WHERE id = :merchantId FOR UPDATE', {
    merchantId,
  });
  return rows[0] ? { id: rows[0].ID, posActive: rows[0].POS_ACTIVE === 1 } : null;
};

export const hasPendingQrisOrders = async (merchantId, conn) => {
  const { rows } = await exec(
    conn,
    `SELECT COUNT(*) AS n FROM orders
     WHERE merchant_id = :merchantId AND status = 'PENDING' AND method = 'QRIS'`,
    { merchantId },
  );
  return Number(rows[0].N) > 0;
};

export const setPosActive = async (merchantId, active, conn) => {
  await exec(
    conn,
    `UPDATE merchants SET pos_active = :active, updated_at = ${NOW_UTC} WHERE id = :merchantId`,
    { merchantId, active: active ? 1 : 0 },
  );
};

export const deactivateCashiers = async (merchantId, conn) => {
  const ids = await listCashierIds(merchantId, conn, { activeOnly: true });
  if (ids.length) {
    await exec(
      conn,
      `UPDATE users SET is_active = 0, updated_at = ${NOW_UTC}
       WHERE merchant_id = :merchantId AND role = 'CASHIER' AND is_active = 1`,
      { merchantId },
    );
  }
  return ids;
};

// ---------------- Orders (M5) ----------------

/** Baca batch produk tanpa lock; untuk validasi keranjang read-only. Produk harus milik outlet transaksi. */
export const findProductsByIds = async (productIds, outletId) => {
  if (!productIds.length) return [];
  const binds = { outletId };
  const placeholders = productIds.map((id, i) => {
    binds[`id${i}`] = id;
    return `:id${i}`;
  });
  const { rows } = await query(
    `SELECT ${PRODUCT_COLUMNS} FROM products p
     WHERE p.outlet_id = :outletId AND p.id IN (${placeholders.join(', ')})`,
    binds,
  );
  return rows.map(toProductRow);
};

/** Lock batch produk dalam transaksi (urut id); stok outlet dikunci sesudahnya lewat lockOutletStocks. */
export const findProductsForCheckout = async (productIds, outletId, conn) => {
  if (!productIds.length) return [];
  const { binds, sql } = inList(productIds);
  const { rows } = await exec(
    conn,
    `SELECT ${PRODUCT_COLUMNS} FROM products p
     WHERE p.outlet_id = :outletId AND p.id IN (${sql})
     ORDER BY p.id
     FOR UPDATE OF p.id`,
    { outletId, ...binds },
  );
  return rows.map(toProductRow);
};

// ---------------- Salin / reset katalog per outlet (PRD-11) ----------------

/** Produk aktif satu outlet sebagai sumber salinan katalog. */
export const listActiveProductsForOutlet = async (outletId, conn) => {
  const { rows } = await exec(
    conn,
    `SELECT ${PRODUCT_COLUMNS} FROM products p WHERE p.outlet_id = :outletId AND p.active = 1 ORDER BY p.id`,
    { outletId },
  );
  return rows.map(toProductRow);
};

/** Semua produk satu outlet (dikunci) untuk proses reset. */
export const listProductsForOutlet = async (outletId, conn) => {
  const { rows } = await exec(
    conn,
    `SELECT id FROM products WHERE outlet_id = :outletId ORDER BY id FOR UPDATE`,
    { outletId },
  );
  return rows.map((r) => ({ id: r.ID }));
};

/** Nomor urut harian berikutnya untuk order_number TRX-YYYYMMDD-NNNN. */
export const nextOrderSeq = async (merchantId, prefix, conn) => {
  const { rows } = await exec(
    conn,
    `SELECT NVL(MAX(TO_NUMBER(SUBSTR(order_number, :prefixLen + 1))), 0) + 1 AS next_seq
     FROM orders WHERE merchant_id = :merchantId AND order_number LIKE :prefixPat`,
    { merchantId, prefixLen: prefix.length, prefixPat: `${prefix}%` },
  );
  return Number(rows[0].NEXT_SEQ);
};

export const insertOrder = async (
  { id, merchantId, outletId, cashierUserId, orderNumber, status, method, grossTotal, discount, netTotal,
    cashReceived, changeAmount, note, completedAt },
  conn,
) => {
  await exec(
    conn,
    `INSERT INTO orders
       (id, merchant_id, outlet_id, cashier_user_id, order_number, status, method, gross_total, discount, net_total,
        cash_received, change_amount, note, completed_at)
     VALUES
       (:id, :merchantId, :outletId, :cashierUserId, :orderNumber, :status, :method, :grossTotal, :discount, :netTotal,
        :cashReceived, :changeAmount, :note, ${completedAt ? utcParam('completedAt') : 'NULL'})`,
    {
      id, merchantId, outletId, cashierUserId: cashierUserId ?? null, orderNumber, status, method,
      grossTotal, discount, netTotal, cashReceived: cashReceived ?? null,
      changeAmount: changeAmount ?? null, note: note ?? null,
      ...(completedAt ? { completedAt: toUtcParam(completedAt) } : {}),
    },
  );
};

export const insertOrderItems = async (orderId, items, conn) => {
  for (const item of items) {
    await exec(
      conn,
      `INSERT INTO order_items
         (id, order_id, product_id, name, sell_price, cost_price, quantity, unit, line_total, item_type, parent_item_id, note)
       VALUES
         (:id, :orderId, :productId, :name, :sellPrice, :costPrice, :quantity, :unit, :lineTotal, :itemType, :parentItemId, :note)`,
      {
        id: item.id,
        orderId,
        productId: item.productId ?? null,
        name: item.name,
        sellPrice: item.sellPrice,
        costPrice: item.costPrice ?? null,
        quantity: item.quantity,
        unit: item.unit ?? null,
        lineTotal: item.lineTotal,
        itemType: item.itemType ?? 'SINGLE',
        parentItemId: item.parentItemId ?? null,
        note: item.note ?? null,
      },
    );
  }
};

export const setOrderPaymentId = async (orderId, paymentId, conn) => {
  await exec(conn, `UPDATE orders SET payment_id = :paymentId WHERE id = :orderId`, { orderId, paymentId });
};

const ORDER_COLS = `
  o.id, o.order_number, o.outlet_id, o.cashier_user_id, o.payment_id, o.status, o.method,
  o.gross_total, o.discount, o.net_total, o.cash_received, o.change_amount,
  o.note, o.refund_reason, o.refund_by,
  ${isoUtc('o.created_at')} AS created_at,
  ${isoUtc('o.completed_at')} AS completed_at,
  ${isoUtc('o.refunded_at')} AS refunded_at,
  u.name AS cashier_name,
  ot.code AS outlet_code, ot.name AS outlet_name,
  p.status AS payment_status,
  p.qr_mode AS payment_qr_mode, p.qr_string AS payment_qr_string,
  ${isoUtc('p.validity_period')} AS payment_validity`;

const toOrderRow = (r) =>
  r && {
    id: r.ID,
    orderNumber: r.ORDER_NUMBER,
    outletId: r.OUTLET_ID ?? null,
    outletCode: r.OUTLET_CODE ?? null,
    outletName: r.OUTLET_NAME ?? null,
    cashierUserId: r.CASHIER_USER_ID,
    paymentId: r.PAYMENT_ID,
    status: r.STATUS,
    method: r.METHOD,
    grossTotal: r.GROSS_TOTAL,
    discount: r.DISCOUNT,
    netTotal: r.NET_TOTAL,
    cashReceived: r.CASH_RECEIVED,
    changeAmount: r.CHANGE_AMOUNT,
    note: r.NOTE,
    refundReason: r.REFUND_REASON,
    createdAt: r.CREATED_AT,
    completedAt: r.COMPLETED_AT,
    refundedAt: r.REFUNDED_AT,
    cashierName: r.CASHIER_NAME,
    paymentStatus: r.PAYMENT_STATUS,
    paymentQrMode: r.PAYMENT_QR_MODE,
    paymentQrString: r.PAYMENT_QR_STRING,
    paymentValidityPeriod: r.PAYMENT_VALIDITY,
  };

const toOrderItemRow = (r) => ({
  id: r.ID,
  productId: r.PRODUCT_ID,
  name: r.NAME,
  sellPrice: r.SELL_PRICE,
  costPrice: r.COST_PRICE,
  quantity: r.QUANTITY,
  unit: r.UNIT,
  lineTotal: r.LINE_TOTAL,
  itemType: r.ITEM_TYPE ?? 'SINGLE',
  parentItemId: r.PARENT_ITEM_ID ?? null,
  note: r.NOTE ?? null,
});

export const findOrderById = async (orderId, merchantId, conn = null) => {
  const orderResult = await exec(
    conn,
    `SELECT ${ORDER_COLS}
     FROM orders o
     LEFT JOIN users u ON u.id = o.cashier_user_id
     LEFT JOIN outlets ot ON ot.id = o.outlet_id
     LEFT JOIN payments p ON p.id = o.payment_id
     WHERE o.id = :orderId AND o.merchant_id = :merchantId`,
    { orderId, merchantId },
  );
  const order = toOrderRow(orderResult.rows[0]);
  if (!order) return null;
  const itemsResult = await exec(
    conn,
    `SELECT id, product_id, name, sell_price, cost_price, quantity, unit, line_total, item_type, parent_item_id, note
     FROM order_items WHERE order_id = :orderId ORDER BY id`,
    { orderId },
  );
  return { order, items: itemsResult.rows.map(toOrderItemRow) };
};

export const listOrders = async ({ merchantId, cashierId, outletId, status, method, fromIso, toIso, offset, limit }) => {
  const clauses = ['o.merchant_id = :merchantId'];
  const binds = { merchantId };
  if (cashierId) { clauses.push('o.cashier_user_id = :cashierId'); binds.cashierId = cashierId; }
  if (outletId) { clauses.push('o.outlet_id = :outletId'); binds.outletId = outletId; }
  if (status) { clauses.push('o.status = :status'); binds.status = status; }
  if (method) { clauses.push('o.method = :method'); binds.method = method; }
  if (fromIso) { clauses.push(`o.created_at >= ${utcParam('fromIso')}`); binds.fromIso = toUtcParam(fromIso); }
  if (toIso) { clauses.push(`o.created_at < ${utcParam('toIso')}`); binds.toIso = toUtcParam(toIso); }
  const where = clauses.join(' AND ');
  const [{ rows }, count] = await Promise.all([
    query(
      `SELECT o.id, o.order_number, o.outlet_id, ot.code AS outlet_code, ot.name AS outlet_name,
              o.status, o.method, o.net_total,
              ${isoUtc('o.created_at')} AS created_at, u.name AS cashier_name
       FROM orders o LEFT JOIN users u ON u.id = o.cashier_user_id
       LEFT JOIN outlets ot ON ot.id = o.outlet_id
       WHERE ${where}
       ORDER BY o.created_at DESC, o.id DESC OFFSET :offset ROWS FETCH NEXT :limit ROWS ONLY`,
      { ...binds, offset, limit },
    ),
    query(`SELECT COUNT(*) AS n FROM orders o WHERE ${where}`, binds),
  ]);
  return {
    items: rows.map((r) => ({
      id: r.ID,
      orderNumber: r.ORDER_NUMBER,
      status: r.STATUS,
      method: r.METHOD,
      netTotal: r.NET_TOTAL,
      cashierName: r.CASHIER_NAME,
      createdAt: r.CREATED_AT,
      outletId: r.OUTLET_ID ?? null,
      outletCode: r.OUTLET_CODE ?? null,
      outletName: r.OUTLET_NAME ?? null,
    })),
    total: Number(count.rows[0].N),
  };
};

/** Ubah status order. `fromStatus` = transisi bersyarat (cegah request ganda); true bila baris berubah. */
export const updateOrderStatus = async (orderId, { status, fromStatus, refundReason, refundBy, refundedAt }, conn) => {
  const setClauses = ['status = :status'];
  const binds = { orderId, status, ...(fromStatus ? { fromStatus } : {}) };
  if (refundReason != null) { setClauses.push('refund_reason = :refundReason'); binds.refundReason = refundReason; }
  if (refundBy != null) { setClauses.push('refund_by = :refundBy'); binds.refundBy = refundBy; }
  if (refundedAt != null) {
    setClauses.push(`refunded_at = ${utcParam('refundedAt')}`);
    binds.refundedAt = toUtcParam(refundedAt);
  }
  const { rowsAffected } = await exec(
    conn,
    `UPDATE orders SET ${setClauses.join(', ')} WHERE id = :orderId${fromStatus ? ' AND status = :fromStatus' : ''}`,
    binds,
  );
  return rowsAffected === 1;
};

/**
 * Kembalikan stok item order ke outlet tempat order dibuat (order lama tanpa outlet → outlet utama).
 * Dipakai REFUND (order PAID) dan RELEASE (reservasi QRIS dilepas). Produk tanpa stok dilewati.
 */
const restoreOrderStock = async (orderId, type, actor, note, conn) => {
  const { rows } = await exec(
    conn,
    `SELECT oi.product_id, oi.quantity, o.merchant_id,
            NVL(o.outlet_id, (SELECT ot.id FROM outlets ot
                               WHERE ot.merchant_id = o.merchant_id AND ot.is_primary = 1)) AS outlet_id
       FROM order_items oi
       JOIN orders o ON o.id = oi.order_id
      WHERE oi.order_id = :orderId AND oi.product_id IS NOT NULL AND oi.item_type <> 'BUNDLE'`,
    { orderId },
  );
  if (!rows.length || !rows[0].OUTLET_ID) return;
  const merchantId = rows[0].MERCHANT_ID;
  const outletId = rows[0].OUTLET_ID;
  const qtyMap = new Map();
  for (const r of rows) qtyMap.set(r.PRODUCT_ID, (qtyMap.get(r.PRODUCT_ID) ?? 0) + Number(r.QUANTITY));

  const { binds, sql } = inList([...qtyMap.keys()]);
  const { rows: productRows } = await exec(
    conn,
    `SELECT id, unlimited_stock FROM products WHERE id IN (${sql}) ORDER BY id FOR UPDATE`,
    binds,
  );
  const limitedIds = productRows.filter((r) => r.UNLIMITED_STOCK !== 1).map((r) => r.ID);
  const stocks = await lockOutletStocks(merchantId, outletId, limitedIds, conn);
  for (const productId of limitedIds) {
    const qty = qtyMap.get(productId);
    const stockBefore = stocks.get(productId);
    const stockAfter = stockBefore + qty;
    await setOutletStock(outletId, productId, stockAfter, conn);
    await insertStockHistory(
      { id: randomUUID(), productId, merchantId, type, quantity: qty, stockBefore, stockAfter, actor, note, orderId, outletId },
      conn,
    );
  }
};

/** Kembalikan stok order yang sudah PAID (REFUND movement). */
export const refundOrderStock = (orderId, actor, note, conn) => restoreOrderStock(orderId, 'REFUND', actor, note, conn);

/**
 * Penjualan per paket dan rincian per produk SINGLE (satuan vs lewat paket) untuk order PAID (PRD-12, BC-56).
 * `dateColumn` = kolom waktu order pembatas rentang: laporan POS memakai completed_at, rekap bulanan created_at.
 */
export const getProductSales = async (merchantId, { fromIso, toIso, outletId = null, dateColumn = 'completed_at' }) => {
  const column = dateColumn === 'created_at' ? 'o.created_at' : 'o.completed_at';
  const where = `o.merchant_id = :merchantId AND o.status = 'PAID'
    AND ${column} >= ${utcParam('fromIso')} AND ${column} < ${utcParam('toIso')}${outletId ? ' AND o.outlet_id = :outletId' : ''}`;
  const binds = { merchantId, fromIso: toUtcParam(fromIso), toIso: toUtcParam(toIso), ...(outletId ? { outletId } : {}) };
  const [bundles, products] = await Promise.all([
    query(
      `SELECT oi.product_id, MAX(oi.name) AS name, ot.id AS outlet_id, ot.code AS outlet_code, ot.name AS outlet_name,
              SUM(oi.quantity) AS qty, SUM(oi.line_total) AS total
         FROM order_items oi
         JOIN orders o ON o.id = oi.order_id
         LEFT JOIN outlets ot ON ot.id = o.outlet_id
        WHERE ${where} AND oi.item_type = 'BUNDLE'
        GROUP BY oi.product_id, ot.id, ot.code, ot.name
        ORDER BY qty DESC, name`,
      binds,
    ),
    query(
      `SELECT oi.product_id, MAX(oi.name) AS name, ot.id AS outlet_id, ot.code AS outlet_code, ot.name AS outlet_name,
              SUM(oi.quantity) AS qty,
              SUM(CASE WHEN oi.item_type = 'COMPONENT' THEN 0 ELSE oi.quantity END) AS single_qty,
              SUM(CASE WHEN oi.item_type = 'COMPONENT' THEN oi.quantity ELSE 0 END) AS bundle_qty,
              SUM(oi.line_total) AS total,
              CASE WHEN COUNT(*) = COUNT(oi.cost_price) THEN SUM(oi.cost_price * oi.quantity) END AS cost
         FROM order_items oi
         JOIN orders o ON o.id = oi.order_id
         LEFT JOIN outlets ot ON ot.id = o.outlet_id
        WHERE ${where} AND oi.item_type <> 'BUNDLE' AND oi.product_id IS NOT NULL
        GROUP BY oi.product_id, ot.id, ot.code, ot.name
        ORDER BY qty DESC, name`,
      binds,
    ),
  ]);
  const outletOf = (r) => (r.OUTLET_ID ? { id: r.OUTLET_ID, code: r.OUTLET_CODE, name: r.OUTLET_NAME } : null);
  return {
    bundleSales: bundles.rows.map((r) => ({
      productId: r.PRODUCT_ID,
      name: r.NAME,
      outlet: outletOf(r),
      quantity: Number(r.QTY),
      total: Number(r.TOTAL),
    })),
    productBreakdown: products.rows.map((r) => ({
      productId: r.PRODUCT_ID,
      name: r.NAME,
      outlet: outletOf(r),
      quantity: Number(r.QTY),
      singleQuantity: Number(r.SINGLE_QTY),
      bundleQuantity: Number(r.BUNDLE_QTY),
      total: Number(r.TOTAL),
      cost: r.COST == null ? null : Number(r.COST),
    })),
  };
};

/** Laporan penjualan agregat untuk rentang tanggal. */
export const getSalesReport = async (merchantId, fromIso, toIso, outletId = null) => {
  const rangeFilter = `o.merchant_id = :merchantId AND o.completed_at >= ${utcParam('fromIso')} AND o.completed_at < ${utcParam('toIso')}${outletId ? ' AND o.outlet_id = :outletId' : ''}`;
  const binds = { merchantId, fromIso: toUtcParam(fromIso), toIso: toUtcParam(toIso) };
  if (outletId) binds.outletId = outletId;

  const [agg, topRows, profitRow, extRow, byOutletRows, outletRows, productSales] = await Promise.all([
    query(
      `SELECT
         NVL(SUM(CASE WHEN o.status = 'PAID' THEN o.gross_total ELSE 0 END), 0) AS gross_sales,
         NVL(SUM(CASE WHEN o.status = 'PAID' THEN o.discount ELSE 0 END), 0) AS total_discount,
         NVL(SUM(CASE WHEN o.status = 'PAID' THEN o.net_total ELSE 0 END), 0) AS net_sales,
         NVL(SUM(CASE WHEN o.status = 'REFUNDED' THEN o.net_total ELSE 0 END), 0) AS refund_total,
         NVL(COUNT(CASE WHEN o.status = 'PAID' THEN 1 END), 0) AS tx_count,
         NVL(SUM(CASE WHEN o.status = 'PAID' AND o.method = 'CASH' THEN o.net_total ELSE 0 END), 0) AS cash_total,
         NVL(SUM(CASE WHEN o.status = 'PAID' AND o.method = 'QRIS' THEN o.net_total ELSE 0 END), 0) AS qris_total
       FROM orders o WHERE ${rangeFilter}`,
      binds,
    ),
    query(
      // Produk satuan + komponen paket (PRD-12); baris paket dikecualikan agar tidak terhitung ganda.
      `SELECT oi.product_id, oi.name, SUM(oi.quantity) AS qty, SUM(oi.line_total) AS total,
              SUM(CASE WHEN oi.item_type = 'COMPONENT' THEN oi.quantity ELSE 0 END) AS bundle_qty
       FROM order_items oi
       JOIN orders o ON o.id = oi.order_id
       WHERE ${rangeFilter} AND o.status = 'PAID' AND oi.product_id IS NOT NULL AND oi.item_type <> 'BUNDLE'
       GROUP BY oi.product_id, oi.name
       ORDER BY qty DESC, oi.name
       FETCH FIRST 5 ROWS ONLY`,
      binds,
    ),
    query(
      `SELECT
         NVL(SUM(oi.cost_price * oi.quantity), 0) AS total_cost,
         COUNT(CASE WHEN oi.cost_price IS NOT NULL THEN 1 END) AS cost_count
       FROM order_items oi
       JOIN orders o ON o.id = oi.order_id
       WHERE ${rangeFilter} AND o.status = 'PAID' AND oi.item_type <> 'BUNDLE'`,
      binds,
    ),
    query(
      `SELECT NVL(SUM(p.amount), 0) AS ext_total
       FROM payments p
       WHERE p.merchant_id = :merchantId AND p.source IN ('STATIC_QRIS', 'TERIMA_PEMBAYARAN')
         AND p.status = 'SUCCESS'
         AND p.created_at >= ${utcParam('fromIso')} AND p.created_at < ${utcParam('toIso')}
         ${outletId ? 'AND p.outlet_id = :outletId' : ''}`,
      binds,
    ),
    outletId
      ? Promise.resolve({ rows: [] })
      : query(
          `SELECT ot.id AS outlet_id, ot.code AS outlet_code, ot.name AS outlet_name,
                  NVL(SUM(CASE WHEN o.status = 'PAID' THEN o.net_total ELSE 0 END), 0) AS net_sales,
                  COUNT(CASE WHEN o.status = 'PAID' THEN 1 END) AS tx_count
           FROM outlets ot
           LEFT JOIN orders o ON o.outlet_id = ot.id
             AND o.merchant_id = :merchantId
             AND o.completed_at >= ${utcParam('fromIso')} AND o.completed_at < ${utcParam('toIso')}
           WHERE ot.merchant_id = :merchantId
           GROUP BY ot.id, ot.code, ot.name
           ORDER BY ot.code`,
          binds,
        ),
    outletId
      ? query('SELECT id, code, name FROM outlets WHERE id = :outletId AND merchant_id = :merchantId', { merchantId, outletId })
      : Promise.resolve({ rows: [] }),
    getProductSales(merchantId, { fromIso, toIso, outletId }),
  ]);

  const a = agg.rows[0];
  const cost = profitRow.rows[0];
  const netSales = Number(a.NET_SALES);
  const hasProfit = Number(cost.COST_COUNT) > 0;
  return {
    grossSales: Number(a.GROSS_SALES),
    discount: Number(a.TOTAL_DISCOUNT),
    netSales,
    refundTotal: Number(a.REFUND_TOTAL),
    transactionCount: Number(a.TX_COUNT),
    cashTotal: Number(a.CASH_TOTAL),
    qrisTotal: Number(a.QRIS_TOTAL),
    externalQrisTotal: Number(extRow.rows[0].EXT_TOTAL),
    topProducts: topRows.rows.map((r) => ({
      productId: r.PRODUCT_ID,
      name: r.NAME,
      quantity: Number(r.QTY),
      bundleQuantity: Number(r.BUNDLE_QTY),
      total: Number(r.TOTAL),
    })),
    ...productSales,
    grossProfit: hasProfit ? netSales - Number(cost.TOTAL_COST) : null,
    outlet: outletRows.rows[0]
      ? { id: outletRows.rows[0].ID, code: outletRows.rows[0].CODE, name: outletRows.rows[0].NAME }
      : null,
    byOutlet: outletId
      ? null
      : byOutletRows.rows.map((r) => ({
          outlet: { id: r.OUTLET_ID, code: r.OUTLET_CODE, name: r.OUTLET_NAME },
          netSales: Number(r.NET_SALES),
          transactionCount: Number(r.TX_COUNT),
        })),
  };
};

/** Laporan penjualan per kasir untuk rentang tanggal. */
export const getCashierReport = async (merchantId, fromIso, toIso, outletId = null) => {
  const outletFilter = outletId ? 'AND o.outlet_id = :outletId' : '';
  const { rows } = await query(
    `SELECT
       o.cashier_user_id, u.name AS cashier_name, ot.id AS outlet_id,
       ot.code AS outlet_code, ot.name AS outlet_name,
       SUM(o.net_total) AS net_sales,
       COUNT(*) AS tx_count,
       NVL(SUM(CASE WHEN o.method = 'CASH' THEN o.net_total ELSE 0 END), 0) AS cash_total
     FROM orders o
     LEFT JOIN users u ON u.id = o.cashier_user_id
     LEFT JOIN outlets ot ON ot.id = o.outlet_id
     WHERE o.merchant_id = :merchantId AND o.status = 'PAID'
       AND o.completed_at >= ${utcParam('fromIso')} AND o.completed_at < ${utcParam('toIso')}
       ${outletFilter}
     GROUP BY o.cashier_user_id, u.name, ot.id, ot.code, ot.name
     ORDER BY net_sales DESC`,
    { merchantId, fromIso: toUtcParam(fromIso), toIso: toUtcParam(toIso), ...(outletId ? { outletId } : {}) },
  );
  return rows.map((r) => ({
    cashierId: r.CASHIER_USER_ID ?? null,
    cashierName: r.CASHIER_NAME ?? null,
    netSales: Number(r.NET_SALES),
    transactionCount: Number(r.TX_COUNT),
    cashTotal: Number(r.CASH_TOTAL),
    outlet: r.OUTLET_ID ? { id: r.OUTLET_ID, code: r.OUTLET_CODE, name: r.OUTLET_NAME } : null,
  }));
};

/** Lepas reservasi stok order POS (SALE → RELEASE) saat order CANCELLED/EXPIRED via webhook/job. */
export const releaseOrderStock = (orderId, conn) => restoreOrderStock(orderId, 'RELEASE', 'SYSTEM', null, conn);
