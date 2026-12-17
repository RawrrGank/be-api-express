import { z } from 'zod';
import { SimAccountStatus } from '../../constants/enums.js';
import { paginationQuery } from '../../utils/pagination.js';
import { passwordRule } from '../auth/auth.schema.js';

// Skema request rekening simulasi wondr (components.schemas.SimAccount*, PRD 3.14).

const name = () => z.string().trim().min(1, 'Nama wajib diisi').max(100, 'Nama maksimal 100 karakter');
// Sama dengan aturan nomor HP registrasi OWNER (AUTH-01), agar pencocokan ONB-13 sebanding.
export const phoneRule = () => z.string().regex(/^08[0-9]{8,13}$/, 'Nomor HP harus diawali 08 dan berisi 10–15 digit');

// Data KTP nasabah (SIM-01): disalin otomatis ke data pemilik saat onboarding memakai rekening ini (ONB-12).
const nikRule = () => z.string().regex(/^[0-9]{16}$/, 'NIK harus 16 digit angka');
const addressRule = () =>
  z.string().trim().min(1, 'Alamat wajib diisi').max(500, 'Alamat maksimal 500 karakter');

export const dateRangeQuery = paginationQuery
  .extend({
    dateFrom: z.iso.date('Format tanggal harus YYYY-MM-DD').optional(),
    dateTo: z.iso.date('Format tanggal harus YYYY-MM-DD').optional(),
  })
  .refine((q) => !q.dateFrom || !q.dateTo || q.dateFrom <= q.dateTo, {
    path: ['dateTo'],
    message: 'dateTo tidak boleh sebelum dateFrom',
  });

export const listSimAccountsQuery = paginationQuery.extend({
  q: z.string().trim().max(100).optional(),
  status: z.enum(Object.values(SimAccountStatus)).optional(),
});

export const createSimAccountBody = z.strictObject({
  name: name(),
  username: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9._]{4,50}$/, 'Username 4–50 karakter: huruf kecil, angka, titik, atau garis bawah'),
  password: passwordRule(),
  accountNumber: z.string().regex(/^[0-9]{10}$/, 'Nomor rekening harus 10 digit angka').optional(),
  phone: phoneRule().optional(),
  nik: nikRule(),
  address: addressRule(),
  initialBalance: z
    .number({ error: 'Saldo awal wajib berupa angka' })
    .int('Saldo awal harus rupiah bulat')
    .min(0, 'Saldo awal tidak boleh negatif')
    .max(1_000_000_000_000)
    .default(0),
});

export const updateSimAccountBody = z
  .strictObject({
    status: z.enum(Object.values(SimAccountStatus)),
  });

export const nasabahListQuery = paginationQuery.extend({
  q: z.string().trim().max(100).optional(),
  isActive: z.enum(['true', 'false']).transform((value) => value === 'true').optional(),
});

export const nasabahParams = z.strictObject({ userId: z.uuid('userId harus UUID') });
export const wondrAccountParams = z.strictObject({ accountId: z.uuid('accountId harus UUID') });

export const nasabahUpdateBody = z
  .strictObject({
    name: name().optional(),
    phone: phoneRule().optional(),
    address: addressRule().optional(),
    nik: nikRule().optional(),
    isActive: z.boolean().optional(),
  })
  .refine((body) => Object.values(body).some((value) => value !== undefined), {
    message: 'Isi minimal satu field untuk diperbarui',
  });

export const nasabahAccountCreateBody = z
  .strictObject({
    accountNumber: z.string().regex(/^[0-9]{10}$/, 'Nomor rekening harus 10 digit angka').optional(),
    initialBalance: z.number().int().min(0).max(1_000_000_000_000).default(0),
  })
  .default({});

export const resetSimAccountPasswordBody = z.strictObject({
  newPassword: passwordRule(),
});

/** POST /onboarding/bank-account/check (ONB-13) — publik, sebelum registrasi. */
export const checkBankAccountBody = z.strictObject({
  accountNumber: z.string().regex(/^[0-9]{6,20}$/, 'Nomor rekening hanya berisi angka'),
  phone: phoneRule(),
});
