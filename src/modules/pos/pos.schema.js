import { z } from 'zod';
import { paginationQuery } from '../../utils/pagination.js';

const name = z.string().trim().min(1).max(50);
const uuid = z.string().uuid();

export const categoryBody = z.strictObject({ name });
export const categoryIdParams = z.strictObject({ categoryId: uuid });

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
});

export const productIdParams = z.strictObject({ productId: uuid });
export const productImageParams = z.strictObject({ productId: uuid, imageId: uuid });
export const cashierIdParams = z.strictObject({ cashierId: uuid });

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

export const productListQuery = paginationQuery.extend({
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

export const cashierCreateBody = z.strictObject({ name });
export const cashierUpdateBody = z.strictObject({ name });
export const cashierStatusBody = z.strictObject({ active: z.boolean() });
export const historyQuery = paginationQuery;

export const MAX_PRODUCT_IMAGE_BYTES = 2 * 1024 * 1024;
export const MAX_CSV_BYTES = 5 * 1024 * 1024;
