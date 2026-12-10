import { query } from '../../lib/oracle.js';
import { exec, isoUtc, NOW_UTC } from '../../utils/sql.js';

const CATEGORY_COLUMNS = `c.id, c.merchant_id, c.name, ${isoUtc('c.created_at')} AS created_at`;
const PRODUCT_COLUMNS = `
  p.id, p.merchant_id, p.category_id, p.name, p.sku, p.sell_price, p.cost_price, p.unit, p.description,
  p.active, p.stock_current, p.unlimited_stock, p.min_stock_threshold, p.ever_sold,
  ${isoUtc('p.created_at')} AS created_at, ${isoUtc('p.updated_at')} AS updated_at`;

const toCategoryRow = (r) =>
  r && {
    id: r.ID,
    merchantId: r.MERCHANT_ID,
    name: r.NAME,
    productCount: r.PRODUCT_COUNT,
    createdAt: r.CREATED_AT,
  };

const toProductRow = (r) =>
  r && {
    id: r.ID,
    merchantId: r.MERCHANT_ID,
    categoryId: r.CATEGORY_ID,
    name: r.NAME,
    sku: r.SKU,
    sellPrice: r.SELL_PRICE,
    costPrice: r.COST_PRICE,
    unit: r.UNIT,
    description: r.DESCRIPTION,
    active: r.ACTIVE === 1,
    stockCurrent: r.STOCK_CURRENT,
    unlimitedStock: r.UNLIMITED_STOCK === 1,
    minStockThreshold: r.MIN_STOCK_THRESHOLD,
    everSold: r.EVER_SOLD === 1,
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
  };

const CATEGORY_FROM = `FROM categories c
  WHERE c.merchant_id = :merchantId`;

export const listCategories = async (merchantId) => {
  const { rows } = await query(
    `SELECT ${CATEGORY_COLUMNS},
       (SELECT COUNT(*) FROM products p WHERE p.category_id = c.id) AS product_count
     ${CATEGORY_FROM} ORDER BY LOWER(c.name), c.id`,
    { merchantId },
  );
  return rows.map(toCategoryRow);
};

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

export const insertCategory = async ({ id, merchantId, name }, conn) => {
  await exec(
    conn,
    `INSERT INTO categories (id, merchant_id, name) VALUES (:id, :merchantId, :name)`,
    { id, merchantId, name },
  );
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

const productFilters = ({ merchantId, search, categoryId, active }) => {
  const clauses = ['p.merchant_id = :merchantId'];
  const binds = { merchantId };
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
  return { where: clauses.join(' AND '), binds };
};

export const listProducts = async ({ merchantId, search, categoryId, active, offset, limit }) => {
  const { where, binds } = productFilters({ merchantId, search, categoryId, active });
  const [{ rows }, count] = await Promise.all([
    query(
      `SELECT ${PRODUCT_COLUMNS} FROM products p WHERE ${where}
       ORDER BY LOWER(p.name), p.id OFFSET :offset ROWS FETCH NEXT :limit ROWS ONLY`,
      { ...binds, offset, limit },
    ),
    query(`SELECT COUNT(*) AS n FROM products p WHERE ${where}`, binds),
  ]);
  return { items: rows.map(toProductRow), total: Number(count.rows[0].N) };
};

export const findProduct = async (merchantId, productId, conn, { forUpdate = false } = {}) => {
  const { rows } = await exec(
    conn,
    `SELECT ${PRODUCT_COLUMNS} FROM products p
     WHERE p.merchant_id = :merchantId AND p.id = :productId${forUpdate ? ' FOR UPDATE OF p.stock_current' : ''}`,
    { merchantId, productId },
  );
  return toProductRow(rows[0]) ?? null;
};

export const insertProduct = async (
  {
    id,
    merchantId,
    categoryId,
    name,
    sku,
    sellPrice,
    costPrice,
    unit,
    description,
    initialStock,
    unlimitedStock,
    minStockThreshold,
  },
  conn,
) => {
  await exec(
    conn,
    `INSERT INTO products
       (id, merchant_id, category_id, name, sku, sell_price, cost_price, unit, description, stock_current,
        unlimited_stock, min_stock_threshold)
     VALUES
       (:id, :merchantId, :categoryId, :name, :sku, :sellPrice, :costPrice, :unit, :description, :initialStock,
        :unlimitedStock, :minStockThreshold)`,
    {
      id,
      merchantId,
      categoryId,
      name,
      sku: sku || null,
      sellPrice,
      costPrice: costPrice ?? null,
      unit,
      description: description ?? null,
      initialStock,
      unlimitedStock: unlimitedStock ? 1 : 0,
      minStockThreshold: minStockThreshold ?? null,
    },
  );
};

export const updateProduct = async ({ merchantId, productId, ...product }, conn) => {
  const { rowsAffected } = await exec(
    conn,
    `UPDATE products SET category_id = :categoryId, name = :name, sku = :sku, sell_price = :sellPrice,
       cost_price = :costPrice, unit = :unit, description = :description, unlimited_stock = :unlimitedStock,
       min_stock_threshold = :minStockThreshold, stock_current = :stockCurrent, updated_at = ${NOW_UTC}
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
      stockCurrent: product.stockCurrent,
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

export const setStockCurrent = async (merchantId, productId, stockCurrent, conn) => {
  await exec(
    conn,
    `UPDATE products SET stock_current = :stockCurrent, updated_at = ${NOW_UTC}
     WHERE merchant_id = :merchantId AND id = :productId`,
    { merchantId, productId, stockCurrent },
  );
};

export const deleteProduct = async (merchantId, productId, conn) => {
  const { rowsAffected } = await exec(
    conn,
    `DELETE FROM products WHERE merchant_id = :merchantId AND id = :productId`,
    { merchantId, productId },
  );
  return rowsAffected === 1;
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
  { id, productId, merchantId, type, quantity, stockBefore, stockAfter, actor, note },
  conn,
) => {
  await exec(
    conn,
    `INSERT INTO stock_history
       (id, product_id, merchant_id, movement_type, quantity, stock_before, stock_after, actor, note)
     VALUES (:id, :productId, :merchantId, :type, :quantity, :stockBefore, :stockAfter, :actor, :note)`,
    { id, productId, merchantId, type, quantity, stockBefore, stockAfter, actor, note: note ?? null },
  );
};

export const listStockHistory = async ({ merchantId, productId, offset, limit }) => {
  const where = 'merchant_id = :merchantId AND product_id = :productId';
  const binds = { merchantId, productId };
  const [{ rows }, count] = await Promise.all([
    query(
      `SELECT id, movement_type, quantity, stock_before, stock_after, actor, note, order_id,
              ${isoUtc('created_at')} AS created_at
       FROM stock_history WHERE ${where}
       ORDER BY created_at DESC, id DESC OFFSET :offset ROWS FETCH NEXT :limit ROWS ONLY`,
      { ...binds, offset, limit },
    ),
    query(`SELECT COUNT(*) AS n FROM stock_history WHERE ${where}`, binds),
  ]);
  return {
    items: rows.map((r) => ({
      id: r.ID,
      type: r.MOVEMENT_TYPE,
      quantity: r.QUANTITY,
      stockBefore: r.STOCK_BEFORE,
      stockAfter: r.STOCK_AFTER,
      actor: r.ACTOR,
      note: r.NOTE,
      orderId: r.ORDER_ID,
      createdAt: r.CREATED_AT,
    })),
    total: Number(count.rows[0].N),
  };
};

export const listLowStock = async (merchantId) => {
  const { rows } = await query(
    `SELECT id, name, stock_current, min_stock_threshold FROM products
     WHERE merchant_id = :merchantId AND unlimited_stock = 0
       AND min_stock_threshold IS NOT NULL AND stock_current <= min_stock_threshold
     ORDER BY stock_current, LOWER(name), id`,
    { merchantId },
  );
  return rows.map((r) => ({
    productId: r.ID,
    name: r.NAME,
    stockCurrent: r.STOCK_CURRENT,
    minStockThreshold: r.MIN_STOCK_THRESHOLD,
  }));
};

export const listCashiers = async (merchantId) => {
  const { rows } = await query(
    `SELECT id, merchant_id, name, username, is_active, ${isoUtc('last_login_at')} AS last_login_at,
            ${isoUtc('created_at')} AS created_at
     FROM users WHERE merchant_id = :merchantId AND role = 'CASHIER'
     ORDER BY LOWER(name), id`,
    { merchantId },
  );
  return rows.map(toCashierRow);
};

export const findCashier = async (merchantId, cashierId, conn, { forUpdate = false } = {}) => {
  const { rows } = await exec(
    conn,
    `SELECT id, merchant_id, name, username, is_active, ${isoUtc('last_login_at')} AS last_login_at,
            ${isoUtc('created_at')} AS created_at
     FROM users WHERE merchant_id = :merchantId AND id = :cashierId AND role = 'CASHIER'${forUpdate ? ' FOR UPDATE' : ''}`,
    { merchantId, cashierId },
  );
  return toCashierRow(rows[0]) ?? null;
};

export const usernameExists = async (username, conn) => {
  const { rows } = await exec(conn, "SELECT COUNT(*) AS n FROM users WHERE username = :username", { username });
  return Number(rows[0].N) > 0;
};

export const insertCashier = async ({ id, merchantId, name, username, passwordHash }, conn) => {
  await exec(
    conn,
    `INSERT INTO users (id, merchant_id, role, name, username, password_hash, is_verified, is_active, must_change_password)
     VALUES (:id, :merchantId, 'CASHIER', :name, :username, :passwordHash, 1, 1, 1)`,
    { id, merchantId, name, username, passwordHash },
  );
};

export const updateCashierName = async ({ merchantId, cashierId, name }, conn) => {
  const { rowsAffected } = await exec(
    conn,
    `UPDATE users SET name = :name, updated_at = ${NOW_UTC}
     WHERE merchant_id = :merchantId AND id = :cashierId AND role = 'CASHIER'`,
    { merchantId, cashierId, name },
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
