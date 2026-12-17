import { z } from 'zod';
import { SettlementStatus } from '../../constants/enums.js';
import { paginationQuery } from '../../utils/pagination.js';

// Skema request settlement (components.schemas.Settlement*, PRD 3.14).

const dateRange = {
  dateFrom: z.iso.date('Format tanggal harus YYYY-MM-DD').optional(),
  dateTo: z.iso.date('Format tanggal harus YYYY-MM-DD').optional(),
};
const outletId = z.uuid('outletId harus UUID').optional();
const dateOrder = [
  (q) => !q.dateFrom || !q.dateTo || q.dateFrom <= q.dateTo,
  { path: ['dateTo'], message: 'dateTo tidak boleh sebelum dateFrom' },
];

export const listMySettlementsQuery = paginationQuery
  .extend({ status: z.enum(Object.values(SettlementStatus)).optional(), outletId, ...dateRange })
  .refine(...dateOrder);

export const listAllSettlementsQuery = paginationQuery
  .extend({
    merchantId: z.uuid('merchantId harus UUID').optional(),
    outletId,
    status: z.enum(Object.values(SettlementStatus)).optional(),
    ...dateRange,
  })
  .refine(...dateOrder);

export const runSettlementBody = z.strictObject({
  merchantId: z.uuid('merchantId harus UUID').optional(),
});

export const upcomingSettlementQuery = z.strictObject({ outletId });
