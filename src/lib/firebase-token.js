import { createPrivateKey } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';

// Firebase custom token yang ditandatangani sendiri (tanpa firebase-admin, tanpa memanggil Google):
// https://firebase.google.com/docs/auth/admin/create-custom-tokens (bagian third-party JWT library).
const AUDIENCE = 'https://identitytoolkit.googleapis.com/google.identity.identitytoolkit.v1.IdentityToolkit';
const TTL_SEC = 5 * 60;

/** Base64 berkas JSON service account → { clientEmail, privateKey }, atau null bila kosong/rusak. */
export const parseServiceAccount = (b64) => {
  if (!b64) return null;
  try {
    const { client_email: clientEmail, private_key: pem } = JSON.parse(Buffer.from(b64, 'base64').toString('utf8'));
    return clientEmail ? { clientEmail, privateKey: createPrivateKey(pem) } : null;
  } catch {
    // Galat asli sengaja tidak dicatat: pesan JSON.parse bisa memuat potongan isi kredensial.
    return null;
  }
};

export const isFirebaseConfigured = () => parseServiceAccount(env.firebase.serviceAccountB64) !== null;

/**
 * Token akses template catatan satu outlet (POS-20). Yang membatasi akses 5 menit adalah claim `noteAccessUntil`
 * yang diperiksa firestore.rules; `exp` hanya membatasi masa tukar token, bukan umur sesi Firebase.
 */
export const createNoteToken = ({ userId, outletId }) => {
  const { clientEmail, privateKey } = parseServiceAccount(env.firebase.serviceAccountB64);
  const now = Date.now();
  const iat = Math.floor(now / 1000);
  const expiresAt = now + TTL_SEC * 1000;
  const token = jwt.sign(
    {
      iss: clientEmail,
      sub: clientEmail,
      aud: AUDIENCE,
      iat,
      exp: iat + TTL_SEC,
      uid: userId,
      claims: { noteOutletId: outletId, noteAccessUntil: expiresAt },
    },
    privateKey,
    { algorithm: 'RS256' },
  );
  return { token, expiresAt };
};
