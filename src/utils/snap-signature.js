import { createHash, createHmac, createSign, createVerify, timingSafeEqual } from 'node:crypto';

/**
 * Tanda tangan SNAP Bank Indonesia (QR-05). Murni, tanpa I/O.
 *
 * - Access token B2B : X-SIGNATURE = base64( SHA256withRSA( privateKeyPenyedia, `${clientKey}|${X-TIMESTAMP}` ) )
 * - Notifikasi       : X-SIGNATURE = base64( HMAC-SHA512( clientSecret,
 *                        `${METHOD}:${path}:${accessToken}:${lowerhex(SHA-256(minifiedBody))}:${X-TIMESTAMP}` ) )
 */

/** Body JSON yang di-minify (tanpa spasi), urutan key dipertahankan. */
export const minifyBody = (body) => (body === undefined || body === null ? '' : JSON.stringify(body));

export const sha256Hex = (text) => createHash('sha256').update(text, 'utf8').digest('hex');

export const tokenStringToSign = (clientKey, timestamp) => `${clientKey}|${timestamp}`;

export const notifyStringToSign = ({ method, path, accessToken, body, timestamp }) =>
  `${method.toUpperCase()}:${path}:${accessToken}:${sha256Hex(minifyBody(body))}:${timestamp}`;

const safeEqual = (a, b) => {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && timingSafeEqual(x, y);
};

/** Verifikasi SHA256withRSA (base64) dengan public key PEM penyedia. */
export const verifyTokenSignature = ({ clientKey, timestamp, signature, publicKey }) => {
  try {
    const verifier = createVerify('RSA-SHA256');
    verifier.update(tokenStringToSign(clientKey, timestamp));
    return verifier.verify(publicKey, signature, 'base64');
  } catch {
    return false;
  }
};

/** Dipakai penyedia/simulator & uji: tanda tangan token dengan private key PEM. */
export const signTokenRequest = ({ clientKey, timestamp, privateKey }) =>
  createSign('RSA-SHA256').update(tokenStringToSign(clientKey, timestamp)).sign(privateKey, 'base64');

export const hmacSha512 = (secret, text) => createHmac('sha512', secret).update(text, 'utf8').digest('base64');

export const signNotify = ({ secret, ...parts }) => hmacSha512(secret, notifyStringToSign(parts));

export const verifyNotifySignature = ({ secret, signature, ...parts }) =>
  Boolean(secret && signature) && safeEqual(signNotify({ secret, ...parts }), signature);

/** X-TIMESTAMP ISO 8601 dalam toleransi (detik). */
export const isTimestampFresh = (timestamp, toleranceSec, now = Date.now()) => {
  const t = Date.parse(timestamp);
  return Number.isFinite(t) && Math.abs(now - t) <= toleranceSec * 1000;
};
