import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const scryptAsync = promisify(scrypt);
const KEY_LENGTH = 64;

// Format tersimpan: scrypt$<salt hex>$<hash hex>
// Boleh diganti bcrypt/argon2 nanti; cukup ubah dua fungsi ini.
export const hashPassword = async (plain) => {
  const salt = randomBytes(16).toString('hex');
  const hash = await scryptAsync(plain, salt, KEY_LENGTH);
  return `scrypt$${salt}$${hash.toString('hex')}`;
};

export const verifyPassword = async (plain, stored) => {
  const [algo, salt, hashHex] = stored?.split('$') ?? [];
  if (algo !== 'scrypt' || !salt || !hashHex) return false;
  const expected = Buffer.from(hashHex, 'hex');
  const actual = await scryptAsync(plain, salt, expected.length);
  return timingSafeEqual(expected, actual);
};
