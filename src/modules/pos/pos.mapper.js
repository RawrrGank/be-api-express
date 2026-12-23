import { toJakartaIso } from '../../utils/datetime.js';

const iso = (value) => (value ? toJakartaIso(value) : null);

export const toCategory = (category) => ({
  id: category.id,
  outletId: category.outletId ?? null,
  name: category.name,
  productCount: Number(category.productCount ?? 0),
  createdAt: iso(category.createdAt),
});

const outletRef = (id, code, name) => (id ? { id, code, name } : null);

/**
 * `stock.outletId` = outlet acuan `stockCurrent`. `includeTotal` (OWNER) menambah `stockTotal` semua outlet;
 * `outletStocks` (detail OWNER) berisi rincian stok per outlet.
 */
export const toProduct = (product, images = [], { outletId = null, includeTotal = false, outletStocks = null } = {}) => ({
  id: product.id,
  outletId: product.outletId ?? null,
  categoryId: product.categoryId,
  name: product.name,
  sku: product.sku ?? null,
  sellPrice: Number(product.sellPrice),
  costPrice: product.costPrice == null ? null : Number(product.costPrice),
  unit: product.unit,
  description: product.description ?? null,
  images,
  active: product.active,
  stockCurrent: Number(product.stockCurrent ?? 0),
  stockOutletId: outletId,
  ...(includeTotal && { stockTotal: Number(product.stockTotal ?? 0) }),
  ...(outletStocks && {
    outletStocks: outletStocks.map((item) => ({
      outlet: item.outlet,
      stockCurrent: product.unlimitedStock ? 0 : item.stockCurrent,
      low:
        !product.unlimitedStock &&
        product.minStockThreshold != null &&
        item.stockCurrent <= Number(product.minStockThreshold),
    })),
  }),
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
  outlet: outletRef(item.outletId, item.outletCode, item.outletName),
  createdAt: iso(item.createdAt),
});

export const toLowStockItem = (item) => ({
  productId: item.productId,
  name: item.name,
  stockCurrent: Number(item.stockCurrent),
  minStockThreshold: Number(item.minStockThreshold),
  outlet: outletRef(item.outletId, item.outletCode, item.outletName),
});

export const toCashier = (cashier) => ({
  id: cashier.id,
  name: cashier.name,
  username: cashier.username,
  active: cashier.active,
  lastLoginAt: iso(cashier.lastLoginAt),
  createdAt: iso(cashier.createdAt),
  outlet: cashier.outletId
    ? { id: cashier.outletId, code: cashier.outletCode, name: cashier.outletName, status: cashier.outletStatus }
    : null,
});

export const toCashierLoginHistoryItem = (item) => ({
  at: iso(item.at),
  device: item.device ?? null,
  ip: item.ip ?? null,
});

// ---------------- Orders (M5) ----------------

const toOrderItem = (item) => ({
  productId: item.productId ?? null,
  name: item.name,
  sellPrice: Number(item.sellPrice),
  costPrice: item.costPrice == null ? null : Number(item.costPrice),
  quantity: Number(item.quantity),
  unit: item.unit ?? null,
  total: Number(item.lineTotal),
});

/** Mapper lengkap untuk Order schema (detail). `result` dari repo.findOrderById. */
export const toOrder = ({ order, items }) => ({
  id: order.id,
  orderNumber: order.orderNumber,
  cashierId: order.cashierUserId ?? null,
  cashierName: order.cashierName ?? null,
  outlet: order.outletId
    ? { id: order.outletId, code: order.outletCode, name: order.outletName }
    : null,
  status: order.status,
  method: order.method,
  grossTotal: Number(order.grossTotal),
  discount: Number(order.discount ?? 0),
  netTotal: Number(order.netTotal),
  cashReceived: order.cashReceived == null ? null : Number(order.cashReceived),
  change: order.changeAmount == null ? null : Number(order.changeAmount),
  items: items.map(toOrderItem),
  note: order.note ?? null,
  payment: order.paymentId
    ? {
        paymentId: order.paymentId,
        status: order.paymentStatus,
        qrMode: order.method === 'QRIS' ? order.paymentQrMode : null,
        qrString: order.method === 'QRIS' ? (order.paymentQrString ?? null) : null,
        validityPeriod: iso(order.paymentValidityPeriod),
      }
    : null,
  createdAt: iso(order.createdAt),
  completedAt: iso(order.completedAt),
  refundedAt: iso(order.refundedAt),
  refundReason: order.refundReason ?? null,
});

/** Mapper ringkas untuk OrderListItem schema. */
export const toOrderListItem = (item) => ({
  id: item.id,
  orderNumber: item.orderNumber,
  status: item.status,
  method: item.method,
  netTotal: Number(item.netTotal),
  cashierName: item.cashierName ?? null,
  createdAt: iso(item.createdAt),
  outlet: item.outletId ? { id: item.outletId, code: item.outletCode, name: item.outletName } : null,
});
