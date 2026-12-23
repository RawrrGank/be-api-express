import { z } from 'zod';
import { OrderStatus, PaymentMethod } from '../../constants/enums.js';
import { paginationQuery } from '../../utils/pagination.js';
import { cpmFields } from '../payments/payments.schema.js';

const name = z.string().trim().min(1).max(50);
const uuid = z.string().uuid();

// Outlet tempat kategori dibuat (OWNER); kosong = outlet utama. Katalog per outlet (PRD-11).
export const categoryBody = z.strictObject({ name, outletId: uuid.optional() });
export const categoryUpdateBody = z.strictObject({ name });
export const categoryListQuery = z.strictObject({ outletId: uuid.optional() });
export const categoryIdParams = z.strictObject({ categoryId: uuid });

// Salin katalog antar-outlet merchant yang sama, mode reset (PRD-11). Target kosong = outlet utama.
export const copyCatalogBody = z.strictObject({ sourceOutletId: uuid, targetOutletId: uuid.optional() });

export const productBody = z.strictObject({
  categoryId: uuid,
  name: z.string().trim().min(1).max(150),
  sku: z.string().trim().max(50).optional(),
  sellPrice: z.number().int().min(1).max(999_999_999_999),
  costPrice: z.number().int().min(0).max(999_999_999_999).optional(),
  unit: z.string().trim().min(1).max(20),
  description: z.string().trim().max(1000).optional(),
  unlimitedStock: z.boolean().default(false),
  initialStock: z.number().int().min(0).max(9_999_999_999).optional(),
  minStockThreshold: z.number().int().min(0).max(9_999_999_999).optional(),
  // Outlet pemilik produk (OWNER); kosong = outlet utama. Katalog per outlet (PRD-11).
  outletId: uuid.optional(),
  // Tempatkan produk ke beberapa outlet sekaligus (satu baris per outlet, stok awal sama). Mengalahkan outletId.
  outletIds: z.array(uuid).min(1).max(10).optional(),
});

export const productIdParams = z.strictObject({ productId: uuid });
export const productImageParams = z.strictObject({ productId: uuid, imageId: uuid });
export const cashierIdParams = z.strictObject({ cashierId: uuid });
export const cashierListQuery = z.strictObject({ outletId: uuid.optional() });

export const productUpdateBody = z
  .strictObject({
    categoryId: uuid.optional(),
    name: z.string().trim().min(1).max(150).optional(),
    sku: z.string().trim().max(50).nullable().optional(),
    sellPrice: z.number().int().min(1).max(999_999_999_999).optional(),
    costPrice: z.number().int().min(0).max(999_999_999_999).nullable().optional(),
    unit: z.string().trim().min(1).max(20).optional(),
    description: z.string().trim().max(1000).nullable().optional(),
    unlimitedStock: z.boolean().optional(),
    minStockThreshold: z.number().int().min(0).max(9_999_999_999).nullable().optional(),
  })
  .refine((body) => Object.keys(body).length > 0, { message: 'Minimal satu field wajib diisi' });

// Outlet acuan stok (OWNER); kosong = outlet utama. CASHIER selalu outlet penempatannya.
export const productDetailQuery = z.strictObject({ outletId: uuid.optional() });

export const productListQuery = paginationQuery.extend({
  outletId: uuid.optional(),
  search: z.string().trim().max(150).optional(),
  categoryId: uuid.optional(),
  active: z.enum(['true', 'false']).transform((value) => value === 'true').optional(),
});

export const productStatusBody = z.strictObject({ active: z.boolean() });

export const stockAdjustBody = z
  .strictObject({
    type: z.enum(['IN', 'ADJUSTMENT']),
    quantity: z.number().int().min(-9_999_999_999).max(9_999_999_999),
    note: z.string().trim().max(500).optional(),
    // Katalog per outlet (PRD-11): stok selalu ke outlet pemilik produk, jadi tak ada pilihan outlet di sini.
  })
  .superRefine(({ type, quantity, note }, ctx) => {
    if (type === 'IN' && quantity <= 0) {
      ctx.addIssue({ code: 'custom', path: ['quantity'], message: 'Jumlah IN harus lebih dari 0' });
    }
    if (type === 'ADJUSTMENT' && quantity === 0) {
      ctx.addIssue({ code: 'custom', path: ['quantity'], message: 'Koreksi stok tidak boleh 0' });
    }
    if (type === 'ADJUSTMENT' && !note) {
      ctx.addIssue({ code: 'custom', path: ['note'], message: 'Catatan wajib untuk koreksi stok' });
    }
  });

export const cashierCreateBody = z.strictObject({ name, outletId: uuid.optional() });
export const cashierUpdateBody = z
  .strictObject({ name: name.optional(), outletId: uuid.optional() })
  .refine((body) => Object.keys(body).length > 0, { message: 'Minimal satu field wajib diisi' });
export const cashierStatusBody = z.strictObject({ active: z.boolean() });
export const historyQuery = paginationQuery;
// Filter outlet riwayat/stok menipis (OWNER); kosong = semua outlet. CASHIER selalu outletnya.
export const stockHistoryQuery = paginationQuery.extend({ outletId: uuid.optional() });
export const lowStockQuery = z.strictObject({ outletId: uuid.optional() });

export const MAX_PRODUCT_IMAGE_BYTES = 2 * 1024 * 1024;
export const MAX_CSV_BYTES = 5 * 1024 * 1024;

// ---------------- Orders (M5) ----------------

const cartItemInput = z.strictObject({
  productId: uuid,
  quantity: z.number().int().min(1),
});

const discountInput = z.strictObject({
  type: z.enum(['NOMINAL', 'PERCENT']),
  value: z.number().int().min(0),
});

export const cartValidateBody = z.strictObject({
  items: z.array(cartItemInput).min(1),
  outletId: uuid.optional(),
});

export const checkoutCashBody = z.strictObject({
  items: z.array(cartItemInput).min(1),
  cashReceived: z.number().int().min(0),
  discount: discountInput.optional(),
  orderNote: z.string().trim().max(500).optional(),
  outletId: uuid.optional(),
});

export const checkoutQrisBody = z.strictObject({
  items: z.array(cartItemInput).min(1),
  discount: discountInput.optional(),
  orderNote: z.string().trim().max(500).optional(),
  outletId: uuid.optional(),
});

export const checkoutCpmBody = checkoutQrisBody.extend(cpmFields);

export const orderIdParams = z.strictObject({ orderId: uuid });

export const listOrdersQuery = paginationQuery
  .extend({
    status: z.enum(Object.values(OrderStatus)).optional(),
    method: z.enum(Object.values(PaymentMethod)).optional(),
    cashierId: uuid.optional(),
    outletId: uuid.optional(),
    dateFrom: z.iso.date('Format tanggal harus YYYY-MM-DD').optional(),
    dateTo: z.iso.date('Format tanggal harus YYYY-MM-DD').optional(),
  })
  .refine((q) => !q.dateFrom || !q.dateTo || q.dateFrom <= q.dateTo, {
    path: ['dateTo'],
    message: 'dateTo tidak boleh sebelum dateFrom',
  });

export const refundBody = z.strictObject({
  reason: z.string().trim().min(1).max(500),
});

export const reportRangeQuery = z
  .object({
    dateFrom: z.iso.date('Format tanggal harus YYYY-MM-DD').optional(),
    dateTo: z.iso.date('Format tanggal harus YYYY-MM-DD').optional(),
    outletId: uuid.optional(),
  })
  .refine((q) => !q.dateFrom || !q.dateTo || q.dateFrom <= q.dateTo, {
    path: ['dateTo'],
    message: 'dateTo tidak boleh sebelum dateFrom',
  });
