import { toJakartaIso } from '../../utils/datetime.js';

const iso = (value) => (value ? toJakartaIso(value) : null);

export const toCategory = (category) => ({
  id: category.id,
  name: category.name,
  productCount: Number(category.productCount ?? 0),
  createdAt: iso(category.createdAt),
});

export const toProduct = (product, images = []) => ({
  id: product.id,
  categoryId: product.categoryId,
  name: product.name,
  sku: product.sku ?? null,
  sellPrice: Number(product.sellPrice),
  costPrice: product.costPrice == null ? null : Number(product.costPrice),
  unit: product.unit,
  description: product.description ?? null,
  images,
  active: product.active,
  stockCurrent: Number(product.stockCurrent),
  unlimitedStock: product.unlimitedStock,
  minStockThreshold: product.minStockThreshold == null ? null : Number(product.minStockThreshold),
  createdAt: iso(product.createdAt),
  updatedAt: iso(product.updatedAt),
});

export const toProductImage = (image, url) => ({
  id: image.id,
  url,
  position: Number(image.position),
});

export const toStockHistoryItem = (item) => ({
  id: item.id,
  type: item.type,
  quantity: Number(item.quantity),
  stockBefore: Number(item.stockBefore),
  stockAfter: Number(item.stockAfter),
  actor: item.actor ?? 'SYSTEM',
  note: item.note ?? null,
  orderId: item.orderId ?? null,
  createdAt: iso(item.createdAt),
});

export const toLowStockItem = (item) => ({
  productId: item.productId,
  name: item.name,
  stockCurrent: Number(item.stockCurrent),
  minStockThreshold: Number(item.minStockThreshold),
});

export const toCashier = (cashier) => ({
  id: cashier.id,
  name: cashier.name,
  username: cashier.username,
  active: cashier.active,
  lastLoginAt: iso(cashier.lastLoginAt),
  createdAt: iso(cashier.createdAt),
});

export const toCashierLoginHistoryItem = (item) => ({
  at: iso(item.at),
  device: item.device ?? null,
  ip: item.ip ?? null,
});
