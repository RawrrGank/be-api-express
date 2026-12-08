import { z } from 'zod';
import { DocumentType } from '../../constants/enums.js';
import { DISPLAY_NAME_QRIS_REGEX, TURNOVER_BRACKETS } from './onboarding.constants.js';

// Skema request Onboarding (components.schemas.UpsertApplicationRequest, SubmitApplicationRequest).
// Validasi format ONB-02 dijalankan di setiap langkah; kelengkapan dicek saat submit (ONB-04/09).
// Objek bagian (owner/business/bankAccount) tidak `additionalProperties: false` di kontrak → field asing diabaikan.

const text = (max, label) => z.string().trim().min(1, `${label} wajib diisi`).max(max, `${label} maksimal ${max} karakter`);

const ownerSection = z.object({
  name: text(100, 'Nama'),
  nik: z.string().regex(/^[0-9]{16}$/, 'NIK harus 16 digit angka'),
  address: text(500, 'Alamat'),
});

const businessSection = z.object({
  businessName: text(150, 'Nama usaha'),
  displayNameQris: z
    .string()
    .trim()
    .regex(DISPLAY_NAME_QRIS_REGEX, 'Nama tampilan QRIS maksimal 25 karakter: huruf, angka, spasi, titik, koma, tanda hubung'),
  businessType: text(20, 'Jenis usaha'),
  city: text(20, 'Kota/kabupaten'),
  address: text(500, 'Alamat usaha'),
  location: z.object({
    lat: z.number().min(-90).max(90),
    lng: z.number().min(-180).max(180),
  }),
  monthlyTurnover: z.enum(Object.keys(TURNOVER_BRACKETS), {
    error: `Omzet per bulan harus salah satu dari: ${Object.keys(TURNOVER_BRACKETS).join(', ')}`,
  }),
  npwp: z.string().regex(/^([0-9]{15}|[0-9]{16})$/, 'NPWP harus 15 atau 16 digit angka').nullable(),
  nib: z.string().regex(/^[0-9]{13}$/, 'NIB harus 13 digit angka').nullable(),
});

const bankAccountSection = z.object({
  accountNumber: z.string().regex(/^[0-9]{6,20}$/, 'Nomor rekening hanya berisi angka'),
  accountHolderName: text(100, 'Nama pemilik rekening'),
});

/** Kirim hanya bagian/field yang diubah (ONB-01). */
export const upsertApplicationBody = z.strictObject({
  owner: ownerSection.partial().optional(),
  business: businessSection.partial().optional(),
  bankAccount: bankAccountSection.partial().optional(),
});

const mustAgree = (label) => z.boolean().refine((v) => v === true, `${label} wajib disetujui (BC-11)`);

export const submitApplicationBody = z.strictObject({
  agreeTerms: mustAgree('Syarat & ketentuan'),
  agreeDataPrivacy: mustAgree('Persetujuan pengolahan data pribadi'),
  termsVersion: z.string().trim().min(1).max(20).optional(),
  privacyVersion: z.string().trim().min(1).max(20).optional(),
});

/** Field multipart selain berkas. */
export const uploadDocumentBody = z.object({
  type: z.enum(Object.values(DocumentType), { error: 'Jenis berkas tidak dikenal' }),
});

