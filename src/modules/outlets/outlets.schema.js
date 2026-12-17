import { z } from 'zod';
import { OutletStatus } from '../../constants/enums.js';
import { paginationQuery } from '../../utils/pagination.js';

// Skema request outlet (components.schemas.Outlet*, PRD v2.2 §3.15). Skema perubahan-OTP menyusul di Tahap 3b.

export const listOutletsQuery = z.strictObject({
  status: z.enum(Object.values(OutletStatus)).optional(),
});

export const outletHistoryQuery = paginationQuery;

// --- Backoffice: outlet per merchant (components.schemas.OutletStatusRequest). ---

export const merchantOutletParams = z.strictObject({ merchantId: z.uuid('merchantId harus UUID') });
export const merchantOutletItemParams = z.strictObject({
  merchantId: z.uuid('merchantId harus UUID'),
  outletId: z.uuid('outletId harus UUID'),
});

/** Alasan wajib: perubahan admin tanpa OTP harus bisa diaudit (BC-33). */
export const outletStatusBody = z.strictObject({
  status: z.enum(Object.values(OutletStatus)),
  reason: z.string().trim().min(1, 'Alasan wajib diisi').max(500, 'Alasan maksimal 500 karakter'),
});

// --- Perubahan outlet via OTP (OUT-07). Discriminated union sesuai components.schemas.OutletChangeRequest. ---

const outletName = () => z.string().trim().min(3, 'Nama outlet minimal 3 karakter').max(40, 'Nama outlet maksimal 40 karakter');
const displayNameQris = () =>
  z
    .string()
    .trim()
    .max(25, 'Nama tampilan QRIS maksimal 25 karakter')
    .regex(/^[A-Za-z0-9 .,-]+$/, 'Nama tampilan QRIS hanya huruf, angka, spasi, titik, koma, tanda hubung');
const address = () => z.string().trim().min(1, 'Alamat wajib diisi').max(500, 'Alamat maksimal 500 karakter');
const cityCode = () => z.string().trim().min(1, 'Kode kota wajib diisi').max(20);
const location = () => z.strictObject({ lat: z.number(), lng: z.number() });
const accountId = () => z.uuid('settlementAccountId harus UUID');

const createData = z.strictObject({
  name: outletName(),
  displayNameQris: displayNameQris(),
  address: address(),
  cityCode: cityCode(),
  location: location(),
  settlementAccountId: accountId(),
});

const updateData = z
  .strictObject({
    name: outletName().optional(),
    displayNameQris: displayNameQris().optional(),
    address: address().optional(),
    cityCode: cityCode().optional(),
    location: location().optional(),
  })
  .refine((d) => Object.values(d).some((v) => v !== undefined), { message: 'Isi minimal satu field yang diubah' });

export const outletChangeBody = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('CREATE'), data: createData }),
  z.strictObject({ type: z.literal('UPDATE'), outletId: z.uuid('outletId harus UUID'), data: updateData }),
  z.strictObject({
    type: z.literal('CHANGE_ACCOUNT'),
    outletId: z.uuid('outletId harus UUID'),
    data: z.strictObject({ settlementAccountId: accountId() }),
  }),
  z.strictObject({ type: z.literal('DEACTIVATE'), outletId: z.uuid('outletId harus UUID') }),
  z.strictObject({ type: z.literal('ACTIVATE'), outletId: z.uuid('outletId harus UUID') }),
]);

export const outletChangeConfirmBody = z.strictObject({
  otp: z.string().regex(/^[0-9]{6}$/, 'OTP harus 6 digit angka'),
});
