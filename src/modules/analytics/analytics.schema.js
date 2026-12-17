import { z } from 'zod';

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Format: YYYY-MM-DD');
const outletId = z.uuid('outletId harus UUID').optional();

export const revenueBySourceQuery = z.object({
  dateFrom: isoDate.optional(),
  dateTo: isoDate.optional(),
  outletId,
});

export const exportQuery = z.object({
  month: z.string().regex(/^\d{4}-\d{2}$/, 'Format: YYYY-MM'),
  format: z.enum(['pdf', 'csv']).default('pdf'),
  outletId,
});

export const outletQuery = z.object({ outletId });
