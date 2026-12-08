import { randomBytes } from 'node:crypto';
import { env } from '../../config/env.js';
import { OtpPurpose, Role } from '../../constants/enums.js';
import { ErrorCode } from '../../constants/error-codes.js';
import { AppError } from '../../utils/app-error.js';
import { toJakartaIso } from '../../utils/datetime.js';
import { hashPassword, verifyPassword } from '../../utils/password.js';
import { maskEmail, toUserProfile } from './auth.mapper.js';
import * as userRepo from './auth.repository.js';

const OTP_TTL_MS = 5 * 60 * 1000;
const OTP_RESEND_DELAY_MS = 60 * 1000;
const MAX_OTP_RESENDS = 3;

/**
 * POST /auth/register (AUTH-01, AUTH-02)
 * Membuat akun OWNER yang belum terverifikasi, lalu mengirim OTP.
 */
export const register = async ({ name, email, phone, password }) => {
  if (await userRepo.findByEmail(email)) {
    throw AppError.conflict(ErrorCode.EMAIL_ALREADY_USED, 'Email sudah terdaftar');
  }
  if (await userRepo.findByPhone(phone)) {
    throw AppError.conflict(ErrorCode.PHONE_ALREADY_USED, 'Nomor HP sudah terdaftar');
  }

  await userRepo.create({
    name,
    email,
    phone,
    passwordHash: await hashPassword(password),
    role: Role.OWNER,
  });

  // TODO: buat OTP 6 digit (simpan hash-nya di Redis, TTL 5 menit) lalu kirim lewat email.
  const now = Date.now();
  return {
    purpose: OtpPurpose.REGISTRATION,
    channel: 'EMAIL',
    sentTo: maskEmail(email),
    expiresAt: toJakartaIso(new Date(now + OTP_TTL_MS)),
    resendAvailableAt: toJakartaIso(new Date(now + OTP_RESEND_DELAY_MS)),
    remainingResends: MAX_OTP_RESENDS,
  };
};

/**
 * POST /auth/login (AUTH-03, AUTH-06)
 * Login dengan email atau nomor HP.
 */
export const login = async ({ identifier, password }) => {
  // TODO (AUTH-06): kunci akun 15 menit setelah 5x gagal berturut-turut (429 ACCOUNT_LOCKED + Retry-After, lihat AppError.tooManyRequests).
  const user = await userRepo.findByIdentifier(identifier);

  // Pesan sama untuk "akun tidak ada" dan "password salah" agar tidak membocorkan akun terdaftar.
  if (!user || !(await verifyPassword(password, user.passwordHash))) {
    throw AppError.unauthorized('Email/nomor HP atau password salah', ErrorCode.INVALID_CREDENTIALS);
  }
  if (!user.isVerified) {
    throw AppError.forbidden('Akun belum diverifikasi, silakan verifikasi OTP', ErrorCode.ACCOUNT_NOT_VERIFIED);
  }
  if (!user.isActive) {
    throw AppError.forbidden('Akun tidak aktif', ErrorCode.ACCOUNT_INACTIVE);
  }

  const updated = await userRepo.update(user.id, { lastLoginAt: new Date() });
  return issueTokens(updated);
};

// TODO: ganti token acak ini dengan JWT (access) + refresh token yang disimpan dan bisa dicabut.
const issueTokens = (user) => ({
  tokenType: 'Bearer',
  accessToken: randomBytes(32).toString('base64url'),
  accessTokenExpiresIn: env.jwt.accessTtl,
  refreshToken: `rt_${randomBytes(32).toString('base64url')}`,
  refreshTokenExpiresIn: env.jwt.refreshTtl,
  user: toUserProfile(user),
});
