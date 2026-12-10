import { z } from 'zod';

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Format: YYYY-MM-DD');

export const revenueBySourceQuery = z.object({
  dateFrom: isoDate.optional(),
  dateTo: isoDate.optional(),
});

export const exportQuery = z.object({
  month: z.string().regex(/^\d{4}-\d{2}$/, 'Format: YYYY-MM'),
  format: z.enum(['pdf', 'csv']).default('pdf'),
});
