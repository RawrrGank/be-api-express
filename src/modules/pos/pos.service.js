import { randomBytes, randomUUID } from 'node:crypto';
import path from 'node:path';
import { env } from '../../config/env.js';
import { ErrorCode, FieldErrorCode } from '../../constants/error-codes.js';
import { withTransaction } from '../../lib/oracle.js';
import { deleteFile, putFile, signedFileUrl } from '../../lib/storage.js';
import * as authService from '../auth/auth.service.js';
import * as merchantRepo from '../merchant/merchant.repository.js';
import { AppError } from '../../utils/app-error.js';
import { toOffset } from '../../utils/pagination.js';
import { hashPassword } from '../../utils/password.js';
import { isUniqueViolation } from '../../utils/sql.js';
import {
  toCashier,
  toCashierLoginHistoryItem,
  toCategory,
  toLowStockItem,
  toProduct,
  toProductImage,
  toStockHistoryItem,
} from './pos.mapper.js';
import * as repo from './pos.repository.js';
import { CsvRowError, parseProductCsv, parseProductCsvRow } from './pos.csv.js';

const notFound = (what) => AppError.notFound(`${what} tidak ditemukan`);
const productNotFound = () => notFound('Produk');
const categoryNotFound = () => notFound('Kategori');
const cashierNotFound = () => notFound('Kasir');

const categoryNameConflict = () =>
  AppError.conflict(ErrorCode.CATEGORY_NAME_ALREADY_USED, 'Nama kategori sudah digunakan');
const productConflict = (message) => AppError.conflict(ErrorCode.CONFLICT, message);
const skuConflict = () => AppError.conflict(ErrorCode.SKU_ALREADY_USED, 'SKU sudah digunakan merchant ini');

const merchantIdFrom = (user) => {
  if (!user.merchantId) throw AppError.forbidden('Merchant belum aktif', ErrorCode.MERCHANT_SUSPENDED);
  return user.merchantId;
};

const imageUrl = async (image) => {
  if (image.url) return image.url;
  if (env.storage.publicUrlProducts) {
    const base = env.storage.publicUrlProducts.replace(/\/$/, '');
    return `${base}/${image.fileKey.split('/').map(encodeURIComponent).join('/')}`;
  }
  return (await signedFileUrl({ bucket: env.storage.buckets.products, key: image.fileKey })).url;
};

const productView = async (product, images) =>
  toProduct(
    product,
    await Promise.all(images.map(async (image) => toProductImage(image, await imageUrl(image)))),
  );

const getProductView = async (merchantId, productId) => {
  const product = await repo.findProduct(merchantId, productId);
  if (!product) throw productNotFound();
  return productView(product, await repo.listProductImages(product.id));
};

// ---------------- POS feature ----------------

export const getPosStatus = async (user) => {
  const merchant = await merchantRepo.findMerchantById(merchantIdFrom(user));
  if (!merchant) throw notFound('Merchant');
  return { posActive: merchant.posActive };
};

export const setPosActive = async (user, active) => {
  const merchantId = merchantIdFrom(user);
  let revoked = [];
  await withTransaction(async (conn) => {
    const merchant = await repo.lockMerchant(merchantId, conn);
    if (!merchant) throw notFound('Merchant');
    if (!active && (await repo.hasPendingQrisOrders(merchantId, conn))) {
      throw productConflict('POS tidak dapat dinonaktifkan selama masih ada order QRIS PENDING');
    }
    if (merchant.posActive === active) {
      if (!active) {
        const cashierIds = await repo.deactivateCashiers(merchantId, conn);
        for (const cashierId of cashierIds) {
          revoked.push(...(await authService.revokeAllSessions(cashierId, undefined, conn)));
        }
      }
      return;
    }
    await repo.setPosActive(merchantId, active, conn);
    if (!active) {
      const cashierIds = await repo.deactivateCashiers(merchantId, conn);
      for (const cashierId of cashierIds) {
        revoked.push(...(await authService.revokeAllSessions(cashierId, undefined, conn)));
      }
    }
  });

  await authService.announceRevokedSessions(revoked);
  return { posActive: active };
};

// ---------------- Categories ----------------

export const listCategories = async (user) => (await repo.listCategories(merchantIdFrom(user))).map(toCategory);

export const createCategory = async (user, { name }) => {
  const merchantId = merchantIdFrom(user);
  const id = randomUUID();
  try {
    await withTransaction((conn) => repo.insertCategory({ id, merchantId, name }, conn));
  } catch (err) {
    if (isUniqueViolation(err, 'UX_CATEGORIES_MERCHANT_NAME')) throw categoryNameConflict();
    throw err;
  }
  return toCategory(await repo.findCategory(merchantId, id));
};

export const updateCategory = async (user, categoryId, { name }) => {
  const merchantId = merchantIdFrom(user);
  try {
    await withTransaction(async (conn) => {
      if (!(await repo.findCategory(merchantId, categoryId, conn, { forUpdate: true }))) throw categoryNotFound();
      await repo.updateCategory({ merchantId, categoryId, name }, conn);
    });
  } catch (err) {
    if (isUniqueViolation(err, 'UX_CATEGORIES_MERCHANT_NAME')) throw categoryNameConflict();
    throw err;
  }
  return toCategory(await repo.findCategory(merchantId, categoryId));
};

export const deleteCategory = async (user, categoryId) => {
  const merchantId = merchantIdFrom(user);
  await withTransaction(async (conn) => {
    const category = await repo.findCategory(merchantId, categoryId, conn, { forUpdate: true });
    if (!category) throw categoryNotFound();
    if ((await repo.countProductsInCategory(categoryId, conn)) > 0) {
      throw AppError.conflict(ErrorCode.CATEGORY_NOT_EMPTY, 'Kategori masih memiliki produk');
    }
    await repo.deleteCategory(merchantId, categoryId, conn);
  });
};

// ---------------- Product catalog ----------------

export const listProducts = async (user, query) => {
  const merchantId = merchantIdFrom(user);
  const { items, total } = await repo.listProducts({ merchantId, ...query, ...toOffset(query) });
  const images = await repo.listProductImagesForProducts(items.map((item) => item.id));
  const byProduct = new Map();
  for (const image of images) {
    const list = byProduct.get(image.productId) ?? [];
    list.push(image);
    byProduct.set(image.productId, list);
  }
  const products = await Promise.all(items.map((item) => productView(item, byProduct.get(item.id) ?? [])));
  return { items: products, pageInfo: { page: query.page, size: query.size, total } };
};

const ensureCategory = async (merchantId, categoryId, conn) => {
  if (!(await repo.findCategory(merchantId, categoryId, conn, { forUpdate: true }))) throw categoryNotFound();
};

const insertProduct = async (merchantId, values, actorId) => {
  const id = randomUUID();
  const unlimitedStock = values.unlimitedStock ?? false;
  const initialStock = unlimitedStock ? 0 : (values.initialStock ?? 0);
  await withTransaction(async (conn) => {
    await ensureCategory(merchantId, values.categoryId, conn);
    await repo.insertProduct({
      id,
      merchantId,
      ...values,
      unlimitedStock,
      initialStock,
      minStockThreshold: unlimitedStock ? null : values.minStockThreshold,
    }, conn);
    if (initialStock > 0) {
      await repo.insertStockHistory(
        {
          id: randomUUID(),
          productId: id,
          merchantId,
          type: 'IN',
          quantity: initialStock,
          stockBefore: 0,
          stockAfter: initialStock,
          actor: actorId,
          note: 'Stok awal',
        },
        conn,
      );
    }
  });
  return id;
};

const productUniqueError = (err) => {
  if (isUniqueViolation(err, 'UX_PRODUCTS_MERCHANT_SKU')) return skuConflict();
  if (isUniqueViolation(err, 'UX_PRODUCTS_MERCHANT_NAME')) {
    return productConflict('Nama produk sudah digunakan merchant ini');
  }
  return null;
};

export const createProduct = async (user, body) => {
  const merchantId = merchantIdFrom(user);
  try {
    const id = await insertProduct(merchantId, body, user.userId);
    return getProductView(merchantId, id);
  } catch (err) {
    const mapped = productUniqueError(err);
    if (mapped) throw mapped;
    throw err;
  }
};

export const getProduct = async (user, productId) => getProductView(merchantIdFrom(user), productId);

export const updateProduct = async (user, productId, body) => {
  const merchantId = merchantIdFrom(user);
  try {
    await withTransaction(async (conn) => {
      const current = await repo.findProduct(merchantId, productId, conn, { forUpdate: true });
      if (!current) throw productNotFound();
      const updated = {
        categoryId: body.categoryId ?? current.categoryId,
        name: body.name ?? current.name,
        sku: body.sku === undefined ? current.sku : body.sku,
        sellPrice: body.sellPrice ?? current.sellPrice,
        costPrice: body.costPrice === undefined ? current.costPrice : body.costPrice,
        unit: body.unit ?? current.unit,
        description: body.description === undefined ? current.description : body.description,
        unlimitedStock: body.unlimitedStock ?? current.unlimitedStock,
        minStockThreshold:
          (body.unlimitedStock ?? current.unlimitedStock)
            ? null
            : body.minStockThreshold === undefined
              ? current.minStockThreshold
              : body.minStockThreshold,
      };
      await ensureCategory(merchantId, updated.categoryId, conn);
      await repo.updateProduct(
        {
          merchantId,
          productId,
          ...updated,
          stockCurrent: updated.unlimitedStock ? 0 : current.stockCurrent,
        },
        conn,
      );
      if (updated.unlimitedStock && current.stockCurrent > 0) {
        await repo.insertStockHistory(
          {
            id: randomUUID(),
            productId,
            merchantId,
            type: 'ADJUSTMENT',
            quantity: -current.stockCurrent,
            stockBefore: current.stockCurrent,
            stockAfter: 0,
            actor: user.userId,
            note: 'Produk diubah menjadi tanpa stok',
          },
          conn,
        );
      }
    });
  } catch (err) {
    const mapped = productUniqueError(err);
    if (mapped) throw mapped;
    throw err;
  }
  return getProductView(merchantId, productId);
};

export const deleteProduct = async (user, productId) => {
  const merchantId = merchantIdFrom(user);
  let files = [];
  await withTransaction(async (conn) => {
    const product = await repo.findProduct(merchantId, productId, conn, { forUpdate: true });
    if (!product) throw productNotFound();
    if (product.everSold) {
      throw productConflict('Produk yang pernah terjual tidak dapat dihapus; nonaktifkan produk');
    }

    const historyCount = await repo.countStockHistory(productId, conn);
    if (historyCount > 0) {
      throw productConflict('Produk memiliki riwayat stok; nonaktifkan produk agar riwayat tetap tersimpan');
    }
    files = await repo.listProductImages(productId, conn);
    for (const image of files) await repo.deleteProductImage(productId, image.id, conn);
    await repo.deleteProduct(merchantId, productId, conn);
  });
  for (const image of files) await deleteFile({ bucket: env.storage.buckets.products, key: image.fileKey });
};

export const setProductStatus = async (user, productId, { active }) => {
  const merchantId = merchantIdFrom(user);
  await withTransaction(async (conn) => {
    if (!(await repo.findProduct(merchantId, productId, conn, { forUpdate: true }))) throw productNotFound();
    await repo.setProductStatus(merchantId, productId, active, conn);
  });
  return getProductView(merchantId, productId);
};

const sniffProductImage = (buffer) => {
  if (
    buffer?.length >= 24 &&
    buffer.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))
  ) {
    return { contentType: 'image/png', extension: 'png' };
  }
  if (buffer?.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { contentType: 'image/jpeg', extension: 'jpg' };
  }
  if (
    buffer?.length >= 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return { contentType: 'image/webp', extension: 'webp' };
  }
  return null;
};

const publicImageUrl = (fileKey) => {
  if (!env.storage.publicUrlProducts) return null;
  const base = env.storage.publicUrlProducts.replace(/\/$/, '');
  return `${base}/${fileKey.split('/').map(encodeURIComponent).join('/')}`;
};

export const uploadProductImage = async (user, productId, file) => {
  if (!file?.buffer) {
    throw AppError.validation([{ field: 'file', code: FieldErrorCode.REQUIRED, message: 'Berkas foto wajib diisi' }]);
  }
  const type = sniffProductImage(file.buffer);
  if (!type) throw new AppError(415, ErrorCode.UNSUPPORTED_FILE_TYPE, 'Format foto harus PNG, JPEG, atau WebP');

  const merchantId = merchantIdFrom(user);
  const id = randomUUID();
  const fileKey = `${merchantId}/${productId}/${id}.${type.extension}`;
  const url = publicImageUrl(fileKey);
  if (!(await repo.findProduct(merchantId, productId))) throw productNotFound();

  await putFile({ bucket: env.storage.buckets.products, key: fileKey, body: file.buffer, contentType: type.contentType });
  try {
    const image = await withTransaction(async (conn) => {
      if (!(await repo.findProduct(merchantId, productId, conn, { forUpdate: true }))) throw productNotFound();
      const count = await repo.countProductImages(productId, conn);
      if (count >= 3) {
        throw AppError.conflict(ErrorCode.PRODUCT_IMAGE_LIMIT, 'Maksimal tiga foto per produk');
      }
      const row = { id, productId, fileKey, url, position: count + 1 };
      await repo.insertProductImage(row, conn);
      return row;
    });
    return toProductImage(image, url ?? (await imageUrl(image)));
  } catch (err) {
    await deleteFile({ bucket: env.storage.buckets.products, key: fileKey });
    throw err;
  }
};

export const deleteProductImage = async (user, productId, imageId) => {
  const merchantId = merchantIdFrom(user);
  let image;
  await withTransaction(async (conn) => {
    if (!(await repo.findProduct(merchantId, productId, conn, { forUpdate: true }))) throw productNotFound();
    image = await repo.findProductImage(productId, imageId, conn);
    if (!image) throw notFound('Foto produk');
    await repo.deleteProductImage(productId, imageId, conn);
    const remaining = await repo.listProductImages(productId, conn);
    for (const [index, item] of remaining.entries()) {
      await repo.setProductImagePosition(item.id, index + 1, conn);
    }
  });
  await deleteFile({ bucket: env.storage.buckets.products, key: image.fileKey });
};

export const importProductsCsv = async (user, file) => {
  if (!file?.buffer) {
    throw AppError.validation([{ field: 'file', code: FieldErrorCode.REQUIRED, message: 'Berkas CSV wajib diisi' }]);
  }
  if (path.extname(file.originalname ?? '').toLowerCase() !== '.csv') {
    throw new AppError(415, ErrorCode.UNSUPPORTED_FILE_TYPE, 'Berkas harus berekstensi .csv');
  }
  if (file.buffer.includes(0)) {
    throw new AppError(415, ErrorCode.UNSUPPORTED_FILE_TYPE, 'Berkas CSV tidak boleh mengandung data biner');
  }

  let rows;
  try {
    rows = parseProductCsv(file.buffer.toString('utf8'));
  } catch (err) {
    throw AppError.validation([{ field: 'file', code: FieldErrorCode.INVALID_FORMAT, message: err.message }]);
  }

  const merchantId = merchantIdFrom(user);
  const errors = [];
  let imported = 0;
  for (const { row, values, error } of rows) {
    if (error) {
      errors.push({ row, message: error });
      continue;
    }
    try {
      const product = parseProductCsvRow(values);
      await insertProduct(merchantId, product, user.userId);
      imported += 1;
    } catch (err) {
      const mapped = productUniqueError(err) ?? err;
      if (mapped instanceof CsvRowError) {
        errors.push({ row, message: mapped.message });
        continue;
      }
      if (mapped instanceof AppError && [404, 409, 422].includes(mapped.status)) {
        errors.push({ row, message: mapped.message });
        continue;
      }
      throw mapped;
    }
  }
  return { imported, failed: errors.length, errors };
};

// ---------------- Stock ----------------

export const adjustStock = async (user, productId, { type, quantity, note }) => {
  const merchantId = merchantIdFrom(user);
  await withTransaction(async (conn) => {
    const product = await repo.findProduct(merchantId, productId, conn, { forUpdate: true });
    if (!product) throw productNotFound();
    if (product.unlimitedStock) {
      throw AppError.conflict(ErrorCode.CONFLICT, 'Stok tidak dapat diubah untuk produk tanpa stok');
    }
    const stockAfter = product.stockCurrent + quantity;
    if (!Number.isSafeInteger(stockAfter) || stockAfter < 0) {
      throw AppError.conflict(ErrorCode.INSUFFICIENT_STOCK, 'Stok tidak boleh kurang dari 0');
    }
    await repo.setStockCurrent(merchantId, productId, stockAfter, conn);
    await repo.insertStockHistory(
      {
        id: randomUUID(),
        productId,
        merchantId,
        type,
        quantity,
        stockBefore: product.stockCurrent,
        stockAfter,
        actor: user.userId,
        note: note ?? null,
      },
      conn,
    );
  });
  return getProductView(merchantId, productId);
};

export const getStockHistory = async (user, productId, query) => {
  const merchantId = merchantIdFrom(user);
  if (!(await repo.findProduct(merchantId, productId))) throw productNotFound();
  const { items, total } = await repo.listStockHistory({ merchantId, productId, ...query, ...toOffset(query) });
  return {
    items: items.map(toStockHistoryItem),
    pageInfo: { page: query.page, size: query.size, total },
  };
};

export const listLowStock = async (user) => (await repo.listLowStock(merchantIdFrom(user))).map(toLowStockItem);

// ---------------- Cashiers ----------------

const slug = (value) =>
  value
    .normalize('NFKD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '.')
    .replace(/^\.+|\.+$/g, '') || 'kasir';

export const cashierUsername = (merchantCode, name, suffix = 1) => {
  const tail = suffix === 1 ? '' : `.${suffix}`;
  const prefix = `${merchantCode.toLowerCase()}.`;
  const available = Math.max(1, 50 - prefix.length - tail.length);
  return `${prefix}${slug(name).slice(0, available).replace(/\.+$/g, '') || 'kasir'}${tail}`;
};

const initialPassword = () => `M${randomBytes(15).toString('base64url')}9`;

export const listCashiers = async (user) => (await repo.listCashiers(merchantIdFrom(user))).map(toCashier);

export const getCashier = async (user, cashierId) => {
  const cashier = await repo.findCashier(merchantIdFrom(user), cashierId);
  if (!cashier) throw cashierNotFound();
  return toCashier(cashier);
};

export const createCashier = async (user, { name }) => {
  const merchantId = merchantIdFrom(user);
  const merchant = await merchantRepo.findMerchantById(merchantId);
  if (!merchant) throw notFound('Merchant');
  if (!merchant.merchantCode) throw productConflict('Kode merchant belum tersedia untuk membuat username kasir');

  const password = initialPassword();
  const passwordHash = await hashPassword(password);
  let created;
  for (let suffix = 1; suffix <= 100; suffix += 1) {
    const id = randomUUID();
    const username = cashierUsername(merchant.merchantCode, name, suffix);
    try {
      created = await withTransaction(async (conn) => {
        if (await repo.usernameExists(username, conn)) return null;
        await repo.insertCashier({ id, merchantId, name, username, passwordHash }, conn);
        return repo.findCashier(merchantId, id, conn);
      });
    } catch (err) {
      if (isUniqueViolation(err, 'UX_USERS_USERNAME')) continue;
      throw err;
    }
    if (created) return { cashier: toCashier(created), initialPassword: password };
  }
  throw productConflict('Username kasir tidak dapat dibuat karena semua variasi sudah digunakan');
};

export const updateCashier = async (user, cashierId, { name }) => {
  const merchantId = merchantIdFrom(user);
  await withTransaction(async (conn) => {
    if (!(await repo.findCashier(merchantId, cashierId, conn, { forUpdate: true }))) throw cashierNotFound();
    await repo.updateCashierName({ merchantId, cashierId, name }, conn);
  });
  return getCashier(user, cashierId);
};

export const resetCashierPassword = async (user, cashierId) => {
  const merchantId = merchantIdFrom(user);
  const password = initialPassword();
  const passwordHash = await hashPassword(password);
  const revoked = await withTransaction(async (conn) => {
    if (!(await repo.findCashier(merchantId, cashierId, conn, { forUpdate: true }))) throw cashierNotFound();
    await repo.updateCashierPassword({ merchantId, cashierId, passwordHash }, conn);
    return authService.revokeAllSessions(cashierId, undefined, conn);
  });
  await authService.announceRevokedSessions(revoked);
  return { initialPassword: password };
};

export const setCashierStatus = async (user, cashierId, { active }) => {
  const merchantId = merchantIdFrom(user);
  const revoked = await withTransaction(async (conn) => {
    if (!(await repo.findCashier(merchantId, cashierId, conn, { forUpdate: true }))) throw cashierNotFound();
    await repo.setCashierActive({ merchantId, cashierId, active }, conn);
    return active ? [] : authService.revokeAllSessions(cashierId, undefined, conn);
  });
  await authService.announceRevokedSessions(revoked);
  return getCashier(user, cashierId);
};

export const getCashierLoginHistory = async (user, cashierId, query) => {
  const merchantId = merchantIdFrom(user);
  if (!(await repo.findCashier(merchantId, cashierId))) throw cashierNotFound();
  const { items, total } = await repo.listCashierLoginHistory({
    merchantId,
    cashierId,
    ...query,
    ...toOffset(query),
  });
  return {
    items: items.map(toCashierLoginHistoryItem),
    pageInfo: { page: query.page, size: query.size, total },
  };
};
