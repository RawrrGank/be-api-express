// Helper uji integrasi (Oracle + Redis nyata). Import modul ini PALING AWAL di file uji:
// ia menyiapkan env (NODE_ENV=test, kunci uji, storage lokal sementara) sebelum src/ dimuat.
import { mkdtempSync, rmSync } from 'node:fs';
import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import { connect } from 'node:net';
import os from 'node:os';
import path from 'node:path';

process.env.NODE_ENV = 'test';
// .env dimuat SEBELUM default kunci acak: uji berbagi DB dengan data dev (mis. rekening simulasi buatan admin),
// jadi harus memakai ENCRYPTION_KEY/HASH_KEY yang sama agar data itu bisa didekripsi. Kunci acak hanya bila .env tak ada (CI).
try {
  process.loadEnvFile('.env'); // tidak menimpa variabel yang sudah di-set
} catch {
  // CI: env dari proses.
}
process.env.JWT_ACCESS_SECRET ||= 'test-secret-xyz';
process.env.ENCRYPTION_KEY ||= randomBytes(32).toString('hex');
process.env.HASH_KEY ||= randomBytes(32).toString('hex');
process.env.STORAGE_DRIVER = 'local';
export const storageDir = mkdtempSync(path.join(os.tmpdir(), 'wondr-storage-'));
process.env.STORAGE_LOCAL_DIR = storageDir;

const { createApp } = await import('../../src/app.js');
const { env } = await import('../../src/config/env.js');
const { closeOraclePool, initOraclePool, pingOracle, query } = await import('../../src/lib/oracle.js');
const { closeRedis, initRedis, pingRedis } = await import('../../src/lib/redis.js');
const { hashPassword } = await import('../../src/utils/password.js');
const { accountNoHash, encryptField, nikHash } = await import('../../src/utils/sensitive.js');
const { default: request } = await import('supertest');

export { env, query };

// Probe TCP singkat: klien Redis/Oracle mencoba ulang lama sekali bila host mati (uji akan menggantung).
const reachable = (host, port) =>
  new Promise((resolve) => {
    const socket = connect({ host, port, timeout: 2000 });
    const done = (ok) => {
      socket.destroy();
      resolve(ok);
    };
    socket.once('connect', () => done(true));
    socket.once('error', () => done(false));
    socket.once('timeout', () => done(false));
  });

export const initInfra = async (label) => {
  try {
    const db = /^(?:\w+:\/\/)?([^:/]+)(?::(\d+))?/.exec(process.env.DB_CONNECT_STRING ?? '') ?? [];
    const redisUrl = process.env.REDIS_URL ? new URL(process.env.REDIS_URL) : null;
    if (!db[1] || !redisUrl) throw new Error('DB_CONNECT_STRING / REDIS_URL belum di-set');
    const [dbUp, redisUp] = await Promise.all([
      reachable(db[1], Number(db[2] ?? 1521)),
      reachable(redisUrl.hostname, Number(redisUrl.port || 6379)),
    ]);
    if (!dbUp || !redisUp) throw new Error(`port tidak terjangkau (oracle=${dbUp}, redis=${redisUp})`);
    await initOraclePool();
    await initRedis();
    return (await pingOracle()) && (await pingRedis());
  } catch (err) {
    console.warn(`[${label}] Oracle/Redis tidak tersedia, suite dilewati: ${err.message}`);
    return false;
  }
};

export const closeInfra = async () => {
  await closeOraclePool();
  await closeRedis();
  rmSync(storageDir, { recursive: true, force: true });
};

export const app = createApp();
export const runId = randomBytes(4).toString('hex');

const randomIp = () => `10.${randomInt(256)}.${randomInt(256)}.${randomInt(1, 255)}`;
const withPrefix = (p) => (p.startsWith('/_files') ? p : `${env.apiPrefix}${p}`);

/** Klien HTTP dengan IP acak per request (rate limit per-IP tidak saling ganggu) + token opsional. */
export const api = (token) => {
  const make = (method) => (p) => {
    const req = request(app)[method](withPrefix(p)).set('X-Forwarded-For', randomIp());
    return token ? req.set('Authorization', `Bearer ${token}`) : req;
  };
  return { get: make('get'), post: make('post'), put: make('put'), patch: make('patch'), delete: make('delete') };
};

let seq = 0;
export const uniq = () => `${runId}${++seq}`;
export const randomNik = () => `32${String(randomInt(1e9, 1e10))}${String(randomInt(1e4, 1e5))}`.slice(0, 16);

/** Buat pengguna langsung via SQL + login lewat API → { id, token, refreshToken, email }. */
export const createUser = async (createdUserIds, { role = 'OWNER', password = 'rahasia123' } = {}) => {
  const id = randomUUID();
  const email = `m2-${uniq()}@test.local`;
  await query(
    `INSERT INTO users (id, role, name, email, phone, password_hash, is_verified)
     VALUES (:id, :role, 'Budi Santoso', :email, :phone, :hash, 1)`,
    { id, role, email, phone: `08${randomInt(1e9, 1e10)}`, hash: await hashPassword(password) },
  );
  createdUserIds.add(id);
  const res = await api().post('/auth/login').send({ identifier: email, password });
  if (res.status !== 200) throw new Error(`login fixture gagal: ${JSON.stringify(res.body)}`);
  return { id, email, token: res.body.data.tokens.accessToken, refreshToken: res.body.data.tokens.refreshToken };
};

/**
 * Rekening simulasi wondr + akun NASABAH langsung via SQL (PRD 3.14). userId didaftarkan ke createdUserIds
 * agar ikut dibersihkan. Nomor rekening acak 10 digit kecuali diberikan.
 */
export const createSimAccount = async (
  createdUserIds,
  {
    holderName = 'Budi Santoso',
    accountNumber,
    phone = null,
    nik = null,
    address = null,
    status = 'ACTIVE',
    balance = 0,
    password = 'rahasia123',
    mustChangePassword = false,
  } = {},
) => {
  const id = randomUUID();
  const userId = randomUUID();
  const number = accountNumber ?? String(randomInt(1e9, 1e10));
  const username = `nsb${uniq()}`.toLowerCase();
  await query(
    `INSERT INTO users (id, role, name, username, password_hash, is_verified, is_active, must_change_password)
     VALUES (:userId, 'NASABAH', :holderName, :username, :hash, 1, :active, :mcp)`,
    {
      userId,
      holderName,
      username,
      hash: await hashPassword(password),
      active: status === 'ACTIVE' ? 1 : 0,
      mcp: mustChangePassword ? 1 : 0,
    },
  );
  createdUserIds.add(userId);
  await query(
    `INSERT INTO sim_accounts
       (id, user_id, account_no_enc, account_no_hash, holder_name, phone, nik_enc, nik_hash, address, balance, status)
     VALUES (:id, :userId, :enc, :hash, :holderName, :phone, :nikEnc, :nikHash, :address, :balance, :status)`,
    {
      id,
      userId,
      enc: encryptField(number),
      hash: accountNoHash(number),
      holderName,
      phone,
      nikEnc: nik ? encryptField(nik) : null,
      nikHash: nik ? nikHash(nik) : null,
      address,
      balance,
      status,
    },
  );
  return { id, userId, username, password, accountNumber: number };
};

/** Hapus semua jejak pengguna uji (urutan menghormati FK). */
export const cleanupUsers = async (createdUserIds) => {
  for (const id of createdUserIds) {
    const binds = { id };
    const ofMerchant = 'SELECT id FROM merchants WHERE owner_user_id = :id';
    await query(`DELETE FROM order_items WHERE order_id IN (SELECT id FROM orders WHERE merchant_id IN (${ofMerchant}))`, binds);
    await query(`DELETE FROM orders WHERE merchant_id IN (${ofMerchant})`, binds);
    await query(`DELETE FROM payments WHERE merchant_id IN (${ofMerchant})`, binds);
    await query(
      `DELETE FROM sim_account_mutations WHERE settlement_id IN (SELECT id FROM settlements WHERE merchant_id IN (${ofMerchant}))`,
      binds,
    );
    await query(`DELETE FROM settlements WHERE merchant_id IN (${ofMerchant})`, binds);
    await query(
      `DELETE FROM product_images WHERE product_id IN (
         SELECT p.id FROM products p WHERE p.merchant_id IN (SELECT id FROM merchants WHERE owner_user_id = :id)
       )`,
      binds,
    );
    await query(
      `DELETE FROM stock_history WHERE merchant_id IN (SELECT id FROM merchants WHERE owner_user_id = :id)`,
      binds,
    );
    await query(
      `DELETE FROM outlet_product_stock WHERE merchant_id IN (SELECT id FROM merchants WHERE owner_user_id = :id)`,
      binds,
    );
    await query(
      `DELETE FROM bundle_components WHERE bundle_id IN (
         SELECT p.id FROM products p WHERE p.merchant_id IN (SELECT id FROM merchants WHERE owner_user_id = :id)
       )`,
      binds,
    );
    await query(
      `DELETE FROM products WHERE merchant_id IN (SELECT id FROM merchants WHERE owner_user_id = :id)`,
      binds,
    );
    await query(
      `DELETE FROM categories WHERE merchant_id IN (SELECT id FROM merchants WHERE owner_user_id = :id)`,
      binds,
    );
    await query(
      `DELETE FROM login_history WHERE user_id IN (
         SELECT id FROM users WHERE merchant_id IN (SELECT id FROM merchants WHERE owner_user_id = :id)
       )`,
      binds,
    );
    await query(
      `DELETE FROM sessions WHERE user_id IN (
         SELECT id FROM users WHERE merchant_id IN (SELECT id FROM merchants WHERE owner_user_id = :id)
       )`,
      binds,
    );
    await query(
      'DELETE FROM users WHERE merchant_id IN (SELECT id FROM merchants WHERE owner_user_id = :id) AND id <> :id',
      binds,
    );
    await query(
      `DELETE FROM qris_static WHERE merchant_id IN (SELECT id FROM merchants WHERE owner_user_id = :id)`,
      binds,
    );
    await query(
      `DELETE FROM merchant_status_history WHERE merchant_id IN (SELECT id FROM merchants WHERE owner_user_id = :id)`,
      binds,
    );
    await query(
      `DELETE FROM application_documents WHERE application_id IN (SELECT id FROM applications WHERE owner_user_id = :id)`,
      binds,
    );
    await query(
      `DELETE FROM application_status_history WHERE application_id IN (SELECT id FROM applications WHERE owner_user_id = :id)`,
      binds,
    );
    await query('DELETE FROM applications WHERE owner_user_id = :id', binds);
    await query('DELETE FROM login_history WHERE user_id = :id', binds);
    await query('DELETE FROM sessions WHERE user_id = :id', binds);
    // Notifikasi di-insert oleh listener payment.succeeded & hook lain → hapus sebelum users (FK).
    await query(`DELETE FROM notifications WHERE user_id IN (SELECT id FROM users WHERE merchant_id IN (${ofMerchant}))`, binds);
    await query('DELETE FROM notifications WHERE user_id = :id', binds);
  }
  // Rekening simulasi milik NASABAH uji: lepas tautan merchant & hapus mutasi/settlement yang merujuknya.
  const ofSimAccount = 'SELECT id FROM sim_accounts WHERE user_id = :id';
  for (const id of createdUserIds) {
    await query(`DELETE FROM sim_account_mutations WHERE sim_account_id IN (${ofSimAccount})`, { id });
    await query(`UPDATE payments SET settlement_id = NULL WHERE settlement_id IN (SELECT id FROM settlements WHERE sim_account_id IN (${ofSimAccount}))`, { id });
    await query(`DELETE FROM settlements WHERE sim_account_id IN (${ofSimAccount})`, { id });
    await query(`UPDATE merchants SET settlement_account_id = NULL WHERE settlement_account_id IN (${ofSimAccount})`, { id });
  }
  // M9: outlet (FK → merchants & sim_accounts) harus lepas sebelum merchant/rekening dihapus.
  const ofOutlet = 'SELECT id FROM outlets WHERE merchant_id IN (SELECT id FROM merchants WHERE owner_user_id = :id)';
  for (const id of createdUserIds) {
    await query(`DELETE FROM outlet_change_history WHERE outlet_id IN (${ofOutlet})`, { id });
    await query(`DELETE FROM outlets WHERE merchant_id IN (SELECT id FROM merchants WHERE owner_user_id = :id)`, { id });
  }
  for (const id of createdUserIds) await query('DELETE FROM merchants WHERE owner_user_id = :id', { id });
  for (const id of createdUserIds) await query('DELETE FROM sim_accounts WHERE user_id = :id', { id });
  // M9: profil nasabah (FK → users) sebelum users.
  for (const id of createdUserIds) await query('DELETE FROM nasabah_profiles WHERE user_id = :id', { id });
  for (const id of createdUserIds) await query('DELETE FROM users WHERE id = :id', { id });
};

// Berkas minimal yang lolos pengecekan magic bytes.
export const PNG = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), randomBytes(64)]);
export const PDF = Buffer.from('%PDF-1.4\n%test\n');
