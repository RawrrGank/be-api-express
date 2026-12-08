import { createHmac, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Router } from 'express';
import { env } from '../config/env.js';
import { AppError } from '../utils/app-error.js';
import { toJakartaIso } from '../utils/datetime.js';
import { deleteObject, putObject, signedGetUrl } from './r2.js';

/**
 * Penyimpanan berkas privat (KYC/KYB) dengan signed URL berumur pendek (BC-32, ONB-11).
 *
 * Driver (env.storage.provider):
 * - r2    : Cloudflare R2 (produksi).
 * - local : folder lokal (env.storage.localDir) untuk dev/test tanpa kredensial R2. Signed URL menunjuk ke
 *           route `/_files` di server ini, ditandatangani HMAC + kedaluwarsa. Dilarang di production (env.js).
 */

const isLocal = () => env.storage.provider === 'local';

const localPath = (bucket, key) => {
  const root = path.resolve(env.storage.localDir);
  const full = path.resolve(root, bucket, key);
  if (!full.startsWith(root + path.sep)) throw new Error('key berkas tidak valid');
  return full;
};

const localSignature = (bucket, key, exp) =>
  createHmac('sha256', `local-files:${env.jwt.accessSecret ?? 'dev'}`).update(`${bucket}/${key}:${exp}`).digest('hex');

export const putFile = async ({ bucket, key, body, contentType }) => {
  if (!isLocal()) return putObject(bucket, key, body, contentType);
  const file = localPath(bucket, key);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, body);
  await writeFile(`${file}.meta`, contentType);
  return key;
};

/** Hapus berkas (idempoten; galat penyimpanan hanya dicatat). */
export const deleteFile = async ({ bucket, key }) => {
  try {
    if (!isLocal()) return await deleteObject(bucket, key);
    await rm(localPath(bucket, key), { force: true });
    await rm(`${localPath(bucket, key)}.meta`, { force: true });
  } catch (err) {
    console.error(`Gagal menghapus berkas ${bucket}/${key}:`, err.message);
  }
};

/** Signed URL GET → { url, expiresAt } (components.schemas.SignedUrlResult). */
export const signedFileUrl = async ({ bucket, key, ttlSec = env.storage.signedUrlTtl }) => {
  const expiresAt = new Date(Date.now() + ttlSec * 1000);
  if (!isLocal()) {
    return { url: await signedGetUrl(bucket, key, ttlSec), expiresAt: toJakartaIso(expiresAt) };
  }
  const exp = Math.floor(expiresAt.getTime() / 1000);
  const params = new URLSearchParams({ exp: String(exp), sig: localSignature(bucket, key, exp) });
  const url = `${env.appBaseUrl}/_files/${encodeURIComponent(bucket)}/${key.split('/').map(encodeURIComponent).join('/')}?${params}`;
  return { url, expiresAt: toJakartaIso(expiresAt) };
};

/** Router penyaji berkas driver local (di-mount di app.js hanya bila driver local). */
export const localFilesRouter = () => {
  const router = Router();
  router.get('/:bucket/*key', async (req, res) => {
    const { bucket } = req.params;
    const key = [].concat(req.params.key).join('/');
    const exp = Number(req.query.exp);
    const sig = String(req.query.sig ?? '');
    const expected = localSignature(bucket, key, exp);
    const valid =
      Number.isFinite(exp) &&
      exp * 1000 > Date.now() &&
      sig.length === expected.length &&
      timingSafeEqual(Buffer.from(sig), Buffer.from(expected));
    if (!valid) throw AppError.forbidden('URL berkas tidak valid atau kedaluwarsa');

    let body;
    let contentType;
    try {
      body = await readFile(localPath(bucket, key));
      contentType = await readFile(`${localPath(bucket, key)}.meta`, 'utf8');
    } catch {
      throw AppError.notFound('Berkas tidak ditemukan');
    }
    res.set({ 'Content-Type': contentType, 'Cache-Control': 'private, no-store' }).send(body);
  });
  return router;
};
