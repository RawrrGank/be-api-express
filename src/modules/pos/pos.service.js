import { randomBytes, randomUUID } from 'node:crypto';
import path from 'node:path';
import { env } from '../../config/env.js';
import { ErrorCode, FieldErrorCode } from '../../constants/error-codes.js';
import { NotificationType, ProductType, Role } from '../../constants/enums.js';
import { withTransaction } from '../../lib/oracle.js';
import { resolveOutletId } from '../../middlewares/auth.js';
import { deleteFile, putFile, signedFileUrl } from '../../lib/storage.js';
import * as authService from '../auth/auth.service.js';
import * as merchantRepo from '../merchant/merchant.repository.js';
import {
  assertCpmAvailable,
  cancelForOrder,
  chargeCpm,
  createCashForOrder,
  createCpmForOrder,
  createForOrder,
  findCpmByRequestId,
} from '../payments/payments.service.js';
import { AppError } from '../../utils/app-error.js';
import { earliestFilterDate, toJakartaIso, withinDaysWib } from '../../utils/datetime.js';
import { toOffset } from '../../utils/pagination.js';
import { hashPassword } from '../../utils/password.js';
import { isUniqueViolation, isValueTooLong } from '../../utils/sql.js';
import {
  toCashier,
  toCashierLoginHistoryItem,
  toCategory,
  toLowStockItem,
  toOrder,
  toOrderListItem,
  toProduct,
  toProductImage,
  toStockHistoryItem,
} from './pos.mapper.js';
import * as repo from './pos.repository.js';
import {
  allocateBundleRevenue,
  bundleStock,
  expandCartStock,
  isBundle,
  sameComposition,
  viaBundleNote,
} from './pos.bundle.js';
import { CsvRowError, parseProductCsv, parseProductCsvRow } from './pos.csv.js';
import { sendNotification } from '../notifications/notifications.service.js';

// Tanggal WIB format YYYYMMDD (untuk order number)
const todayWib = (d = new Date()) => toJakartaIso(d).slice(0, 10).replace(/-/g, '');

const notFound = (what) => AppError.notFound(`${what} tidak ditemukan`);
const productNotFound = () => notFound('Produk');
const categoryNotFound = () => notFound('Kategori');
const cashierNotFound = () => notFound('Kasir');

const categoryNameConflict = () =>
  AppError.conflict(ErrorCode.CATEGORY_NAME_ALREADY_USED, 'Nama kategori sudah digunakan');
const productConflict = (message) => AppError.conflict(ErrorCode.CONFLICT, message);
const skuConflict = () => AppError.conflict(ErrorCode.SKU_ALREADY_USED, 'SKU sudah digunakan outlet ini');

const merchantIdFrom = (user) => {
  if (!user.merchantId) throw AppError.forbidden('Merchant belum aktif', ErrorCode.MERCHANT_SUSPENDED);
  return user.merchantId;
};

// URL publik selalu dibentuk dari R2_PUBLIC_URL_PRODUCTS + file_key, jadi ganti domain cukup ubah env
// (kolom url lama, mis. r2.dev, ikut ter-override). Kolom url hanya fallback bila env kosong.
const publicImageUrl = (fileKey) => {
  if (!env.storage.publicUrlProducts) return null;
  const base = env.storage.publicUrlProducts.replace(/\/$/, '');
  return `${base}/${fileKey.split('/').map(encodeURIComponent).join('/')}`;
};

const imageUrl = async (image) =>
  publicImageUrl(image.fileKey) ??
  image.url ??
  (await signedFileUrl({ bucket: env.storage.buckets.products, key: image.fileKey })).url;

const productView = async (product, images, stock) =>
  toProduct(
    product,
    await Promise.all(images.map(async (image) => toProductImage(image, await imageUrl(image)))),
    stock,
  );

const isOwner = (user) => user.role === Role.OWNER;

/**
 * Outlet acuan stok untuk baca/kelola stok. CASHIER selalu outlet penempatannya; OWNER outlet pilihan
 * (kosong = outlet utama). Outlet nonaktif boleh (stoknya tetap ada); outlet merchant lain → 404.
 */
const stockOutletId = (user, requestedOutletId, conn = null) =>
  resolveOutletId(user, requestedOutletId ?? null, conn, { requireActive: false });

/** Detail produk; stok selalu dari outlet pemilik produk (katalog per outlet, PRD-11). */
const getProductView = async (user, productId) => {
  const merchantId = merchantIdFrom(user);
  const base = await repo.findProduct(merchantId, productId, null, { outletId: null });
  if (!base) throw productNotFound();
  // Kasir hanya melihat katalog outlet penempatannya (isolasi katalog per outlet, PRD-11).
  if (user.role === Role.CASHIER && base.outletId !== user.outletId) throw productNotFound();
  const outletId = base.outletId;
  const owner = isOwner(user);
  const [product, images, outletStocks, components] = await Promise.all([
    repo.findProduct(merchantId, productId, null, { outletId }),
    repo.listProductImages(productId),
    owner ? repo.listProductOutletStocks(productId) : null,
    isBundle(base) ? repo.listBundleComponents([productId]) : null,
  ]);
  return productView(product, images, {
    outletId,
    includeTotal: owner,
    outletStocks,
    components: components?.get(productId) ?? null,
  });
};

// ---------------- Paket produk / bundle (PRD-12) ----------------

const usedInBundleConflict = (bundles, action) =>
  AppError.conflict(
    ErrorCode.PRODUCT_USED_IN_BUNDLE,
    `Produk dipakai di paket ${bundles.map((b) => `"${b.name}"`).join(', ')}; ${action}`,
  );

/**
 * Validasi isi paket terhadap produk yang sudah DIKUNCI (BC-54): ada, milik outlet paket, SINGLE, dan aktif.
 * Galat per baris `components.<i>.productId` (422).
 */
const assertBundleComponents = (components, lockedProducts, outletId) => {
  const byId = new Map(lockedProducts.map((p) => [p.id, p]));
  const details = [];
  components.forEach(({ productId }, i) => {
    const product = byId.get(productId);
    const field = `components.${i}.productId`;
    if (!product || product.outletId !== outletId) {
      details.push({ field, code: FieldErrorCode.INVALID_VALUE, message: 'Produk tidak ditemukan di outlet paket ini' });
    } else if (isBundle(product)) {
      details.push({ field, code: FieldErrorCode.INVALID_VALUE, message: `"${product.name}" adalah paket; paket tidak boleh berisi paket lain` });
    } else if (!product.active) {
      details.push({ field, code: FieldErrorCode.INVALID_VALUE, message: `"${product.name}" tidak aktif` });
    }
  });
  if (details.length) throw AppError.validation(details);
};

/** Field stok & harga modal yang tidak berlaku untuk paket (BC-54) → 422 per field. */
const assertNoBundleStockFields = (body) => {
  const details = ['unlimitedStock', 'minStockThreshold', 'costPrice']
    .filter((field) => body[field] !== undefined)
    .map((field) => ({
      field,
      code: FieldErrorCode.NOT_ALLOWED,
      message: 'Tidak berlaku untuk paket; stok dan harga modal mengikuti komponen',
    }));
  if (details.length) throw AppError.validation(details);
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

export const listCategories = async (user, query = {}) =>
  (await repo.listCategories(await stockOutletId(user, query.outletId))).map(toCategory);

export const createCategory = async (user, { name, outletId: requestedOutletId }) => {
  const merchantId = merchantIdFrom(user);
  const outletId = await resolveOutletId(user, requestedOutletId);
  const id = randomUUID();
  try {
    await withTransaction((conn) => repo.insertCategory({ id, merchantId, outletId, name }, conn));
  } catch (err) {
    if (isUniqueViolation(err, 'UX_CATEGORIES_OUTLET_NAME')) throw categoryNameConflict();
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
    if (isUniqueViolation(err, 'UX_CATEGORIES_OUTLET_NAME')) throw categoryNameConflict();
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
  const outletId = await stockOutletId(user, query.outletId);
  const { items, total } = await repo.listProducts({ merchantId, ...query, outletId, ...toOffset(query) });
  const [images, components] = await Promise.all([
    repo.listProductImagesForProducts(items.map((item) => item.id)),
    repo.listBundleComponents(items.filter(isBundle).map((item) => item.id)),
  ]);
  const byProduct = new Map();
  for (const image of images) {
    const list = byProduct.get(image.productId) ?? [];
    list.push(image);
    byProduct.set(image.productId, list);
  }
  const stock = { outletId, includeTotal: isOwner(user) };
  const products = await Promise.all(
    items.map((item) => productView(item, byProduct.get(item.id) ?? [], { ...stock, components: components.get(item.id) ?? null })),
  );
  return { items: products, pageInfo: { page: query.page, size: query.size, total } };
};

/** Kategori wajib ada & milik outlet yang sama dengan produk (katalog per outlet, PRD-11). */
const ensureCategory = async (merchantId, categoryId, conn, outletId) => {
  const category = await repo.findCategory(merchantId, categoryId, conn, { forUpdate: true });
  if (!category || category.outletId !== outletId) throw categoryNotFound();
};

/**
 * Insert satu baris produk + stok awal (bila ada) di `outletId`, dalam transaksi luar `conn`. Dipakai tambah produk
 * (satu/beberapa outlet) dan impor CSV (selalu SINGLE). Paket (PRD-12): komponen dikunci & divalidasi milik outlet yang
 * sama, isi paket disimpan; paket tidak punya stok, batas minimum, maupun harga modal sendiri (BC-54).
 */
const insertProductRow = async (conn, { merchantId, outletId, actorId, components, ...values }) => {
  const id = randomUUID();
  const bundle = values.productType === ProductType.BUNDLE;
  const unlimitedStock = bundle ? false : (values.unlimitedStock ?? false);
  const initialStock = unlimitedStock || bundle ? 0 : (values.initialStock ?? 0);
  if (bundle) {
    // Kunci komponen (urut id) agar tidak dinonaktifkan/dihapus bersamaan dengan pembuatan paket.
    const locked = await repo.lockProducts(merchantId, components.map((c) => c.productId), conn);
    assertBundleComponents(components, locked, outletId);
  }
  await repo.insertProduct({
    id,
    merchantId,
    outletId,
    ...values,
    productType: bundle ? ProductType.BUNDLE : ProductType.SINGLE,
    unlimitedStock,
    costPrice: bundle ? null : values.costPrice,
    minStockThreshold: unlimitedStock || bundle ? null : values.minStockThreshold,
  }, conn);
  if (bundle) await repo.replaceBundleComponents(id, components, conn);
  if (initialStock > 0) {
    await repo.lockOutletStocks(merchantId, outletId, [id], conn);
    await repo.setOutletStock(outletId, id, initialStock, conn);
    await repo.insertStockHistory(
      { id: randomUUID(), productId: id, merchantId, type: 'IN', quantity: initialStock, stockBefore: 0, stockAfter: initialStock, actor: actorId, note: 'Stok awal', outletId },
      conn,
    );
  }
  return id;
};

/** SKU untuk produk yang SKU-nya dikosongkan (PRD-02). Acak; keunikan per outlet tetap dijaga UX_PRODUCTS_OUTLET_SKU. */
const autoSku = () => `SKU-${randomBytes(4).toString('hex').toUpperCase()}`;

/** Kategori outlet berdasarkan nama; buat bila belum ada (tambah produk ke beberapa outlet PRD-11, impor CSV PRD-09). */
const findOrCreateCategory = async (merchantId, outletId, name, conn, opts) => {
  const existing = await repo.findCategoryByName(outletId, name, conn, opts);
  if (existing) return existing.id;
  const id = randomUUID();
  try {
    await repo.insertCategory({ id, merchantId, outletId, name }, conn);
    return id;
  } catch (err) {
    if (isUniqueViolation(err, 'UX_CATEGORIES_OUTLET_NAME')) {
      const again = await repo.findCategoryByName(outletId, name, conn);
      if (again) return again.id;
    }
    throw err;
  }
};

/**
 * Satu baris impor CSV: produk di `outletId`, stok awal masuk ke outlet itu. Kategori lewat id atau nama; kategori baru dibuat
 * dalam transaksi yang sama, jadi baris yang gagal tidak meninggalkan kategori kosong.
 */
const insertImportedProduct = async (merchantId, { category, ...values }, actorId, outletId) =>
  withTransaction(async (conn) => {
    const categoryId = values.categoryId ?? (await findOrCreateCategory(merchantId, outletId, category, conn, { ignoreCase: true }));
    await ensureCategory(merchantId, categoryId, conn, outletId);
    return insertProductRow(conn, { merchantId, outletId, actorId, ...values, sku: values.sku || autoSku(), categoryId });
  });

const productUniqueError = (err) => {
  if (isUniqueViolation(err, 'UX_PRODUCTS_OUTLET_SKU')) return skuConflict();
  if (isUniqueViolation(err, 'UX_PRODUCTS_OUTLET_NAME')) {
    return productConflict('Nama produk sudah digunakan outlet ini');
  }
  return null;
};

/**
 * Tambah produk. `outletIds` (opsional) menempatkan produk ke beberapa outlet sekaligus (PRD-11): satu baris per
 * outlet, stok awal SAMA ke semua, kategori dicari/dibuat per outlet berdasarkan nama. Tanpa `outletIds` = satu
 * outlet (`outletId`/outlet utama). Semua dalam satu transaksi; mengembalikan produk pertama yang dibuat.
 */
export const createProduct = async (user, { outletId: requestedOutletId, outletIds, categoryId, ...body }) => {
  const merchantId = merchantIdFrom(user);
  const targets = outletIds?.length
    ? await Promise.all([...new Set(outletIds)].map((o) => resolveOutletId(user, o, null, { requireActive: false })))
    : [await stockOutletId(user, requestedOutletId)];
  // Isi paket merujuk produk satu outlet, jadi paket tidak bisa disebar ke beberapa outlet sekaligus.
  if (body.productType === ProductType.BUNDLE && targets.length > 1) {
    throw AppError.validation([
      { field: 'outletIds', code: FieldErrorCode.NOT_ALLOWED, message: 'Paket hanya bisa dibuat di satu outlet; isi paket mengikuti produk outlet itu' },
    ]);
  }
  const sku = body.sku || autoSku(); // satu SKU untuk semua outlet terpilih, sama seperti SKU isian sendiri
  try {
    const firstId = await withTransaction(async (conn) => {
      // categoryId dibuat FE di salah satu outlet terpilih; sebarkan ke outlet lain berdasarkan namanya.
      const srcCat = await repo.findCategory(merchantId, categoryId, conn);
      if (!srcCat) throw categoryNotFound();
      let first;
      for (const outletId of targets) {
        const outletCategoryId = await findOrCreateCategory(merchantId, outletId, srcCat.name, conn);
        const id = await insertProductRow(conn, { merchantId, outletId, actorId: user.userId, ...body, sku, categoryId: outletCategoryId });
        first ??= id;
      }
      return first;
    });
    return getProductView(user, firstId);
  } catch (err) {
    const mapped = productUniqueError(err);
    if (mapped) throw mapped;
    throw err;
  }
};

export const getProduct = async (user, productId) => getProductView(user, productId);

export const updateProduct = async (user, productId, body) => {
  const merchantId = merchantIdFrom(user);
  try {
    await withTransaction(async (conn) => {
      let current;
      if (body.components) {
        // Kunci paket + komponen baru dalam satu statement (urut id), konvensi yang sama dengan checkout.
        const locked = await repo.lockProducts(merchantId, [productId, ...body.components.map((c) => c.productId)], conn);
        current = locked.find((p) => p.id === productId);
        if (!current) throw productNotFound();
        if (!isBundle(current)) {
          throw AppError.validation([
            { field: 'components', code: FieldErrorCode.NOT_ALLOWED, message: 'Isi paket hanya untuk produk berjenis paket' },
          ]);
        }
        assertBundleComponents(body.components, locked, current.outletId);
      } else {
        current = await repo.findProduct(merchantId, productId, conn, { forUpdate: true });
        if (!current) throw productNotFound();
      }
      const bundle = isBundle(current);
      if (bundle) assertNoBundleStockFields(body);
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
      if (bundle) Object.assign(updated, { unlimitedStock: false, minStockThreshold: null, costPrice: null });
      await ensureCategory(merchantId, updated.categoryId, conn, current.outletId);
      await repo.updateProduct({ merchantId, productId, ...updated }, conn);
      if (body.components) await repo.replaceBundleComponents(productId, body.components, conn);
      // Menjadi tanpa stok: nolkan stok di setiap outlet, satu baris riwayat per outlet.
      if (updated.unlimitedStock && !current.unlimitedStock) {
        for (const { outletId, stockCurrent } of await repo.lockPositiveOutletStocksOfProduct(productId, conn)) {
          await repo.setOutletStock(outletId, productId, 0, conn);
          await repo.insertStockHistory(
            {
              id: randomUUID(),
              productId,
              merchantId,
              type: 'ADJUSTMENT',
              quantity: -stockCurrent,
              stockBefore: stockCurrent,
              stockAfter: 0,
              actor: user.userId,
              note: 'Produk diubah menjadi tanpa stok',
              outletId,
            },
            conn,
          );
        }
      }
    });
  } catch (err) {
    const mapped = productUniqueError(err);
    if (mapped) throw mapped;
    throw err;
  }
  return getProductView(user, productId);
};

export const deleteProduct = async (user, productId) => {
  const merchantId = merchantIdFrom(user);
  let files = [];
  await withTransaction(async (conn) => {
    const product = await repo.findProduct(merchantId, productId, conn, { forUpdate: true });
    if (!product) throw productNotFound();
    // Dicek lebih dulu: komponen paket mana pun (aktif/nonaktif) tak bisa dihapus (BC-55, FK bundle_components).
    const bundles = await repo.findBundlesUsingComponent(productId, conn);
    if (bundles.length) throw usedInBundleConflict(bundles, 'ubah isi paket atau hapus paketnya dulu');
    // Pernah terjual (BC-25): paket & komponennya sama-sama tercatat di order_items (item BUNDLE/COMPONENT).
    if (await repo.hasOrderItems(productId, conn)) {
      throw productConflict('Produk yang pernah terjual tidak dapat dihapus; nonaktifkan produk');
    }

    const historyCount = await repo.countStockHistory(productId, conn);
    if (historyCount > 0) {
      throw productConflict('Produk memiliki riwayat stok; nonaktifkan produk agar riwayat tetap tersimpan');
    }
    files = await repo.listProductImages(productId, conn);
    for (const image of files) await repo.deleteProductImage(productId, image.id, conn);
    await repo.deleteOutletStocksOfProduct(productId, conn);
    await repo.deleteBundleLinksOfProduct(productId, conn);
    await repo.deleteProduct(merchantId, productId, conn);
  });
  for (const image of files) await deleteFile({ bucket: env.storage.buckets.products, key: image.fileKey });
};

export const setProductStatus = async (user, productId, { active }) => {
  const merchantId = merchantIdFrom(user);
  await withTransaction(async (conn) => {
    const base = await repo.findProduct(merchantId, productId, conn);
    if (!base) throw productNotFound();
    if (isBundle(base) && active) {
      // Aktifkan paket: kunci paket + komponennya bersama (urut id), lalu pastikan semua komponen aktif (BC-55).
      const componentIds = ((await repo.listBundleComponents([productId], conn)).get(productId) ?? []).map((c) => c.componentId);
      const locked = await repo.lockProducts(merchantId, [productId, ...componentIds], conn);
      const inactive = locked.filter((p) => p.id !== productId && !p.active);
      if (inactive.length) {
        throw AppError.conflict(
          ErrorCode.PRODUCT_INACTIVE,
          `Paket tidak dapat diaktifkan: komponen ${inactive.map((p) => `"${p.name}"`).join(', ')} tidak aktif`,
        );
      }
    } else {
      await repo.findProduct(merchantId, productId, conn, { forUpdate: true });
      if (!active && !isBundle(base)) {
        // Komponen paket aktif tidak boleh dinonaktifkan (BC-55). Paket ikut mengunci baris ini saat diaktifkan.
        const activeBundles = (await repo.findBundlesUsingComponent(productId, conn)).filter((b) => b.active);
        if (activeBundles.length) throw usedInBundleConflict(activeBundles, 'nonaktifkan paketnya dulu');
      }
    }
    await repo.setProductStatus(merchantId, productId, active, conn);
  });
  return getProductView(user, productId);
};

/**
 * Salin katalog (kategori + produk aktif) dari satu outlet ke outlet lain milik merchant yang sama,
 * mode ganti-total/reset (PRD-11). OWNER only. Reset menjaga integritas: produk tujuan yang pernah terjual atau punya
 * riwayat stok dinonaktifkan (bukan dihapus) agar stok, riwayat, dan referensi order tetap utuh; produk tanpa
 * riwayat dihapus; lalu salinan baru dimasukkan sebagai produk aktif. shortcut: foto produk tidak ikut
 * disalin (hindari duplikasi objek R2); OWNER bisa unggah ulang. Upgrade bila klien butuh foto ikut tersalin.
 */
export const copyCatalog = async (user, { sourceOutletId: requestedSource, targetOutletId: requestedTarget }) => {
  const merchantId = merchantIdFrom(user);
  const sourceOutletId = await resolveOutletId(user, requestedSource, null, { requireActive: false });
  const targetOutletId = await resolveOutletId(user, requestedTarget, null, { requireActive: false });
  if (sourceOutletId === targetOutletId) {
    throw AppError.validation([{ field: 'targetOutletId', code: FieldErrorCode.INVALID_VALUE, message: 'Outlet sumber dan tujuan tidak boleh sama' }]);
  }

  let filesToDelete = [];
  const result = await withTransaction(async (conn) => {
    // Diperiksa sebelum reset: sumber tanpa produk satuan aktif hanya akan mengosongkan katalog tujuan.
    // Paket saja tidak cukup, karena paket disalin bersama komponennya.
    const sourceProducts = await repo.listActiveProductsForOutlet(sourceOutletId, conn);
    const singles = sourceProducts.filter((p) => !isBundle(p));
    if (!singles.length) {
      const message = 'Outlet sumber tidak punya produk aktif untuk disalin';
      throw AppError.validation([{ field: 'sourceOutletId', code: FieldErrorCode.INVALID_VALUE, message }], message);
    }

    // 1) Reset katalog outlet tujuan: nonaktifkan produk terjual/ber-riwayat, hapus sisanya.
    // Paket tidak pernah punya riwayat stok (PRD-12), jadi untuk paket acuannya hanya order_items.
    const targetProducts = await repo.listProductsForOutlet(targetOutletId, conn);
    for (const { id } of targetProducts) {
      if ((await repo.hasOrderItems(id, conn)) || (await repo.countStockHistory(id, conn)) > 0) {
        await repo.setProductStatus(merchantId, id, false, conn);
      } else {
        const images = await repo.listProductImages(id, conn);
        for (const image of images) await repo.deleteProductImage(id, image.id, conn);
        filesToDelete.push(...images);
        await repo.deleteOutletStocksOfProduct(id, conn);
        // Lepas isi paket yang merujuknya (sebagai paket atau komponen) agar FK tidak menolak penghapusan.
        await repo.deleteBundleLinksOfProduct(id, conn);
        await repo.deleteProduct(merchantId, id, conn);
      }
    }

    // 2) Petakan kategori tujuan berdasarkan nama (pakai-ulang yang tersisa, buat yang belum ada).
    const sourceCategories = await repo.listCategories(sourceOutletId, conn);
    const categoryNameById = new Map(sourceCategories.map((c) => [c.id, c.name]));
    const targetCategoryIdByName = new Map(
      (await repo.listCategories(targetOutletId, conn)).map((c) => [c.name, c.id]),
    );
    let categoriesCreated = 0;
    for (const c of sourceCategories) {
      if (!targetCategoryIdByName.has(c.name)) {
        const newId = randomUUID();
        await repo.insertCategory({ id: newId, merchantId, outletId: targetOutletId, name: c.name }, conn);
        targetCategoryIdByName.set(c.name, newId);
        categoriesCreated += 1;
      }
    }

    // 3) Salin produk aktif sumber sebagai produk aktif baru di tujuan: produk satuan dulu (catat peta id),
    //    lalu paket dengan komponen yang menunjuk salinannya (PRD-12).
    const bundles = sourceProducts.filter(isBundle);
    const copiedId = new Map();
    const copyProduct = async (p, overrides = {}) => {
      const id = randomUUID();
      copiedId.set(p.id, id);
      await repo.insertProduct(
        {
          id,
          merchantId,
          outletId: targetOutletId,
          categoryId: targetCategoryIdByName.get(categoryNameById.get(p.categoryId)),
          name: p.name,
          sku: p.sku,
          sellPrice: p.sellPrice,
          costPrice: p.costPrice,
          unit: p.unit,
          description: p.description,
          unlimitedStock: p.unlimitedStock,
          minStockThreshold: p.minStockThreshold,
          active: true,
          productType: p.productType,
          ...overrides,
        },
        conn,
      );
      return id;
    };
    for (const p of singles) await copyProduct(p);

    const sourceComponents = await repo.listBundleComponents(bundles.map((b) => b.id), conn);
    let bundlesCopied = 0;
    let bundlesSkipped = 0;
    for (const b of bundles) {
      const components = sourceComponents.get(b.id) ?? [];
      if (components.length < 2 || components.some((c) => !copiedId.has(c.componentId))) {
        bundlesSkipped += 1; // komponen nonaktif di sumber tidak ikut tersalin
        continue;
      }
      const id = await copyProduct(b, { unlimitedStock: false, minStockThreshold: null, costPrice: null });
      await repo.replaceBundleComponents(
        id,
        components.map((c) => ({ productId: copiedId.get(c.componentId), quantity: c.quantity })),
        conn,
      );
      bundlesCopied += 1;
    }
    return { categoriesCopied: categoriesCreated, productsCopied: singles.length, bundlesCopied, bundlesSkipped };
  });

  for (const image of filesToDelete) await deleteFile({ bucket: env.storage.buckets.products, key: image.fileKey });
  return { targetOutletId, ...result };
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
  // Stok awal hasil import masuk ke outlet utama.
  const outletId = await stockOutletId(user, null);
  const errors = [];
  let imported = 0;
  for (const { row, values, error } of rows) {
    if (error) {
      errors.push({ row, message: error });
      continue;
    }
    try {
      const product = parseProductCsvRow(values);
      await insertImportedProduct(merchantId, product, user.userId, outletId);
      imported += 1;
    } catch (err) {
      const mapped = isValueTooLong(err) ? new CsvRowError('Ada isian yang terlalu panjang') : (productUniqueError(err) ?? err);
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

/** POST /pos/products/:productId/stock. OWNER: IN/ADJUSTMENT di outlet mana pun; CASHIER: hanya IN di outletnya. */
export const adjustStock = async (user, productId, { type, quantity, note }) => {
  const merchantId = merchantIdFrom(user);
  if (user.role === Role.CASHIER && type !== 'IN') {
    throw AppError.forbidden('Kasir hanya dapat mencatat stok masuk (IN)');
  }
  await withTransaction(async (conn) => {
    // Urutan kunci sama dengan checkout: produk → stok outlet.
    const product = await repo.findProduct(merchantId, productId, conn, { forUpdate: true });
    if (!product) throw productNotFound();
    // Produk milik satu outlet (PRD-11); stok dicatat di outlet itu. outletId pada body diabaikan.
    const targetOutletId = product.outletId;
    if (user.role === Role.CASHIER && targetOutletId !== user.outletId) throw productNotFound();
    if (isBundle(product)) {
      throw AppError.conflict(ErrorCode.CONFLICT, 'Stok paket mengikuti stok komponennya dan tidak dapat diubah langsung');
    }
    if (product.unlimitedStock) {
      throw AppError.conflict(ErrorCode.CONFLICT, 'Stok tidak dapat diubah untuk produk tanpa stok');
    }
    const stockBefore = (await repo.lockOutletStocks(merchantId, targetOutletId, [productId], conn)).get(productId);
    const stockAfter = stockBefore + quantity;
    if (!Number.isSafeInteger(stockAfter) || stockAfter < 0) {
      throw AppError.conflict(ErrorCode.INSUFFICIENT_STOCK, 'Stok tidak boleh kurang dari 0');
    }
    await repo.setOutletStock(targetOutletId, productId, stockAfter, conn);
    await repo.insertStockHistory(
      {
        id: randomUUID(),
        productId,
        merchantId,
        type,
        quantity,
        stockBefore,
        stockAfter,
        actor: user.userId,
        note: note ?? null,
        outletId: targetOutletId,
      },
      conn,
    );
    return targetOutletId;
  });
  return getProductView(user, productId);
};

/** Filter outlet untuk daftar stok: CASHIER selalu outletnya; OWNER outlet pilihan atau semua (null). */
const stockFilterOutletId = async (user, requestedOutletId) => {
  if (user.role === Role.CASHIER) return stockOutletId(user, null);
  return requestedOutletId ? stockOutletId(user, requestedOutletId) : null;
};

export const getStockHistory = async (user, productId, { outletId: requestedOutletId, ...query }) => {
  const merchantId = merchantIdFrom(user);
  const outletId = await stockFilterOutletId(user, requestedOutletId);
  if (!(await repo.findProduct(merchantId, productId))) throw productNotFound();
  const { items, total } = await repo.listStockHistory({ merchantId, productId, outletId, ...query, ...toOffset(query) });
  return {
    items: items.map(toStockHistoryItem),
    pageInfo: { page: query.page, size: query.size, total },
  };
};

export const listLowStock = async (user, { outletId: requestedOutletId } = {}) => {
  const outletId = await stockFilterOutletId(user, requestedOutletId);
  return (await repo.listLowStock(merchantIdFrom(user), outletId)).map(toLowStockItem);
};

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

export const listCashiers = async (user, { outletId } = {}) => {
  const merchantId = merchantIdFrom(user);
  const filteredOutletId = outletId
    ? await resolveOutletId(user, outletId, null, { requireActive: false })
    : null;
  return (await repo.listCashiers(merchantId, filteredOutletId)).map(toCashier);
};

export const getCashier = async (user, cashierId) => {
  const cashier = await repo.findCashier(merchantIdFrom(user), cashierId);
  if (!cashier) throw cashierNotFound();
  return toCashier(cashier);
};

export const createCashier = async (user, { name, outletId }) => {
  const merchantId = merchantIdFrom(user);
  const placementOutletId = await resolveOutletId(user, outletId);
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
        await repo.insertCashier({ id, merchantId, outletId: placementOutletId, name, username, passwordHash }, conn);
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

export const updateCashier = async (user, cashierId, { name, outletId }) => {
  const merchantId = merchantIdFrom(user);
  let revoked = [];
  await withTransaction(async (conn) => {
    const cashier = await repo.findCashier(merchantId, cashierId, conn, { forUpdate: true });
    if (!cashier) throw cashierNotFound();
    const placementOutletId =
      outletId === undefined ? undefined : await resolveOutletId(user, outletId, conn);
    await repo.updateCashier({ merchantId, cashierId, name, outletId: placementOutletId }, conn);
    if (placementOutletId && placementOutletId !== cashier.outletId) {
      revoked = await authService.revokeAllSessions(cashierId, undefined, conn);
    }
  });
  await authService.announceRevokedSessions(revoked);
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

// ---------------- Orders (M5) ----------------

const orderNotFound = () => AppError.notFound('Order tidak ditemukan');
const invalidTransition = (msg) => AppError.conflict(ErrorCode.INVALID_STATUS_TRANSITION, msg);

/** Validasi produk dari checkout items; kembalikan Map<productId, product>. */
const validateCheckoutItems = (items, products) => {
  const productMap = new Map(products.map((p) => [p.id, p]));
  for (const item of items) {
    if (!productMap.has(item.productId)) throw AppError.notFound(`Produk ${item.productId} tidak ditemukan`);
    if (!productMap.get(item.productId).active) {
      throw AppError.conflict(ErrorCode.PRODUCT_INACTIVE, `Produk "${productMap.get(item.productId).name}" tidak aktif`);
    }
  }
  return productMap;
};

/**
 * Kunci produk checkout termasuk komponen paket (PRD-12, BC-54) tanpa melanggar urutan kunci:
 * baca komposisi paket tanpa kunci → kunci paket + komponen dalam SATU statement (urut id) → baca ulang komposisi;
 * bila berubah di antaranya, tolak 409 agar klien memvalidasi ulang keranjang.
 * Mengembalikan { productMap, componentsByBundle }.
 */
const lockCheckoutProducts = async (items, outletId, conn) => {
  const requestedIds = [...new Set(items.map((i) => i.productId))];
  const preview = await repo.findProductsByIds(requestedIds, outletId);
  const bundleIds = preview.filter(isBundle).map((p) => p.id);
  const before = await repo.listBundleComponents(bundleIds, conn);
  const componentIds = [...before.values()].flat().map((c) => c.componentId);

  const products = await repo.findProductsForCheckout([...new Set([...requestedIds, ...componentIds])].sort(), outletId, conn);
  const productMap = validateCheckoutItems(items, products);

  const lockedBundleIds = products.filter(isBundle).map((p) => p.id);
  const componentsByBundle = await repo.listBundleComponents(lockedBundleIds, conn);
  if (!sameComposition(before, componentsByBundle)) {
    throw AppError.conflict(ErrorCode.CONFLICT, 'Isi paket berubah saat checkout; periksa ulang keranjang');
  }
  for (const bundleId of lockedBundleIds) {
    const bundle = productMap.get(bundleId);
    const components = componentsByBundle.get(bundleId);
    if (components.length < 2) throw AppError.conflict(ErrorCode.CONFLICT, `Paket "${bundle.name}" tidak memiliki isi yang valid`);
    for (const c of components) {
      const component = productMap.get(c.componentId);
      if (!component?.active) {
        throw AppError.conflict(ErrorCode.PRODUCT_INACTIVE, `Komponen "${c.name}" pada paket "${bundle.name}" tidak aktif`);
      }
    }
  }
  return { productMap, componentsByBundle };
};

/** Snapshot item order (BC-24, BC-56): produk satuan apa adanya; paket = 1 baris BUNDLE + N baris COMPONENT teralokasi. */
const buildOrderItems = (items, productMap, componentsByBundle) =>
  items.flatMap((item) => {
    const p = productMap.get(item.productId);
    const lineTotal = Number(p.sellPrice) * item.quantity;
    const id = randomUUID();
    if (!isBundle(p)) {
      return [{ id, productId: item.productId, name: p.name, sellPrice: p.sellPrice, costPrice: p.costPrice ?? null,
        quantity: item.quantity, unit: p.unit, lineTotal, itemType: 'SINGLE', note: item.note || null }];
    }
    const components = componentsByBundle.get(item.productId).map((c) => {
      const component = productMap.get(c.componentId);
      return { component, quantity: item.quantity * c.quantity };
    });
    const allocation = allocateBundleRevenue(
      lineTotal,
      components.map(({ component, quantity }) => ({ sellPrice: Number(component.sellPrice), quantity })),
    );
    return [
      { id, productId: item.productId, name: p.name, sellPrice: p.sellPrice, costPrice: null,
        quantity: item.quantity, unit: p.unit, lineTotal, itemType: 'BUNDLE', note: item.note || null },
      ...components.map(({ component, quantity }, i) => ({
        id: randomUUID(), productId: component.id, name: component.name, sellPrice: component.sellPrice,
        costPrice: component.costPrice ?? null, quantity, unit: component.unit, lineTotal: allocation[i],
        itemType: 'COMPONENT', parentItemId: id,
      })),
    ];
  });

/** Deduct stok outlet `outletId` untuk setiap item (SALE movement); skip unlimited. Paket dipecah ke komponennya
 *  dan dijumlah dengan produk satuan yang sama (BC-54). Lempar INSUFFICIENT_STOCK jika stok outlet kurang.
 *  Mengembalikan daftar produk yang stoknya di bawah ambang minimum setelah deduct. */
const deductStock = async (items, { productMap, componentsByBundle }, merchantId, actor, orderId, outletId, conn) => {
  const { qtyMap, viaBundle } = expandCartStock(items, productMap, componentsByBundle);

  const limitedIds = [...qtyMap.keys()]
    .filter((productId) => !productMap.get(productId).unlimitedStock && !isBundle(productMap.get(productId)))
    .sort();
  const stocks = await repo.lockOutletStocks(merchantId, outletId, limitedIds, conn);
  const lowStock = [];
  for (const productId of limitedIds) {
    const product = productMap.get(productId);
    const totalQty = qtyMap.get(productId);
    const stockBefore = stocks.get(productId);
    if (stockBefore < totalQty) {
      const bundles = viaBundle.get(productId);
      const where = bundles?.size ? ` (dipakai paket ${[...bundles.keys()].map((n) => `"${n}"`).join(', ')})` : '';
      throw new AppError(422, ErrorCode.INSUFFICIENT_STOCK, `Stok produk "${product.name}" tidak mencukupi${where}`);
    }
    const stockAfter = stockBefore - totalQty;
    await repo.setOutletStock(outletId, productId, stockAfter, conn);
    await repo.insertStockHistory(
      { id: randomUUID(), productId, merchantId, type: 'SALE', quantity: -totalQty,
        stockBefore, stockAfter, actor, note: viaBundleNote(viaBundle.get(productId)), orderId, outletId },
      conn,
    );
    if (product.minStockThreshold > 0 && stockAfter < product.minStockThreshold) {
      lowStock.push({ name: product.name, stockAfter, minStockThreshold: product.minStockThreshold, outletId });
    }
  }
  return lowStock;
};

/**
 * Core pembuat order bersama. Hitung total, validasi stok (untuk CASH), insert order + items.
 * cashReceived diteruskan untuk disimpan langsung (CASH only).
 */
const buildOrder = async (conn, { merchantId, outletId, userId, items, discount, orderNote, status, method, cashReceived }) => {
  const locked = await lockCheckoutProducts(items, outletId, conn);
  const { productMap, componentsByBundle } = locked;

  const grossTotal = items.reduce((sum, item) => sum + Number(productMap.get(item.productId).sellPrice) * item.quantity, 0);
  let discountAmt = 0;
  if (discount) {
    discountAmt = discount.type === 'NOMINAL'
      ? discount.value
      : Math.round(grossTotal * discount.value / 100);
  }
  const netTotal = grossTotal - discountAmt;
  if (netTotal < 0) {
    throw AppError.validation([{ field: 'discount', code: FieldErrorCode.TOO_LARGE, message: 'Diskon melebihi total belanja' }]);
  }

  if (method === 'CASH') {
    if (cashReceived < netTotal) throw new AppError(422, ErrorCode.CASH_INSUFFICIENT, 'Uang tunai tidak mencukupi');
  }

  const prefix = `TRX-${todayWib()}-`;
  const now = new Date().toISOString();
  const orderItems = buildOrderItems(items, productMap, componentsByBundle);

  // Retry hingga 3x bila terjadi collision order number pada INSERT concurrent
  let orderId;
  for (let attempt = 0; attempt < 3; attempt++) {
    const seq = await repo.nextOrderSeq(merchantId, prefix, conn);
    const orderNumber = `${prefix}${String(seq).padStart(4, '0')}`;
    orderId = randomUUID();
    try {
      await repo.insertOrder({
        id: orderId, merchantId, outletId, cashierUserId: userId, orderNumber, status, method,
        grossTotal, discount: discountAmt, netTotal, note: orderNote ?? null,
        cashReceived: method === 'CASH' ? cashReceived : null,
        changeAmount: method === 'CASH' ? cashReceived - netTotal : null,
        ...(status === 'PAID' ? { completedAt: now } : {}),
      }, conn);
      break;
    } catch (err) {
      if (attempt < 2 && isUniqueViolation(err, 'UX_ORDERS_MERCHANT_NUMBER')) continue;
      throw err;
    }
  }
  await repo.insertOrderItems(orderId, orderItems.map((i) => ({ ...i, orderId })), conn);
  // Tandai pernah terjual: produk satuan, paket, dan komponennya (BC-25, BC-55; temuan audit #15).
  await repo.markProductsSold([...productMap.keys()], conn);

  return { orderId, netTotal, locked };
};

/** Fire-and-forget LOW_STOCK notifikasi ke OWNER setelah checkout berhasil (menyebut outletnya). */
const notifyLowStockIfNeeded = (lowStockItems, merchantId) => {
  if (!lowStockItems.length) return;
  Promise.all([merchantRepo.findMerchantById(merchantId), repo.findOutletSummary(lowStockItems[0].outletId)])
    .then(([merchant, outlet]) => {
      if (!merchant) return;
      const where = outlet ? ` di outlet ${outlet.name}` : '';
      for (const p of lowStockItems) {
        sendNotification(
          merchant.ownerUserId,
          NotificationType.LOW_STOCK,
          'Stok Hampir Habis',
          `Produk "${p.name}"${where} tersisa ${p.stockAfter} (minimum: ${p.minStockThreshold})`,
        ).catch(() => {});
      }
    })
    .catch(() => {});
};

/** POST /pos/orders/checkout/cash (POS-03). */
export const checkoutCash = async (user, { items, cashReceived, discount, orderNote, outletId: requestedOutletId }) => {
  const merchantId = merchantIdFrom(user);
  const lowStockItems = [];
  const order = await withTransaction(async (conn) => {
    const outletId = await resolveOutletId(user, requestedOutletId, conn);
    const { orderId, netTotal, locked } = await buildOrder(conn, {
      merchantId, outletId, userId: user.userId, items, discount, orderNote, status: 'PAID', method: 'CASH', cashReceived,
    });
    const payment = await createCashForOrder(conn, { merchantId, outletId, orderId, amount: netTotal, createdBy: user.userId });
    await repo.setOrderPaymentId(orderId, payment.paymentId, conn);
    const low = await deductStock(items, locked, merchantId, user.userId, orderId, outletId, conn);
    low.forEach((p) => lowStockItems.push(p));
    return toOrder(await repo.findOrderById(orderId, merchantId, conn));
  });
  notifyLowStockIfNeeded(lowStockItems, merchantId);
  return order;
};

/** Order QRIS PENDING + pembayaran + reservasi stok dalam transaksi `conn`; dipakai MPM & CPM (beda di createPayment). */
const createPendingQrisOrder = async (conn, user, outletId, { items, discount, orderNote }, createPayment) => {
  const { merchantId, userId } = user;
  const { orderId, netTotal, locked } = await buildOrder(conn, {
    merchantId, outletId, userId, items, discount, orderNote, status: 'PENDING', method: 'QRIS',
  });
  const payment = await createPayment(conn, { merchantId, outletId, orderId, amount: netTotal, createdBy: userId });
  await repo.setOrderPaymentId(orderId, payment.paymentId, conn);
  const lowStock = await deductStock(items, locked, merchantId, userId, orderId, outletId, conn);
  return { orderId, payment, lowStock };
};

/** POST /pos/orders/checkout/qris (POS-04). */
export const checkoutQris = async (user, { outletId: requestedOutletId, ...cart }) => {
  const merchantId = merchantIdFrom(user);
  const { order, lowStock } = await withTransaction(async (conn) => {
    const outletId = await resolveOutletId(user, requestedOutletId, conn);
    const { orderId, lowStock } = await createPendingQrisOrder(conn, user, outletId, cart, createForOrder);
    return { order: toOrder(await repo.findOrderById(orderId, merchantId, conn)), lowStock };
  });
  notifyLowStockIfNeeded(lowStock, merchantId);
  return order;
};

/**
 * POST /pos/orders/checkout/cpm (POS-19): bayar keranjang dengan memindai QR pelanggan. Order & stok di-commit dulu,
 * baru penyedia dipanggil: 00 → PAID; 06 → CANCELLED + stok kembali; 03/timeout → PENDING (job menuntaskan).
 */
export const checkoutCpm = async (user, { outletId: requestedOutletId, qrContent, requestId, ...cart }) => {
  assertCpmAvailable();
  const merchantId = merchantIdFrom(user);
  const { replay, orderId, payment, lowStock } = await withTransaction(async (conn) => {
    // Kunci outlet menyerialkan request ganda, jadi cek requestId di bawah aman dari balapan.
    const outletId = await resolveOutletId(user, requestedOutletId, conn);
    const existing = await findCpmByRequestId(merchantId, requestId, conn);
    if (existing) return { replay: existing };
    return createPendingQrisOrder(conn, user, outletId, cart, (c, p) => createCpmForOrder(c, { ...p, requestId }));
  });
  if (replay) {
    if (!replay.orderId) throw productConflict('requestId sudah dipakai transaksi lain');
    return getOrder(user, replay.orderId);
  }

  await chargeCpm(payment, qrContent);
  const order = toOrder(await repo.findOrderById(orderId, merchantId));
  // Pembayaran ditolak → stok sudah kembali, jangan kirim peringatan palsu.
  if (order.status !== 'CANCELLED') notifyLowStockIfNeeded(lowStock, merchantId);
  return order;
};

/** GET /pos/orders (POS-07/13). */
export const listOrders = async (user, { status, method, cashierId: paramCashierId, outletId: requestedOutletId, dateFrom, dateTo, page, size }) => {
  const merchantId = merchantIdFrom(user);
  const isCashier = user.role === Role.CASHIER;
  const effectiveCashierId = isCashier ? user.userId : (paramCashierId ?? null);
  const outletId = isCashier
    ? user.outletId
    : requestedOutletId
      ? await resolveOutletId(user, requestedOutletId, null, { requireActive: false })
      : null;

  const earliest = earliestFilterDate(new Date());
  const fromIso = dateFrom ? new Date(`${dateFrom}T00:00:00+07:00`).toISOString() : earliest.toISOString();
  if (dateFrom && new Date(fromIso) < earliest) {
    throw AppError.validation([{ field: 'dateFrom', code: FieldErrorCode.TOO_SMALL, message: 'Filter paling jauh 6 bulan ke belakang (BC-39)' }]);
  }
  const toIso = dateTo ? new Date(new Date(`${dateTo}T00:00:00+07:00`).getTime() + 86_400_000).toISOString() : null;

  const { items, total } = await repo.listOrders({
    merchantId, cashierId: effectiveCashierId, outletId, status, method, fromIso, toIso, ...toOffset({ page, size }),
  });
  return { items: items.map(toOrderListItem), pageInfo: { page, size, total } };
};

/** GET /pos/orders/:orderId (POS-07/13). */
export const getOrder = async (user, orderId) => {
  const merchantId = merchantIdFrom(user);
  const result = await repo.findOrderById(orderId, merchantId);
  if (!result) throw orderNotFound();
  if (user.role === Role.CASHIER && (result.order.outletId !== user.outletId || result.order.cashierUserId !== user.userId)) throw orderNotFound();
  return toOrder(result);
};

/** POST /pos/orders/:orderId/cancel (POS-05). */
export const cancelOrder = async (user, orderId) => {
  const merchantId = merchantIdFrom(user);
  return withTransaction(async (conn) => {
    const result = await repo.findOrderById(orderId, merchantId, conn);
    if (!result) throw orderNotFound();
    if (user.role === Role.CASHIER && (result.order.outletId !== user.outletId || result.order.cashierUserId !== user.userId)) throw orderNotFound();
    if (result.order.status !== 'PENDING') throw invalidTransition(`Order berstatus ${result.order.status} tidak dapat dibatalkan`);
    // Pembayaran dikunci di cancelForOrder; null = sudah lunas/berakhir duluan (webhook, job, atau batal ganda).
    const stillPending = !result.order.paymentId || (await cancelForOrder(conn, result.order.paymentId));
    if (!stillPending || !(await repo.updateOrderStatus(orderId, { status: 'CANCELLED', fromStatus: 'PENDING' }, conn))) {
      throw invalidTransition('Order sudah tidak berstatus PENDING dan tidak dapat dibatalkan');
    }
    await repo.releaseOrderStock(orderId, conn);
    return toOrder(await repo.findOrderById(orderId, merchantId, conn));
  });
};

/** POST /pos/orders/:orderId/reopen (POS-17). */
export const reopenOrder = async (user, orderId) => {
  const merchantId = merchantIdFrom(user);
  const result = await repo.findOrderById(orderId, merchantId);
  if (!result) throw orderNotFound();
  if (user.role === Role.CASHIER && (result.order.outletId !== user.outletId || result.order.cashierUserId !== user.userId)) throw orderNotFound();
  if (result.order.status !== 'PENDING') throw new AppError(422, ErrorCode.INVALID_STATUS_TRANSITION, `Order berstatus ${result.order.status} tidak dapat dibuka kembali`);
  return toOrder(result);
};

/** POST /pos/cart/validate (POS-02). Validasi stok outlet & harga terkini tanpa lock. */
export const validateCart = async (user, { items, outletId: requestedOutletId }) => {
  const outletId = await resolveOutletId(user, requestedOutletId);
  const productIds = [...new Set(items.map((i) => i.productId))];
  const [products, stocks] = await Promise.all([
    repo.findProductsByIds(productIds, outletId),
    repo.findOutletStocks(outletId, productIds),
  ]);
  const productMap = new Map(products.map((p) => [p.id, p]));
  const componentsByBundle = await repo.listBundleComponents(products.filter(isBundle).map((p) => p.id));
  // Paket: stok turunan dari komponen (BC-54); paket dengan komponen nonaktif dianggap tidak aktif.
  const bundleInfo = (p) => {
    const components = componentsByBundle.get(p.id) ?? [];
    return { ...bundleStock(components), active: components.length >= 2 && components.every((c) => c.active) };
  };
  const outletStock = (productId) => {
    const p = productMap.get(productId);
    return isBundle(p) ? bundleInfo(p).stockCurrent : (stocks.get(productId) ?? 0);
  };

  let valid = true;
  const lines = items.map((item) => {
    const p = productMap.get(item.productId);
    if (!p) {
      valid = false;
      return { productId: item.productId, name: null, sellPrice: null, requested: item.quantity, available: 0, ok: false, reason: 'NOT_FOUND' };
    }
    const productType = p.productType ?? ProductType.SINGLE;
    const bundle = isBundle(p) ? bundleInfo(p) : null;
    if (!p.active || (bundle && !bundle.active)) {
      valid = false;
      return { productId: item.productId, productType, name: p.name, sellPrice: Number(p.sellPrice), requested: item.quantity, available: outletStock(p.id), ok: false, reason: 'PRODUCT_INACTIVE' };
    }
    const unlimited = bundle ? bundle.unlimitedStock : p.unlimitedStock;
    const available = unlimited ? 999_999_999 : outletStock(p.id);
    const ok = unlimited || available >= item.quantity;
    if (!ok) valid = false;
    return { productId: item.productId, productType, name: p.name, sellPrice: Number(p.sellPrice), requested: item.quantity, available, ok, reason: ok ? null : 'INSUFFICIENT_STOCK' };
  });
  return { valid, lines };
};

/** POST /pos/orders/:orderId/refund (POS-10). OWNER only. */
export const refundOrder = async (user, orderId, { reason }) => {
  const merchantId = merchantIdFrom(user);
  return withTransaction(async (conn) => {
    const result = await repo.findOrderById(orderId, merchantId, conn);
    if (!result) throw orderNotFound();
    if (result.order.status !== 'PAID') throw new AppError(422, ErrorCode.INVALID_STATUS_TRANSITION, `Order berstatus ${result.order.status} tidak dapat direfund`);
    if (!withinDaysWib(result.order.completedAt, new Date(), 7)) {
      throw invalidTransition('Refund hanya dapat dilakukan dalam 7 hari sejak order selesai (POS-10)');
    }
    const now = new Date().toISOString();
    const refunded = await repo.updateOrderStatus(
      orderId,
      { status: 'REFUNDED', fromStatus: 'PAID', refundReason: reason, refundBy: user.userId, refundedAt: now },
      conn,
    );
    // Refund ganda bersamaan: yang kalah mendapat galat yang sama dengan refund ulang biasa.
    if (!refunded) throw new AppError(422, ErrorCode.INVALID_STATUS_TRANSITION, 'Order berstatus REFUNDED tidak dapat direfund');
    await repo.refundOrderStock(orderId, user.userId, reason, conn);
    return toOrder(await repo.findOrderById(orderId, merchantId, conn));
  });
};

const reportRange = (dateFrom, dateTo) => {
  const todayWib = toJakartaIso(new Date()).slice(0, 10);
  const from = dateFrom ?? todayWib;
  const to = dateTo ?? from;
  const fromIso = new Date(`${from}T00:00:00+07:00`).toISOString();
  const toIso = new Date(`${to}T00:00:00+07:00`).getTime() + 86_400_000;
  return { fromIso, toIso: new Date(toIso).toISOString() };
};

/** GET /pos/reports/sales (POS-08/11). OWNER only. */
export const getSalesReport = async (user, { dateFrom, dateTo, outletId: requestedOutletId }) => {
  const merchantId = merchantIdFrom(user);
  const outletId = requestedOutletId
    ? await resolveOutletId(user, requestedOutletId, null, { requireActive: false })
    : null;
  const { fromIso, toIso } = reportRange(dateFrom, dateTo);
  const report = await repo.getSalesReport(merchantId, fromIso, toIso, outletId);
  return {
    dateFrom: dateFrom ?? toJakartaIso(fromIso).slice(0, 10),
    dateTo: dateTo ?? toJakartaIso(fromIso).slice(0, 10),
    ...report,
  };
};

/** GET /pos/reports/cashiers (POS-12). OWNER only. */
export const getCashierReport = async (user, { dateFrom, dateTo, outletId: requestedOutletId }) => {
  const merchantId = merchantIdFrom(user);
  const outletId = requestedOutletId
    ? await resolveOutletId(user, requestedOutletId, null, { requireActive: false })
    : null;
  const { fromIso, toIso } = reportRange(dateFrom, dateTo);
  return repo.getCashierReport(merchantId, fromIso, toIso, outletId);
};
