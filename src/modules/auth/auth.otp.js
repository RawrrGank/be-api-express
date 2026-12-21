import { createHash, randomInt, timingSafeEqual } from 'node:crypto';
import { OtpPurpose, OtpPurposeInternal } from '../../constants/enums.js';
import { getRedis } from '../../lib/redis.js';

/**
 * Penyimpanan OTP di Redis (AUTH-02, AUTH-04). Hanya hash OTP yang disimpan.
 * - REGISTRATION   : berlaku 5 menit.
 * - PASSWORD_RESET : berlaku 15 menit, sekali pakai.
 * - Pengiriman (awal + kirim ulang) dibatasi 1 + 3 kali per jendela 15 menit per email & tujuan.
 * - Salah tebak maksimal 5x; setelahnya OTP hangus (harus kirim ulang) — cegah brute force 6 digit.
 */

export const OTP_TTL_SEC = Object.freeze({
  [OtpPurpose.REGISTRATION]: 5 * 60,
  [OtpPurpose.PASSWORD_RESET]: 15 * 60,
  [OtpPurposeInternal.OUTLET_CHANGE]: 5 * 60, // perubahan outlet hangus 5 menit (OUT-07)
});
export const OTP_SEND_WINDOW_SEC = 15 * 60;
export const OTP_MAX_SENDS_PER_WINDOW = 1 + 3;
export const OTP_MAX_ATTEMPTS = 5;

export const OtpCheck = Object.freeze({ VALID: 'VALID', INVALID: 'INVALID', EXPIRED: 'EXPIRED' });

const otpKey = (purpose, email) => `otp:${purpose}:${email}`;
const sendsKey = (purpose, email) => `otp-sends:${purpose}:${email}`;
const attemptsKey = (purpose, email) => `otp-attempts:${purpose}:${email}`;

const hashOtp = (otp) => createHash('sha256').update(otp).digest();

export const generateOtp = () => String(randomInt(0, 1_000_000)).padStart(6, '0');

/**
 * Hitung satu pengiriman OTP. Mengembalikan { allowed, retryAfterSec } —
 * retryAfterSec = sisa jendela bila kuota habis.
 */
export const registerSend = async (purpose, email) => {
  const redis = getRedis();
  const key = sendsKey(purpose, email);
  const count = await redis.incr(key);
  if (count === 1) await redis.expire(key, OTP_SEND_WINDOW_SEC);
  if (count <= OTP_MAX_SENDS_PER_WINDOW) return { allowed: true, retryAfterSec: 0 };
  const ttl = await redis.ttl(key);
  return { allowed: false, retryAfterSec: ttl > 0 ? ttl : OTP_SEND_WINDOW_SEC };
};

/** Simpan OTP baru (menimpa OTP lama untuk tujuan yang sama) dan nolkan hitungan tebakan. */
export const storeOtp = async (purpose, email, otp) => {
  const ttl = OTP_TTL_SEC[purpose];
  const redis = getRedis();
  await redis.set(otpKey(purpose, email), JSON.stringify({ hash: hashOtp(otp).toString('hex') }), { EX: ttl });
  await redis.del(attemptsKey(purpose, email));
  return ttl;
};

/**
 * Periksa OTP. `consume` = hapus bila valid (sekali pakai).
 * Setiap tebakan dihitung dengan INCR atomik SEBELUM dibandingkan, jadi tebakan paralel tidak bisa melewati
 * OTP_MAX_ATTEMPTS; tebakan ke-5 yang salah menghanguskan OTP.
 */
export const checkOtp = async (purpose, email, otp, { consume = true } = {}) => {
  const redis = getRedis();
  const key = otpKey(purpose, email);
  const raw = await redis.get(key);
  if (!raw) return OtpCheck.EXPIRED;

  const aKey = attemptsKey(purpose, email);
  const attempts = await redis.incr(aKey);
  if (attempts === 1) await redis.expire(aKey, OTP_TTL_SEC[purpose]);
  if (attempts > OTP_MAX_ATTEMPTS) {
    await redis.del([key, aKey]);
    return OtpCheck.EXPIRED;
  }

  const matches = timingSafeEqual(Buffer.from(JSON.parse(raw).hash, 'hex'), hashOtp(otp));
  if (matches) {
    if (!consume) {
      await redis.decr(aKey); // cek tanpa memakai (PASSWORD_RESET) tidak menghabiskan jatah tebakan
      return OtpCheck.VALID;
    }
    // DEL mengembalikan 1 hanya untuk pemanggil pertama → OTP tidak bisa dipakai dua kali secara paralel.
    if ((await redis.del(key)) !== 1) return OtpCheck.EXPIRED;
    await redis.del(aKey);
    return OtpCheck.VALID;
  }

  if (attempts >= OTP_MAX_ATTEMPTS) await redis.del([key, aKey]);
  return OtpCheck.INVALID;
};

export const deleteOtp = (purpose, email) => getRedis().del([otpKey(purpose, email), attemptsKey(purpose, email)]);
