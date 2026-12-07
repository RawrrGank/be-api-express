import { z } from 'zod';

// Skema request modul auth, mengikuti components.schemas di docs/openapi.yaml.

const PHONE_REGEX = /^(\+62|62|0)8[0-9]{8,12}$/;
const PASSWORD_REGEX = /^(?=.*[A-Za-z])(?=.*[0-9]).{8,72}$/;

// Nomor HP disimpan dalam format 08xxxxxxxxxx.
const normalizePhone = (phone) => phone.replace(/^(\+62|62)/, '0');

export const registerBody = z.object({
  name: z.string().trim().min(3, 'Nama minimal 3 karakter').max(100),
  email: z.email('Format email tidak valid').max(150).toLowerCase(),
  phone: z.string().regex(PHONE_REGEX, 'Nomor HP tidak valid').transform(normalizePhone),
  password: z.string().regex(PASSWORD_REGEX, 'Password minimal 8 karakter dan berisi huruf serta angka'),
});

export const loginBody = z.object({
  identifier: z.string().trim().min(1, 'Email atau nomor HP wajib diisi'),
  password: z.string().min(1, 'Password wajib diisi'),
});
