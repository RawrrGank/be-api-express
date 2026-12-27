import { z } from 'zod';
import { parseWindows } from '../modules/settlement/settlement.constants.js';

// Variabel yang belum dipakai dibuat opsional dulu; jadikan wajib saat modul pemakainya diimplementasikan.
const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'staging', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(3000),
  API_PREFIX: z.string().default('/api/v1'),
  CORS_ORIGINS: z.string().default('*'),
  TZ_APP: z.string().default('Asia/Jakarta'),

  // Auth (AUTH-03): access 15 menit, refresh 7 hari (OWNER/backoffice) & 12 jam (CASHIER)
  JWT_ACCESS_SECRET: z.string().optional(),
  JWT_ACCESS_TTL: z.coerce.number().int().positive().default(900),
  JWT_REFRESH_TTL: z.coerce.number().int().positive().default(604800),
  JWT_CASHIER_REFRESH_TTL: z.coerce.number().int().positive().default(43200),
  CASHIER_LOGIN_REQUIRE_OUTLET: z.enum(['true', 'false']).default('false'),

  // Enkripsi kolom sensitif (NIK, rekening) & hash dedup (BC-32/35) — 32 byte (hex 64 / base64)
  ENCRYPTION_KEY: z.string().optional(),
  HASH_KEY: z.string().optional(),

  // Webhook QRIS (SNAP BI, QR-05). Secret = clientSecret HMAC-SHA512 notifikasi.
  QRIS_WEBHOOK_SECRET: z.string().optional(),
  QRIS_WEBHOOK_TOLERANCE_SEC: z.coerce.number().int().positive().default(300),
  // clientId penyedia (X-CLIENT-KEY / X-PARTNER-ID) + public key RSA penyedia (PEM; boleh "\n" ter-escape)
  SNAP_CLIENT_ID: z.string().optional(),
  SNAP_PROVIDER_PUBLIC_KEY: z.string().optional(),
  SNAP_ACCESS_TOKEN_TTL: z.coerce.number().int().positive().default(900),
  // Penyedia QRIS / simulator untuk inquiry qr-mpm-query (POS-14, QR-06). Kosong = inquiry tidak tersedia.
  QRIS_PROVIDER_BASE_URL: z.url().optional(),
  QRIS_PROVIDER_TIMEOUT_MS: z.coerce.number().int().positive().default(10000),
  // Job kedaluwarsa QRIS dinamis (QR-06): interval detik.
  QRIS_EXPIRY_JOB_INTERVAL_SEC: z.coerce.number().int().positive().default(60),
  // QRIS CPM (QR-16): batas nominal per transaksi (selaras Livin' Rp5jt), TTL pending sebelum FAILED,
  // dan jumlah poll qr-cpm-query singkat saat request bila penyedia balas pending (03).
  CPM_MAX_AMOUNT: z.coerce.number().int().positive().default(5_000_000),
  CPM_PENDING_TTL_SEC: z.coerce.number().int().positive().default(120),
  CPM_SYNC_POLL_ATTEMPTS: z.coerce.number().int().nonnegative().default(3),

  // Settlement simulasi (STL-01): 5x sehari pada jam WIB berikut (HH:MM, dipisah koma) & interval cek job (detik).
  SETTLEMENT_WINDOWS_WIB: z
    .string()
    .regex(/^\s*([01]\d|2[0-3]):[0-5]\d(\s*,\s*([01]\d|2[0-3]):[0-5]\d)*\s*$/, 'format HH:MM[,HH:MM...]')
    .default('08:00,11:00,14:00,17:00,20:00'),
  SETTLEMENT_JOB_INTERVAL_SEC: z.coerce.number().int().positive().default(60),

  // Email transaksional via Brevo (OTP, laporan settlement NOTIF-06). Kosong = email tidak dikirim (lihat lib/mailer.js).
  BREVO_API_KEY: z.string().optional(),
  BREVO_API_URL: z.url().default('https://api.brevo.com/v3/smtp/email'),
  MAIL_FROM_EMAIL: z.email().optional(),
  MAIL_FROM_NAME: z.string().default('wondr Merchant'),
  MAIL_TIMEOUT_MS: z.coerce.number().int().positive().default(10000),

  // Service account Firebase (berkas JSON → base64) untuk token template catatan (POS-20).
  // Isinya diperiksa di lib/firebase-token.js, bukan di sini: nilai rusak tidak boleh mematikan server.
  FIREBASE_SERVICE_ACCOUNT_B64: z.string().optional(),

  // Oracle
  DB_USER: z.string().optional(),
  DB_PASSWORD: z.string().optional(),
  DB_CONNECT_STRING: z.string().optional(),

  // Redis
  REDIS_URL: z.string().optional(),

  // Cloudflare R2 (S3-compatible)
  R2_ACCOUNT_ID: z.string().optional(),
  R2_ENDPOINT: z.url().optional(), // default: https://<R2_ACCOUNT_ID>.r2.cloudflarestorage.com
  R2_ACCESS_KEY_ID: z.string().optional(),
  R2_SECRET_ACCESS_KEY: z.string().optional(),
  R2_BUCKET_KYC: z.string().default('wondr-kyc-private'),
  R2_BUCKET_PRODUCTS: z.string().default('wondr-products'),
  R2_BUCKET_QRIS: z.string().default('wondr-qris'),
  R2_PUBLIC_URL_PRODUCTS: z.url().optional(), // domain publik bucket produk (r2.dev / custom domain)
  R2_SIGNED_URL_TTL: z.coerce.number().int().positive().max(604800).default(300),

  // Penyimpanan berkas: r2 (default bila kredensial R2 lengkap) atau local (dev/test; dilarang di production).
  STORAGE_DRIVER: z.enum(['r2', 'local']).optional(),
  STORAGE_LOCAL_DIR: z.string().default('.storage'),
  // Basis URL publik server ini (dipakai signed URL driver local).
  APP_BASE_URL: z.url().optional(),
});

// Variabel yang ditulis kosong di .env (mis. `R2_ENDPOINT=`) dianggap tidak diisi.
const raw = Object.fromEntries(Object.entries(process.env).filter(([, v]) => v !== ''));
const parsed = schema.safeParse(raw);
if (!parsed.success) {
  console.error('Konfigurasi environment tidak valid:', z.flattenError(parsed.error).fieldErrors);
  process.exit(1);
}

const e = parsed.data;

// Fail-fast: secret wajib lengkap di produksi (di dev/test boleh kosong agar mudah dijalankan).
if (e.NODE_ENV === 'production') {
  const requiredInProd = [
    'JWT_ACCESS_SECRET',
    'ENCRYPTION_KEY',
    'HASH_KEY',
    'QRIS_WEBHOOK_SECRET',
    'DB_USER',
    'DB_PASSWORD',
    'DB_CONNECT_STRING',
    'REDIS_URL',
  ];
  const missing = requiredInProd.filter((k) => !e[k]);
  if (missing.length) {
    console.error('Secret wajib tidak lengkap di production:', missing.join(', '));
    process.exit(1);
  }
}

// Email tidak fail-fast (server tetap jalan), tapi diperingatkan jelas: OTP & laporan settlement tidak terkirim.
if (e.NODE_ENV === 'production' && !(e.BREVO_API_KEY && e.MAIL_FROM_EMAIL)) {
  console.warn('[env] BREVO_API_KEY / MAIL_FROM_EMAIL belum di-set: email OTP & laporan settlement TIDAK terkirim.');
}

const r2Configured = Boolean(
  (e.R2_ENDPOINT || e.R2_ACCOUNT_ID) && e.R2_ACCESS_KEY_ID && e.R2_SECRET_ACCESS_KEY,
);
const storageDriver = e.STORAGE_DRIVER ?? (r2Configured ? 'r2' : 'local');
if (storageDriver === 'local' && e.NODE_ENV === 'production') {
  console.error('STORAGE_DRIVER=local tidak boleh dipakai di production; konfigurasi R2 wajib (BC-32).');
  process.exit(1);
}

export const env = {
  nodeEnv: e.NODE_ENV,
  isProd: e.NODE_ENV === 'production',
  port: e.PORT,
  apiPrefix: e.API_PREFIX,
  corsOrigins: e.CORS_ORIGINS === '*' ? '*' : e.CORS_ORIGINS.split(',').map((s) => s.trim()),
  timezone: e.TZ_APP,
  jwt: {
    accessSecret: e.JWT_ACCESS_SECRET,
    accessTtl: e.JWT_ACCESS_TTL,
    refreshTtl: e.JWT_REFRESH_TTL,
    cashierRefreshTtl: e.JWT_CASHIER_REFRESH_TTL,
  },
  auth: {
    requireCashierOutlet: e.CASHIER_LOGIN_REQUIRE_OUTLET === 'true',
  },
  security: {
    encryptionKey: e.ENCRYPTION_KEY,
    nikHashKey: e.HASH_KEY,
  },
  qris: {
    webhookSecret: e.QRIS_WEBHOOK_SECRET,
    webhookToleranceSec: e.QRIS_WEBHOOK_TOLERANCE_SEC,
    snapClientId: e.SNAP_CLIENT_ID,
    snapProviderPublicKey: e.SNAP_PROVIDER_PUBLIC_KEY?.replace(/\\n/g, '\n'),
    snapAccessTokenTtl: e.SNAP_ACCESS_TOKEN_TTL,
    providerBaseUrl: e.QRIS_PROVIDER_BASE_URL?.replace(/\/$/, ''),
    providerTimeoutMs: e.QRIS_PROVIDER_TIMEOUT_MS,
    expiryJobIntervalSec: e.QRIS_EXPIRY_JOB_INTERVAL_SEC,
    cpmMaxAmount: e.CPM_MAX_AMOUNT,
    cpmPendingTtlSec: e.CPM_PENDING_TTL_SEC,
    cpmSyncPollAttempts: e.CPM_SYNC_POLL_ATTEMPTS,
  },
  settlement: {
    // Menit sejak 00:00 WIB, urut naik & unik, mis. [480, 660, 840, 1020, 1200].
    windows: parseWindows(e.SETTLEMENT_WINDOWS_WIB),
    jobIntervalSec: e.SETTLEMENT_JOB_INTERVAL_SEC,
  },
  mail: {
    brevoApiKey: e.BREVO_API_KEY,
    brevoApiUrl: e.BREVO_API_URL,
    fromEmail: e.MAIL_FROM_EMAIL,
    fromName: e.MAIL_FROM_NAME,
    timeoutMs: e.MAIL_TIMEOUT_MS,
  },
  firebase: { serviceAccountB64: e.FIREBASE_SERVICE_ACCOUNT_B64 },
  db: {
    user: e.DB_USER,
    password: e.DB_PASSWORD,
    connectString: e.DB_CONNECT_STRING,
  },
  redis: { url: e.REDIS_URL },
  appBaseUrl: e.APP_BASE_URL ?? `http://localhost:${e.PORT}`,
  storage: {
    provider: storageDriver,
    localDir: e.STORAGE_LOCAL_DIR,
    region: 'auto', // R2 selalu memakai region "auto"
    endpoint: e.R2_ENDPOINT ?? (e.R2_ACCOUNT_ID ? `https://${e.R2_ACCOUNT_ID}.r2.cloudflarestorage.com` : undefined),
    accessKeyId: e.R2_ACCESS_KEY_ID,
    secretAccessKey: e.R2_SECRET_ACCESS_KEY,
    buckets: {
      kyc: e.R2_BUCKET_KYC, // privat, akses hanya lewat signed URL
      products: e.R2_BUCKET_PRODUCTS,
      qris: e.R2_BUCKET_QRIS,
    },
    publicUrlProducts: e.R2_PUBLIC_URL_PRODUCTS,
    signedUrlTtl: e.R2_SIGNED_URL_TTL, // kontrak: 5 menit
  },
};
