import { z } from 'zod';
import { OrderStatus, PaymentMethod, ProductType } from '../../constants/enums.js';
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

const productFields = {
  categoryId: uuid,
  name: z.string().trim().min(1).max(150),
  sku: z.string().trim().max(50).optional(),
  sellPrice: z.number().int().min(1).max(999_999_999_999),
  costPrice: z.number().int().min(0).max(999_999_999_999).optional(),
  unit: z.string().trim().min(1).max(20),
  description: z.string().trim().max(1000).optional(),
  initialStock: z.number().int().min(0).max(9_999_999_999).optional(),
  minStockThreshold: z.number().int().min(0).max(9_999_999_999).optional(),
  // Outlet pemilik produk (OWNER); kosong = outlet utama. Katalog per outlet (PRD-11).
  outletId: uuid.optional(),
  // Tempatkan produk ke beberapa outlet sekaligus (satu baris per outlet, stok awal sama). Mengalahkan outletId.
  // Paket hanya boleh satu outlet (isi paket merujuk produk outlet itu); dicek di service.
  outletIds: z.array(uuid).min(1).max(10).optional(),
};

// Produk satuan (dipakai juga oleh impor CSV: CSV selalu SINGLE, PRD-09).
export const productBody = z.strictObject({ ...productFields, unlimitedStock: z.boolean().default(false) });

// Isi paket (PRD-12): 2–20 produk SINGLE unik; aturan outlet/aktif/jenis dicek di service (butuh data DB).
const bundleComponents = z
  .array(z.strictObject({ productId: uuid, quantity: z.number().int().min(1).max(999) }))
  .min(2, 'Paket minimal berisi 2 produk')
  .max(20, 'Paket maksimal berisi 20 produk')
  .superRefine((list, ctx) => {
    const seen = new Set();
    list.forEach(({ productId }, i) => {
      if (seen.has(productId)) {
        ctx.addIssue({ code: 'custom', path: [i, 'productId'], message: 'Produk tidak boleh dipilih dua kali dalam satu paket' });
      }
      seen.add(productId);
    });
  });

// Field yang tidak berlaku untuk paket: stok & harga modal diturunkan dari komponen (BC-54).
const BUNDLE_FORBIDDEN = ['unlimitedStock', 'initialStock', 'minStockThreshold', 'costPrice'];

// POST /pos/products: SINGLE (default) atau BUNDLE + components.
export const productCreateBody = z
  .strictObject({
    ...productFields,
    unlimitedStock: z.boolean().optional(),
    productType: z.enum(Object.values(ProductType)).default(ProductType.SINGLE),
    components: bundleComponents.optional(),
  })
  .superRefine((body, ctx) => {
    if (body.productType === ProductType.BUNDLE) {
      if (!body.components) ctx.addIssue({ code: 'custom', path: ['components'], message: 'Isi paket wajib diisi' });
      for (const field of BUNDLE_FORBIDDEN) {
        if (body[field] !== undefined) {
          ctx.addIssue({ code: 'custom', path: [field], message: 'Tidak berlaku untuk paket; stok dan harga modal mengikuti komponen' });
        }
      }
    } else if (body.components !== undefined) {
      ctx.addIssue({ code: 'custom', path: ['components'], message: 'Isi paket hanya untuk produk berjenis paket' });
    }
  })
  .transform((body) => (body.productType === ProductType.BUNDLE ? body : { ...body, unlimitedStock: body.unlimitedStock ?? false }));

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
    // Hanya untuk paket: ganti seluruh isi paket (PRD-12). Jenis produk sendiri tidak bisa diubah.
    components: bundleComponents.optional(),
  })
  .refine((body) => Object.keys(body).length > 0, { message: 'Minimal satu field wajib diisi' });

// Outlet acuan stok (OWNER); kosong = outlet utama. CASHIER selalu outlet penempatannya.
export const productDetailQuery = z.strictObject({ outletId: uuid.optional() });

export const productListQuery = paginationQuery.extend({
  outletId: uuid.optional(),
  search: z.string().trim().max(150).optional(),
  categoryId: uuid.optional(),
  active: z.enum(['true', 'false']).transform((value) => value === 'true').optional(),
  productType: z.enum(Object.values(ProductType)).optional(),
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
  // Catatan per item (mis. "less sugar"); berbeda dari orderNote yang untuk seluruh pesanan.
  note: z.string().trim().max(40).optional(),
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
