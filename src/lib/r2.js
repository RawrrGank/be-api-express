import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { env } from '../config/env.js';

// Cloudflare R2 (S3-compatible). Berkas KYC/KYB privat → akses hanya via signed URL (BC-32).
let s3;

export const getR2 = () => {
  if (!s3) {
    s3 = new S3Client({
      region: env.storage.region,
      endpoint: env.storage.endpoint,
      credentials: {
        accessKeyId: env.storage.accessKeyId,
        secretAccessKey: env.storage.secretAccessKey,
      },
      forcePathStyle: true,
    });
  }
  return s3;
};

/** Unggah objek privat. */
export const putObject = async (bucket, key, body, contentType) => {
  await getR2().send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: body, ContentType: contentType }));
  return key;
};

/** Hapus objek (idempoten). */
export const deleteObject = async (bucket, key) => {
  await getR2().send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
};

/** Signed URL GET berumur `ttl` detik (default env, kontrak 5 menit) — BC-32/ONB-11. */
export const signedGetUrl = (bucket, key, ttl = env.storage.signedUrlTtl) =>
  getSignedUrl(getR2(), new GetObjectCommand({ Bucket: bucket, Key: key }), { expiresIn: ttl });
