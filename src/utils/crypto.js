import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto';

// Enkripsi kolom sensitif (NIK, rekening) — AES-256-GCM (BC-32/35).
// Format ciphertext: v1:<iv_b64>:<tag_b64>:<ciphertext_b64>. Kunci = 32 byte (hex 64 char / base64).

const normalizeKey = (key) => {
  if (Buffer.isBuffer(key)) {
    if (key.length !== 32) throw new Error('encryption key harus 32 byte');
    return key;
  }
  const buf = Buffer.from(key, /^[0-9a-fA-F]{64}$/.test(key) ? 'hex' : 'base64');
  if (buf.length !== 32) throw new Error('encryption key harus 32 byte (64 hex / base64)');
  return buf;
};

export const encrypt = (plaintext, key) => {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', normalizeKey(key), iv);
  const ct = Buffer.concat([cipher.update(String(plaintext), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString('base64')}:${tag.toString('base64')}:${ct.toString('base64')}`;
};

export const decrypt = (payload, key) => {
  const [v, ivB64, tagB64, ctB64] = String(payload).split(':');
  if (v !== 'v1' || !ivB64 || !tagB64 || ctB64 === undefined) throw new Error('format ciphertext tidak dikenal');
  const decipher = createDecipheriv('aes-256-gcm', normalizeKey(key), Buffer.from(ivB64, 'base64'));
  decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(ctB64, 'base64')), decipher.final()]).toString('utf8');
};

/** Hash berkunci deterministik untuk dedup NIK (BC-35) — HMAC-SHA256, hex. */
export const keyedHash = (value, key) => createHmac('sha256', key).update(String(value)).digest('hex');
