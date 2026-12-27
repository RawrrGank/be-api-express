import { z } from 'zod';
import { env } from '../../config/env.js';
import { OtpPurpose } from '../../constants/enums.js';

// Skema request modul auth, mengikuti components.schemas (B1 Auth) di docs/openapi/components/schemas.yaml.
// Semua request auth `additionalProperties: false` → strictObject (field asing → 422 NOT_ALLOWED).

const PHONE_REGEX = /^08[0-9]{8,13}$/;
const OTP_REGEX = /^[0-9]{6}$/;

const email = () => z.email('Format email tidak valid').max(255).toLowerCase();
const otp = () => z.string().regex(OTP_REGEX, 'OTP harus 6 digit angka');

// AUTH-01: minimal 8 karakter, berisi huruf dan angka. Batas atas mencegah hashing input raksasa.
export const passwordRule = () =>
  z
    .string()
    .min(8, 'Password minimal 8 karakter')
    .max(128, 'Password maksimal 128 karakter')
    .regex(/[A-Za-z]/, 'Password harus berisi huruf')
    .regex(/[0-9]/, 'Password harus berisi angka');

export const registerBody = z.strictObject({
  name: z.string().trim().min(1, 'Nama wajib diisi').max(100),
  email: email(),
  phone: z.string().regex(PHONE_REGEX, 'Nomor HP harus diawali 08 dan berisi 10–15 digit'),
  password: passwordRule(),
});

export const otpVerifyBody = z.strictObject({
  email: email(),
  otp: otp(),
  purpose: z.enum(Object.values(OtpPurpose)),
});

export const otpResendBody = z.strictObject({
  email: email(),
  purpose: z.enum(Object.values(OtpPurpose)),
});

export const loginBody = z.strictObject({
  identifier: z.string().trim().min(1, 'Email atau nomor HP wajib diisi').max(255),
  password: z.string().min(1, 'Password wajib diisi').max(128),
});

export const cashierLoginBody = z.strictObject({
  username: z.string().trim().toLowerCase().min(1, 'Username wajib diisi').max(50),
  password: z.string().min(1, 'Password wajib diisi').max(128),
  outletCode: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9]{4}-[0-9]{2}$/, 'Kode outlet tidak valid')
    .optional()
    .refine((value) => !env.auth.requireCashierOutlet || Boolean(value), 'Kode outlet wajib diisi'),
});

export const nasabahLoginBody = z.strictObject({
  username: z.string().trim().toLowerCase().min(1, 'Username wajib diisi').max(50),
  password: z.string().min(1, 'Password wajib diisi').max(128),
});

export const refreshBody = z.strictObject({
  refreshToken: z.string().min(1, 'Refresh token wajib diisi').max(200),
});

export const logoutBody = refreshBody;

export const forgotPasswordBody = z.strictObject({
  email: email(),
});

export const resetPasswordBody = z.strictObject({
  email: email(),
  otp: otp(),
  newPassword: passwordRule(),
});

export const changePasswordBody = z.strictObject({
  oldPassword: z.string().min(1, 'Password lama wajib diisi').max(128),
  newPassword: passwordRule(),
});

export const firebaseTokenBody = z.strictObject({
  outletId: z.uuid('outletId harus UUID'),
});
