import { z } from 'zod';
import { RECAP_DATASETS } from '../../utils/recap-csv.js';

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Format: YYYY-MM-DD');
const outletId = z.uuid('outletId harus UUID').optional();

// Rentang tanggal inklusif (batas hari WIB, BC-38). Batas 6 bulan (BC-39) & tanggal masa depan dicek di service.
const dateRangeQuery = z
  .object({
    dateFrom: isoDate.optional(),
    dateTo: isoDate.optional(),
    outletId,
  })
  .refine((q) => !q.dateFrom || !q.dateTo || q.dateFrom <= q.dateTo, {
    path: ['dateTo'],
    message: 'dateTo tidak boleh sebelum dateFrom',
  });

export const revenueQuery = dateRangeQuery;
export const busyHoursQuery = dateRangeQuery;
export const revenueBySourceQuery = dateRangeQuery;
export const revenueByOutletQuery = dateRangeQuery;

export const exportQuery = z.object({
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Format: YYYY-MM'),
  format: z.enum(['pdf', 'csv']).default('pdf'),
  dataset: z.enum(RECAP_DATASETS).default('uang-masuk'), // hanya berlaku untuk CSV
  outletId,
});
