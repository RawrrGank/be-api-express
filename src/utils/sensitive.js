import { env } from '../config/env.js';
import { decrypt, encrypt, keyedHash } from './crypto.js';

/**
 * Data sensitif (NIK, nomor rekening): enkripsi per kolom (BC-35), hash berkunci untuk dedup NIK (BC-08),
 * dan masking untuk tampilan (BC-32). Kunci dari ENCRYPTION_KEY / HASH_KEY.
 */

const requireKey = (value, name) => {
  if (!value) throw new Error(`${name} belum di-set; wajib untuk menyimpan data sensitif (BC-35)`);
  return value;
};

export const encryptField = (plain) =>
  plain == null ? null : encrypt(plain, requireKey(env.security.encryptionKey, 'ENCRYPTION_KEY'));

export const decryptField = (cipher) =>
  cipher == null ? null : decrypt(cipher, requireKey(env.security.encryptionKey, 'ENCRYPTION_KEY'));

/** Hash deterministik NIK untuk cek pengajuan ganda tanpa NIK asli (BC-35). */
export const nikHash = (nik) => keyedHash(nik, requireKey(env.security.nikHashKey, 'HASH_KEY'));

/** Hash deterministik nomor rekening simulasi untuk lookup & cek unik tanpa nomor asli (BC-46). */
export const accountNoHash = (accountNo) =>
  keyedHash(`acct:${accountNo}`, requireKey(env.security.nikHashKey, 'HASH_KEY'));

/** Sisakan `head` digit depan & `tail` digit belakang: 3201********0001. */
export const maskDigits = (value, head = 4, tail = 4) => {
  if (value == null) return null;
  const s = String(value);
  if (s.length <= head + tail) return '*'.repeat(s.length);
  return `${s.slice(0, head)}${'*'.repeat(s.length - head - tail)}${s.slice(-tail)}`;
};

export const maskEncrypted = (cipher) => maskDigits(decryptField(cipher));
