import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { env } from '../../config/env.js';
import { MerchantStatus, OtpPurpose, Role } from '../../constants/enums.js';
import { ErrorCode, FieldErrorCode } from '../../constants/error-codes.js';
import { createNoteToken, isFirebaseConfigured } from '../../lib/firebase-token.js';
import { sendMail } from '../../lib/mailer.js';
import { withTransaction } from '../../lib/oracle.js';
import { getRedis } from '../../lib/redis.js';
import { markSessionsRevoked, RevokeReason } from '../../lib/session-revocation.js';
import { resolveOutletId, signAccessToken } from '../../middlewares/auth.js';
import { AppError } from '../../utils/app-error.js';
import { hashPassword, verifyPassword } from '../../utils/password.js';
import { toAuthSession, toTokenPair, toUserProfile } from './auth.mapper.js';
import * as otpStore from './auth.otp.js';
import * as repo from './auth.repository.js';

// AUTH-06: 5x gagal berturut-turut → login dikunci 15 menit (OWNER & CASHIER).
export const MAX_FAILED_LOGINS = 5;
export const LOCK_DURATION_SEC = 15 * 60;

// Hash pembanding untuk akun yang tidak ada: waktu respons tetap setara (tidak membocorkan akun terdaftar).
const dummyHash = hashPassword(randomBytes(16).toString('hex'));

const hashToken = (token) => createHash('sha256').update(token).digest('hex');
const newRefreshToken = () => `rt_${randomBytes(32).toString('base64url')}`;
const rotatedKey = (tokenHash) => `auth:rt-rotated:${tokenHash}`;

/** AUTH-03: refresh OWNER/backoffice 7 hari, CASHIER 12 jam. */
const refreshTtlFor = (role) => (role === Role.CASHIER ? env.jwt.cashierRefreshTtl : env.jwt.refreshTtl);

const issueAccessToken = (user, sessionId) =>
  signAccessToken({
    userId: user.id,
    role: user.role,
    merchantId: user.merchantId,
    outletId: user.role === Role.CASHIER ? user.outletId : null,
    sessionId,
  });

/** Denylist access token setelah commit; kegagalan Redis tidak membatalkan operasi yang sudah tersimpan. */
const announceRevoked = async (sessionIds, reason) => {
  try {
    await markSessionsRevoked(sessionIds, reason);
  } catch (err) {
    console.error('Gagal menandai sesi dicabut di Redis:', err.message);
  }
};

// ---------------- Galat ----------------

const invalidCredentials = () => AppError.unauthorized('Kredensial salah', ErrorCode.INVALID_CREDENTIALS);
const invalidRefreshToken = () =>
  AppError.unauthorized('Refresh token tidak valid atau kedaluwarsa, silakan login ulang', ErrorCode.REFRESH_TOKEN_INVALID);
const accountLocked = (retryAfterSec) =>
  AppError.tooManyRequests(
    retryAfterSec,
    'Akun terkunci sementara karena terlalu banyak percobaan login gagal. Coba lagi nanti',
    ErrorCode.ACCOUNT_LOCKED,
  );
const otpError = (check) =>
  check === otpStore.OtpCheck.EXPIRED
    ? AppError.validation(null, 'OTP kedaluwarsa atau tidak ditemukan, silakan kirim ulang', ErrorCode.OTP_EXPIRED)
    : AppError.validation(null, 'OTP salah', ErrorCode.OTP_INVALID);
const fieldError = (field, message) =>
  AppError.validation([{ field, code: FieldErrorCode.INVALID_VALUE, message }], message);

// ---------------- OTP ----------------

const OTP_MAIL = {
  [OtpPurpose.REGISTRATION]: { subject: 'Kode verifikasi akun wondr Merchant', action: 'memverifikasi akun' },
  [OtpPurpose.PASSWORD_RESET]: { subject: 'Kode reset password wondr Merchant', action: 'mengatur ulang password' },
};

/** Kuota kirim OTP (AUTH-02: maks 3x kirim ulang / 15 menit) → 429 OTP_RESEND_LIMIT. */
const consumeSendQuota = async (purpose, email) => {
  const { allowed, retryAfterSec } = await otpStore.registerSend(purpose, email);
  if (!allowed) {
    throw AppError.tooManyRequests(
      retryAfterSec,
      'Batas kirim ulang OTP tercapai. Coba lagi nanti',
      ErrorCode.OTP_RESEND_LIMIT,
    );
  }
};

const issueOtp = async (purpose, email) => {
  const otp = otpStore.generateOtp();
  const ttlSec = await otpStore.storeOtp(purpose, email, otp);
  const { subject, action } = OTP_MAIL[purpose];
  try {
    await sendMail({
      to: email,
      subject,
      text: `Kode OTP untuk ${action}: ${otp}. Berlaku ${ttlSec / 60} menit. Jangan bagikan kode ini kepada siapa pun.`,
    });
  } catch (err) {
    // OTP tetap tersimpan; pengguna bisa meminta kirim ulang.
    console.error('Gagal mengirim email OTP:', err.message);
  }
};

const canResetPassword = (user) => user && user.role === Role.OWNER && user.isVerified && user.isActive;

/**
 * Alasan OTP tidak dikirim (null = boleh dikirim). Respons API tetap 204 demi privasi;
 * alasan hanya dicetak di log saat development agar mudah di-debug.
 */
const otpIneligibleReason = (purpose, user) => {
  if (!user) return 'email tidak terdaftar';
  if (user.role !== Role.OWNER) return `peran ${user.role} tidak memakai OTP email`;
  if (purpose === OtpPurpose.REGISTRATION) return user.isVerified ? 'akun sudah terverifikasi' : null;
  if (!user.isVerified) return 'akun belum terverifikasi (verifikasi dulu dengan purpose REGISTRATION)';
  if (!user.isActive) return 'akun tidak aktif';
  return null;
};

/** Kirim OTP bila memenuhi syarat; bila tidak, diam (respons sama) dan beri tahu di log development. */
const issueOtpIfEligible = async (purpose, email, user) => {
  const reason = otpIneligibleReason(purpose, user);
  if (!reason) return issueOtp(purpose, email);
  if (env.nodeEnv === 'development') {
    console.info(`[mailer:dev] OTP ${purpose} TIDAK dikirim ke ${email}: ${reason}`);
  }
};

// ---------------- Login (bersama) ----------------

/** Cek kunci + password. Gagal → catat percobaan (AUTH-06). */
const verifyCredentials = async (user, password) => {
  if (!user) {
    await verifyPassword(password, await dummyHash);
    throw invalidCredentials();
  }
  if (user.lockRemainingSec > 0) throw accountLocked(user.lockRemainingSec);
  if (!(await verifyPassword(password, user.passwordHash))) {
    const lockedNow = await repo.recordFailedLogin(user.id, {
      maxAttempts: MAX_FAILED_LOGINS,
      lockSec: LOCK_DURATION_SEC,
    });
    if (lockedNow) throw accountLocked(LOCK_DURATION_SEC);
    throw invalidCredentials();
  }
};

/** Kasir hanya boleh masuk bila merchant ACTIVE dan modul POS aktif (AUTH-08, FEAT-02). */
const assertCashierMerchantUsable = async (user) => {
  const merchant = user.merchantId ? await repo.findMerchantFlags(user.merchantId) : null;
  if (!merchant) throw AppError.forbidden('Akun kasir tidak terhubung ke merchant', ErrorCode.FORBIDDEN);
  if (merchant.status !== MerchantStatus.ACTIVE) {
    throw AppError.forbidden('Merchant sedang ditangguhkan', ErrorCode.MERCHANT_SUSPENDED);
  }
  if (!merchant.posActive) throw AppError.forbidden('Modul POS merchant tidak aktif', ErrorCode.FORBIDDEN);
  if ((user.outletId && user.outletStatus !== 'ACTIVE') || (!user.outletId && env.auth.requireCashierOutlet)) {
    throw AppError.forbidden('Outlet kasir tidak aktif', ErrorCode.OUTLET_INACTIVE);
  }
};

/**
 * Buat sesi baru (SESSIONS + LOGIN_HISTORY + last_login_at) dalam satu transaksi.
 * `singleSession` (kasir, AUTH-08): sesi lain dicabut dan access token-nya langsung ditolak.
 */
const openSession = async (user, ctx, { singleSession = false } = {}) => {
  const sessionId = randomUUID();
  const refreshToken = newRefreshToken();

  const superseded = await withTransaction(async (conn) => {
    let revoked = [];
    if (singleSession) {
      await repo.lockUserRow(user.id, conn);
      const cashier = await repo.findCashierLoginState(user.id, conn);
      if (!cashier?.isActive) throw AppError.forbidden('Akun kasir nonaktif', ErrorCode.ACCOUNT_INACTIVE);
      const merchant = cashier.merchantId ? await repo.findMerchantFlags(cashier.merchantId, conn) : null;
      if (!merchant) throw AppError.forbidden('Akun kasir tidak terhubung ke merchant', ErrorCode.FORBIDDEN);
      if (merchant.status !== MerchantStatus.ACTIVE) {
        throw AppError.forbidden('Merchant sedang ditangguhkan', ErrorCode.MERCHANT_SUSPENDED);
      }
      if (!merchant.posActive) throw AppError.forbidden('Modul POS merchant tidak aktif', ErrorCode.FORBIDDEN);
      if (cashier.outletId && cashier.outletId !== user.outletId) throw invalidCredentials();
      if (!cashier.outletId) {
        if (user.outletId) {
          const outlet = await repo.findCashierOutlet(user.outletId, cashier.merchantId, conn);
          if (!outlet) throw invalidCredentials();
          await repo.assignCashierOutletIfEmpty(user.id, outlet.id, conn);
          cashier.outletId = outlet.id;
          cashier.outletCode = outlet.code;
          cashier.outletName = outlet.name;
          cashier.outletStatus = outlet.status;
        } else if (env.auth.requireCashierOutlet) {
          throw AppError.forbidden('Outlet kasir tidak aktif', ErrorCode.OUTLET_INACTIVE);
        }
      }
      if (
        cashier.outletId !== user.outletId ||
        (cashier.outletId && cashier.outletStatus !== 'ACTIVE')
      ) {
        throw AppError.forbidden('Outlet kasir tidak aktif', ErrorCode.OUTLET_INACTIVE);
      }
      revoked = await repo.revokeUserSessions(user.id, {}, conn);
    }
    await repo.createSession(
      {
        id: sessionId,
        userId: user.id,
        refreshTokenHash: hashToken(refreshToken),
        ttlSec: refreshTtlFor(user.role),
        device: ctx.device,
        ip: ctx.ip,
      },
      conn,
    );
    await repo.insertLoginHistory({ id: randomUUID(), userId: user.id, device: ctx.device, ip: ctx.ip }, conn);
    await repo.markLoginSuccess(user.id, conn);
    return revoked;
  });
  await announceRevoked(superseded, RevokeReason.SUPERSEDED);

  const fresh = (await repo.findUserById(user.id)) ?? user;
  return toAuthSession(fresh, {
    accessToken: issueAccessToken(fresh, sessionId),
    refreshToken,
    expiresIn: env.jwt.accessTtl,
  });
};

// ---------------- Endpoint ----------------

/** POST /auth/register (AUTH-01, AUTH-02) — akun OWNER belum terverifikasi + OTP ke email. */
export const register = async ({ name, email, phone, password }) => {
  // Hanya akun TERVERIFIKASI yang mengunci email/HP. Registrasi belum terverifikasi diganti oleh pendaftar baru,
  // sehingga orang lain tidak bisa "memesan" email/HP korban lalu menunggu korban memverifikasi akun berpassword penyerang.
  const pending = await repo.findUserByEmail(email);
  if (pending?.isVerified) throw AppError.conflict(ErrorCode.EMAIL_ALREADY_USED, 'Email sudah terdaftar');
  if ((await repo.findUserByPhone(phone))?.isVerified) throw AppError.conflict(ErrorCode.PHONE_ALREADY_USED, 'Nomor HP sudah terdaftar');
  // Daftar ulang email yang masih menunggu verifikasi = kirim ulang OTP → ikut kuota kirim ulang (cegah spam email).
  if (pending) await consumeSendQuota(OtpPurpose.REGISTRATION, email);

  const passwordHash = await hashPassword(password);
  let id;
  try {
    id = await withTransaction(async (conn) => {
      const reclaimedId = await repo.reclaimUnverified({ email, phone, name, passwordHash }, conn);
      if (reclaimedId) return reclaimedId;
      const newId = randomUUID();
      await repo.createUser({ id: newId, role: Role.OWNER, name, email, phone, passwordHash }, conn);
      return newId;
    });
  } catch (err) {
    // Balapan dua registrasi bersamaan → constraint unik DB (ORA-00001).
    if (err.errorNum === 1 && /UX_USERS_EMAIL/i.test(err.message)) {
      throw AppError.conflict(ErrorCode.EMAIL_ALREADY_USED, 'Email sudah terdaftar');
    }
    if (err.errorNum === 1 && /UX_USERS_PHONE/i.test(err.message)) {
      throw AppError.conflict(ErrorCode.PHONE_ALREADY_USED, 'Nomor HP sudah terdaftar');
    }
    throw err;
  }

  if (!pending) await otpStore.registerSend(OtpPurpose.REGISTRATION, email); // kiriman awal ikut kuota
  await issueOtp(OtpPurpose.REGISTRATION, email);
  return { userId: id, otpRequired: true };
};

/**
 * POST /auth/otp/verify (AUTH-02).
 * REGISTRATION: OTP dipakai & akun diverifikasi. PASSWORD_RESET: hanya dicek (tidak dipakai) agar aplikasi
 * bisa memvalidasi OTP sebelum menampilkan form password baru; OTP dipakai di /auth/password/reset.
 */
export const verifyOtp = async ({ email, otp, purpose }) => {
  const consume = purpose === OtpPurpose.REGISTRATION;
  const check = await otpStore.checkOtp(purpose, email, otp, { consume });
  if (check !== otpStore.OtpCheck.VALID) throw otpError(check);

  if (purpose === OtpPurpose.REGISTRATION) {
    const user = await repo.findUserByEmail(email);
    if (user && !user.isVerified) await repo.markVerified(user.id);
  }
};

/** POST /auth/otp/resend (AUTH-02). Respons selalu sama (tidak membocorkan email terdaftar). */
export const resendOtp = async ({ email, purpose }) => {
  await consumeSendQuota(purpose, email);
  await issueOtpIfEligible(purpose, email, await repo.findUserByEmail(email));
};

/** POST /auth/login (AUTH-03, AUTH-06, AUTH-07) — OWNER (dan akun backoffice) via email / nomor HP. */
export const login = async ({ identifier, password }, ctx) => {
  const normalized = identifier.includes('@') ? identifier.toLowerCase() : identifier;
  const user = await repo.findLoginUserByIdentifier(normalized);
  await verifyCredentials(user, password);

  if (!user.isVerified) {
    throw AppError.forbidden('Akun belum diverifikasi, silakan verifikasi OTP', ErrorCode.ACCOUNT_NOT_VERIFIED);
  }
  if (!user.isActive) throw AppError.forbidden('Akun tidak aktif', ErrorCode.ACCOUNT_INACTIVE);
  return openSession(user, ctx);
};

/** POST /auth/cashier/login (AUTH-08, AUTH-06) — username + password, satu sesi aktif. */
export const cashierLogin = async ({ username, password, outletCode }, ctx) => {
  const user = await repo.findCashierByUsername(username);
  await verifyCredentials(user, password);

  if (!user.isActive) throw AppError.forbidden('Akun kasir nonaktif', ErrorCode.ACCOUNT_INACTIVE);
  await assertCashierMerchantUsable(user);
  const outlet = user.outletId
    ? await repo.findCashierOutlet(user.outletId, user.merchantId)
    : await repo.findPrimaryOutlet(user.merchantId);
  if (
    (!outlet && (outletCode || env.auth.requireCashierOutlet)) ||
    (outletCode && outlet?.code !== outletCode)
  ) {
    const lockedNow = await repo.recordFailedLogin(user.id, {
      maxAttempts: MAX_FAILED_LOGINS,
      lockSec: LOCK_DURATION_SEC,
    });
    if (lockedNow) throw accountLocked(LOCK_DURATION_SEC);
    throw invalidCredentials();
  }
  if (outlet) {
    user.outletId = outlet.id;
    user.outletCode = outlet.code;
    user.outletName = outlet.name;
    user.outletStatus = outlet.status;
  }
  if (outlet && outlet.status !== 'ACTIVE') {
    throw AppError.forbidden('Outlet kasir tidak aktif', ErrorCode.OUTLET_INACTIVE);
  }
  return openSession(user, ctx, { singleSession: true });
};

/** POST /auth/nasabah/login (SIM-04, AUTH-06) — nasabah rekening simulasi wondr, username + password. */
export const nasabahLogin = async ({ username, password }, ctx) => {
  const user = await repo.findNasabahByUsername(username);
  await verifyCredentials(user, password);

  if (!user.isActive) throw AppError.forbidden('Akun nasabah tidak aktif', ErrorCode.ACCOUNT_INACTIVE);
  return openSession(user, ctx);
};

/**
 * POST /auth/refresh (AUTH-03) — rotasi refresh token.
 * Masa berlaku sesi TIDAK diperpanjang (kasir wajib login ulang setelah 12 jam).
 * Refresh token lama yang dipakai lagi (kemungkinan dicuri) → sesi itu dicabut.
 */
export const refresh = async ({ refreshToken }) => {
  const tokenHash = hashToken(refreshToken);
  const session = await repo.findSessionByTokenHash(tokenHash);

  if (!session) {
    const reusedSessionId = await getRedis().get(rotatedKey(tokenHash));
    if (reusedSessionId && (await repo.revokeSession(reusedSessionId))) {
      await announceRevoked([reusedSessionId], RevokeReason.TOKEN_REUSE);
    }
    throw invalidRefreshToken();
  }
  if (session.revoked || session.expired) throw invalidRefreshToken();

  const user = await repo.findUserById(session.userId);
  let usable = Boolean(user?.isActive);
  if (usable && user.role === Role.CASHIER) {
    usable = await assertCashierMerchantUsable(user).then(
      () => true,
      () => false,
    );
  }
  if (!usable) {
    await repo.revokeSession(session.id);
    await announceRevoked([session.id], RevokeReason.ACCOUNT_DISABLED);
    throw invalidRefreshToken();
  }

  const nextToken = newRefreshToken();
  if (!(await repo.rotateSessionToken(session.id, tokenHash, hashToken(nextToken)))) throw invalidRefreshToken();
  await getRedis().set(rotatedKey(tokenHash), session.id, { EX: refreshTtlFor(user.role) });

  return toTokenPair({
    accessToken: issueAccessToken(user, session.id),
    refreshToken: nextToken,
    expiresIn: env.jwt.accessTtl,
  });
};

/** POST /auth/logout (AUTH-03) — cabut sesi refresh token ini + sesi access token saat ini. */
export const logout = async ({ refreshToken }, authUser) => {
  const session = await repo.findSessionByTokenHash(hashToken(refreshToken));
  const ids = new Set();
  if (session && session.userId === authUser.userId) ids.add(session.id);
  if (authUser.sessionId) ids.add(authUser.sessionId);

  for (const id of ids) await repo.revokeSession(id);
  await announceRevoked([...ids], RevokeReason.LOGOUT);
};

/** POST /auth/logout-all (AUTH-10) — cabut semua sesi pengguna. */
export const logoutAll = async (authUser) => {
  const revoked = await repo.revokeUserSessions(authUser.userId);
  const ids = new Set(revoked);
  if (authUser.sessionId) ids.add(authUser.sessionId);
  await announceRevoked([...ids], RevokeReason.LOGOUT);
};

/** POST /auth/password/forgot (AUTH-04) — OTP reset 15 menit. Respons selalu sama demi privasi. */
export const forgotPassword = async ({ email }) => {
  await consumeSendQuota(OtpPurpose.PASSWORD_RESET, email);
  await issueOtpIfEligible(OtpPurpose.PASSWORD_RESET, email, await repo.findUserByEmail(email));
};

/** POST /auth/password/reset (AUTH-04) — OTP sekali pakai; semua sesi dicabut. */
export const resetPassword = async ({ email, otp, newPassword }) => {
  const check = await otpStore.checkOtp(OtpPurpose.PASSWORD_RESET, email, otp, { consume: true });
  if (check !== otpStore.OtpCheck.VALID) throw otpError(check);

  const user = await repo.findUserByEmail(email);
  if (!canResetPassword(user)) throw otpError(otpStore.OtpCheck.INVALID);

  const passwordHash = await hashPassword(newPassword);
  const revoked = await withTransaction(async (conn) => {
    await repo.updatePassword(user.id, { passwordHash }, conn);
    return repo.revokeUserSessions(user.id, {}, conn);
  });
  await announceRevoked(revoked, RevokeReason.PASSWORD_CHANGED);
};

/** GET /auth/me (AUTH-10/11). */
export const getMe = async (authUser) => {
  const user = await repo.findUserById(authUser.userId);
  if (!user) throw AppError.unauthorized('Akun tidak ditemukan', ErrorCode.UNAUTHENTICATED);
  return toUserProfile(user);
};

/**
 * PATCH /auth/me/password (AUTH-10/11, CSH-02) — butuh password lama.
 * Menghapus flag mustChangePassword; sesi lain dicabut, sesi saat ini tetap.
 */
export const changePassword = async (authUser, { oldPassword, newPassword }) => {
  const user = await repo.findUserById(authUser.userId);
  if (!user) throw AppError.unauthorized('Akun tidak ditemukan', ErrorCode.UNAUTHENTICATED);
  if (!(await verifyPassword(oldPassword, user.passwordHash))) throw fieldError('oldPassword', 'Password lama salah');
  if (oldPassword === newPassword) {
    throw fieldError('newPassword', 'Password baru harus berbeda dari password lama');
  }

  const passwordHash = await hashPassword(newPassword);
  const revoked = await withTransaction(async (conn) => {
    await repo.updatePassword(user.id, { passwordHash, mustChangePassword: false }, conn);
    return repo.revokeUserSessions(user.id, { exceptSessionId: authUser.sessionId }, conn);
  });
  await announceRevoked(revoked, RevokeReason.PASSWORD_CHANGED);
};

/** Firebase custom token untuk template catatan satu outlet di Firestore (POS-20). */
export const issueFirebaseToken = async (user, { outletId }) => {
  // resolveOutletId mengabaikan outletId dari CASHIER, jadi permintaan outlet lain ditolak di sini.
  // Kodenya harus FORBIDDEN: mobile me-logout kasir bila menerima 403 OUTLET_INACTIVE.
  if (user.role === Role.CASHIER && outletId !== user.outletId) {
    throw AppError.forbidden('Kasir hanya dapat membuka template di outlet penempatannya');
  }
  const allowedOutletId = await resolveOutletId(user, outletId);
  if (!isFirebaseConfigured()) {
    throw new AppError(503, ErrorCode.SERVICE_UNAVAILABLE, 'Template catatan belum tersedia: Firebase belum dikonfigurasi');
  }
  return createNoteToken({ userId: user.userId, outletId: allowedOutletId });
};

// ---------------- Antarmuka untuk modul lain ----------------

/**
 * Cabut semua sesi pengguna (dipakai modul kasir saat menonaktifkan kasir — CSH-03, dan orkestrator
 * nonaktif POS — FEAT-03). Access token yang sedang dipakai langsung ditolak.
 */
export const revokeAllSessions = async (userId, reason = RevokeReason.ACCOUNT_DISABLED, conn) => {
  const revoked = await repo.revokeUserSessions(userId, {}, conn);
  if (!conn && revoked.length) await announceRevoked(revoked, reason);
  return revoked;
};

export const announceRevokedSessions = (sessionIds, reason = RevokeReason.ACCOUNT_DISABLED) =>
  sessionIds.length ? announceRevoked(sessionIds, reason) : Promise.resolve();

/**
 * Password diset oleh admin (SIM-03: SUPER_ADMIN mereset password nasabah): wajib diganti saat login berikutnya,
 * semua sesi dicabut, kunci login dibuka.
 */
export const setPasswordByAdmin = async (userId, passwordHash) => {
  const revoked = await withTransaction(async (conn) => {
    await repo.updatePassword(userId, { passwordHash, mustChangePassword: true }, conn);
    return repo.revokeUserSessions(userId, {}, conn);
  });
  await announceRevoked(revoked, RevokeReason.PASSWORD_CHANGED);
};

/** Buka kunci login lebih awal (AUTH-06: OWNER membuka kunci akun kasir). */
export const unlockLogin = (userId) => repo.unlockUser(userId);
