import { z } from 'zod';
import { PaymentSource, PaymentStatus } from '../../constants/enums.js';
import { paginationQuery } from '../../utils/pagination.js';

// Skema request Payments & QRIS dinamis (components.schemas.CreateDynamicQrisRequest + parameter mutasi).

/** Batas nominal sesungguhnya dari master data (BC-37) dicek di service; di sini hanya batas kontrak. */
export const createDynamicQrisBody = z.strictObject({
  amount: z.number({ error: 'Nominal wajib berupa angka' }).int('Nominal harus rupiah bulat').min(1).max(10_000_000),
  note: z.string().trim().max(500).optional(),
  outletId: z.uuid('outletId harus UUID').optional(), // kosong = outlet utama (BC-48)
});

/** Field khas CPM (QR-16, POS-19): qrContent = kredensial sekali pakai (≤512 char SNAP); requestId = kunci idempotensi. */
export const cpmFields = {
  qrContent: z.string({ error: 'QR pelanggan wajib diisi' }).trim().min(1, 'QR pelanggan wajib diisi').max(512),
  requestId: z.uuid('requestId harus UUID').optional(),
};

/** QRIS CPM (QR-16): kasir memindai QR pelanggan. */
export const createCpmBody = z.strictObject({
  amount: z.number({ error: 'Nominal wajib berupa angka' }).int('Nominal harus rupiah bulat').min(1).max(10_000_000),
  ...cpmFields,
  note: z.string().trim().max(500).optional(),
  outletId: z.uuid('outletId harus UUID').optional(), // kosong = outlet utama (BC-48)
});

/** Query GET /qris/static & /qris/static/pdf — outletId opsional (kosong = outlet utama). */
export const qrisStaticQuery = z.strictObject({
  outletId: z.uuid('outletId harus UUID').optional(),
});

export const listPaymentsQuery = paginationQuery
  .extend({
    outletId: z.uuid('outletId harus UUID').optional(),
    source: z.enum(Object.values(PaymentSource)).optional(),
    status: z.enum(Object.values(PaymentStatus)).optional(),
    dateFrom: z.iso.date('Format tanggal harus YYYY-MM-DD').optional(),
    dateTo: z.iso.date('Format tanggal harus YYYY-MM-DD').optional(),
  })
  .refine((q) => !q.dateFrom || !q.dateTo || q.dateFrom <= q.dateTo, {
    path: ['dateTo'],
    message: 'dateTo tidak boleh sebelum dateFrom',
  });
