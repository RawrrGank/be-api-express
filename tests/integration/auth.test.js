// Uji integrasi M1 — Auth & Identitas, terhadap Oracle + Redis nyata (lihat docs/TESTING_STRATEGY.md).
// Lokal: membaca .env (DB/Redis dev). Tanpa DB/Redis → suite dilewati (skip), bukan gagal.
process.env.NODE_ENV = 'test';
process.env.JWT_ACCESS_SECRET ||= 'test-secret-xyz';
try {
  process.loadEnvFile('.env'); // tidak menimpa variabel yang sudah di-set di atas / oleh CI
} catch {
  // .env tidak ada (CI) → pakai env proses.
}

import assert from 'node:assert/strict';
import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import { connect } from 'node:net';
import { after, describe, it } from 'node:test';
import request from 'supertest';

const { createApp } = await import('../../src/app.js');
const { env } = await import('../../src/config/env.js');
const { closeOraclePool, initOraclePool, pingOracle, query } = await import('../../src/lib/oracle.js');
const { closeRedis, initRedis, pingRedis } = await import('../../src/lib/redis.js');
const { takeMails } = await import('../../src/lib/mailer.js');
const { hashPassword } = await import('../../src/utils/password.js');

// Probe TCP singkat dulu: klien Redis/Oracle mencoba ulang lama sekali bila host mati (uji akan menggantung).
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
const dbAddr = /^(?:\w+:\/\/)?([^:/]+)(?::(\d+))?/.exec(process.env.DB_CONNECT_STRING ?? '') ?? [];
const redisUrl = process.env.REDIS_URL ? new URL(process.env.REDIS_URL) : null;

let infraReady = false;
try {
  if (!dbAddr[1] || !redisUrl) throw new Error('DB_CONNECT_STRING / REDIS_URL belum di-set');
  const [dbUp, redisUp] = await Promise.all([
    reachable(dbAddr[1], Number(dbAddr[2] ?? 1521)),
    reachable(redisUrl.hostname, Number(redisUrl.port || 6379)),
  ]);
  if (!dbUp || !redisUp) throw new Error(`port tidak terjangkau (oracle=${dbUp}, redis=${redisUp})`);
  await initOraclePool();
  await initRedis();
  infraReady = (await pingOracle()) && (await pingRedis());
} catch (err) {
  console.warn(`[auth.integration] Oracle/Redis tidak tersedia, suite dilewati: ${err.message}`);
}

const app = createApp();
const runId = randomBytes(4).toString('hex');
// IP acak per request agar rate limit per-IP (disimpan di Redis) tidak mengganggu uji perilaku lain.
const randomIp = () => `10.${randomInt(256)}.${randomInt(256)}.${randomInt(1, 255)}`;
const createdUserIds = new Set();

const api = {
  post: (path, ip = randomIp()) => request(app).post(`${env.apiPrefix}${path}`).set('X-Forwarded-For', ip),
  get: (path) => request(app).get(`${env.apiPrefix}${path}`).set('X-Forwarded-For', randomIp()),
  patch: (path) => request(app).patch(`${env.apiPrefix}${path}`).set('X-Forwarded-For', randomIp()),
};

let seq = 0;
const newIdentity = () => {
  seq += 1;
  return {
    name: 'Budi Santoso',
    email: `m1-${runId}-${seq}@test.local`,
    phone: `08${String(randomInt(1e9, 1e10))}`,
    password: 'rahasia123',
  };
};

const lastOtp = (email) => {
  const mails = takeMails(email);
  assert.ok(mails.length, `tidak ada email OTP untuk ${email}`);
  return mails.at(-1).text.match(/\b(\d{6})\b/)[1];
};

const registerOwner = async (identity = newIdentity()) => {
  const res = await api.post('/auth/register').send(identity);
  assert.equal(res.status, 201, JSON.stringify(res.body));
  createdUserIds.add(res.body.data.userId);
  return { ...identity, userId: res.body.data.userId };
};

const verifiedOwner = async () => {
  const owner = await registerOwner();
  const res = await api.post('/auth/otp/verify').send({ email: owner.email, otp: lastOtp(owner.email), purpose: 'REGISTRATION' });
  assert.equal(res.status, 204);
  return owner;
};

const loginOwner = async ({ email, password }) => {
  const res = await api.post('/auth/login').send({ identifier: email, password });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body.data;
};

/** Fixture kasir langsung via SQL (modul kasir = track C): owner + merchant + kasir. */
const createCashierFixture = async ({ posActive = true, merchantStatus = 'ACTIVE', cashierActive = true } = {}) => {
  const ownerId = randomUUID();
  const merchantId = randomUUID();
  const cashierId = randomUUID();
  const username = `${runId.slice(0, 4)}.k${++seq}`;
  const passwordHash = await hashPassword('kasir12345');
  await query(
    `INSERT INTO users (id, role, name, email, phone, password_hash, is_verified)
     VALUES (:id, 'OWNER', 'Pemilik Uji', :email, :phone, :passwordHash, 1)`,
    { id: ownerId, email: `owner-${runId}-${seq}@test.local`, phone: `08${randomInt(1e9, 1e10)}`, passwordHash },
  );
  createdUserIds.add(ownerId);
  await query(
    `INSERT INTO merchants (id, owner_user_id, status, business_name, pos_active)
     VALUES (:id, :ownerId, :status, 'Toko Uji', :pos)`,
    { id: merchantId, ownerId, status: merchantStatus, pos: posActive ? 1 : 0 },
  );
  await query(
    `INSERT INTO users (id, merchant_id, role, name, username, password_hash, is_verified, is_active, must_change_password)
     VALUES (:id, :merchantId, 'CASHIER', 'Andi', :username, :passwordHash, 1, :active, 1)`,
    { id: cashierId, merchantId, username, passwordHash, active: cashierActive ? 1 : 0 },
  );
  createdUserIds.add(cashierId);
  return { cashierId, merchantId, username, password: 'kasir12345' };
};

const cleanup = async () => {
  const ids = [...createdUserIds];
  for (const id of ids) {
    await query('DELETE FROM login_history WHERE user_id = :id', { id });
    await query('DELETE FROM sessions WHERE user_id = :id', { id });
  }
  for (const id of ids) await query('DELETE FROM merchants WHERE owner_user_id = :id', { id });
  for (const id of ids) await query('DELETE FROM users WHERE id = :id', { id });
};

const bearer = (token) => ({ Authorization: `Bearer ${token}` });

describe('M1 Auth & Identitas (integrasi)', { skip: !infraReady && 'Oracle/Redis tidak tersedia' }, () => {
  after(async () => {
    await cleanup().catch((err) => console.error('cleanup gagal:', err.message));
    await closeOraclePool();
    await closeRedis();
  });

  describe('registrasi & OTP (AUTH-01/02)', () => {
    it('registrasi sukses → 201 + Location + OTP terkirim', async () => {
      const identity = newIdentity();
      const res = await api.post('/auth/register').send(identity);
      assert.equal(res.status, 201);
      createdUserIds.add(res.body.data.userId);
      assert.equal(res.headers.location, `${env.apiPrefix}/auth/me`);
      assert.equal(res.body.data.otpRequired, true);
      assert.match(res.body.data.userId, /^[0-9a-f-]{36}$/);
      assert.match(lastOtp(identity.email), /^\d{6}$/);
    });

    it('menolak email & nomor HP akun terverifikasi → 409', async () => {
      const owner = await verifiedOwner();
      const dupEmail = await api.post('/auth/register').send({ ...newIdentity(), email: owner.email.toUpperCase() });
      assert.equal(dupEmail.status, 409);
      assert.equal(dupEmail.body.error.code, 'EMAIL_ALREADY_USED');
      const dupPhone = await api.post('/auth/register').send({ ...newIdentity(), phone: owner.phone });
      assert.equal(dupPhone.status, 409);
      assert.equal(dupPhone.body.error.code, 'PHONE_ALREADY_USED');
    });

    it('registrasi ulang atas akun belum terverifikasi menggantikan data & password lama (cegah pra-ambil-alih)', async () => {
      const squatter = await registerOwner({ ...newIdentity(), password: 'penyerang123' });
      const squattedPhone = await registerOwner(); // akun belum terverifikasi lain yang memegang HP korban
      takeMails(squatter.email);

      const victim = { ...newIdentity(), email: squatter.email, phone: squattedPhone.phone, password: 'korban12345' };
      const res = await api.post('/auth/register').send(victim);
      assert.equal(res.status, 201, JSON.stringify(res.body));
      assert.equal(res.body.data.userId, squatter.userId, 'akun lama yang dipakai ulang');

      const verify = await api.post('/auth/otp/verify').send({ email: victim.email, otp: lastOtp(victim.email), purpose: 'REGISTRATION' });
      assert.equal(verify.status, 204);
      const asSquatter = await api.post('/auth/login').send({ identifier: victim.email, password: 'penyerang123' });
      assert.equal(asSquatter.status, 401, 'password penyerang tidak berlaku lagi');
      await loginOwner({ email: victim.phone, password: victim.password });
      const freed = (await query('SELECT phone FROM users WHERE id = :id', { id: squattedPhone.userId })).rows[0];
      assert.equal(freed.PHONE, null, 'HP dilepas dari akun belum terverifikasi lain');
    });

    it('OTP: tebakan salah paralel tetap dibatasi 5 (INCR atomik)', async () => {
      const owner = await registerOwner();
      const otp = lastOtp(owner.email);
      const wrongs = Array.from({ length: 20 }, (_, i) => String((Number(otp) + 1 + i) % 1_000_000).padStart(6, '0'));
      const res = await Promise.all(
        wrongs.map((w) => api.post('/auth/otp/verify').send({ email: owner.email, otp: w, purpose: 'REGISTRATION' })),
      );
      assert.ok(res.filter((r) => r.body.error?.code === 'OTP_INVALID').length <= 5, 'maks 5 tebakan dievaluasi');
      const late = await api.post('/auth/otp/verify').send({ email: owner.email, otp, purpose: 'REGISTRATION' });
      assert.equal(late.body.error?.code, 'OTP_EXPIRED', 'OTP hangus setelah jatah tebakan habis');
    });

    it('menolak login sebelum OTP diverifikasi → 403 ACCOUNT_NOT_VERIFIED', async () => {
      const owner = await registerOwner();
      const res = await api.post('/auth/login').send({ identifier: owner.email, password: owner.password });
      assert.equal(res.status, 403);
      assert.equal(res.body.error.code, 'ACCOUNT_NOT_VERIFIED');
    });

    it('OTP salah → 422 OTP_INVALID; OTP benar → 204; OTP sekali pakai → 422 OTP_EXPIRED', async () => {
      const owner = await registerOwner();
      const otp = lastOtp(owner.email);
      const wrong = otp === '000000' ? '111111' : '000000';
      const bad = await api.post('/auth/otp/verify').send({ email: owner.email, otp: wrong, purpose: 'REGISTRATION' });
      assert.equal(bad.status, 422);
      assert.equal(bad.body.error.code, 'OTP_INVALID');

      const good = await api.post('/auth/otp/verify').send({ email: owner.email, otp, purpose: 'REGISTRATION' });
      assert.equal(good.status, 204);

      const reuse = await api.post('/auth/otp/verify').send({ email: owner.email, otp, purpose: 'REGISTRATION' });
      assert.equal(reuse.body.error.code, 'OTP_EXPIRED');
    });

    it('OTP hangus setelah 5x salah tebak', async () => {
      const owner = await registerOwner();
      const otp = lastOtp(owner.email);
      const wrong = otp === '000000' ? '111111' : '000000';
      for (let i = 0; i < 5; i += 1) {
        await api.post('/auth/otp/verify').send({ email: owner.email, otp: wrong, purpose: 'REGISTRATION' });
      }
      const res = await api.post('/auth/otp/verify').send({ email: owner.email, otp, purpose: 'REGISTRATION' });
      assert.equal(res.body.error.code, 'OTP_EXPIRED');
    });

    it('kirim ulang OTP maks 3x / 15 menit → 429 OTP_RESEND_LIMIT + Retry-After', async () => {
      const owner = await registerOwner();
      for (let i = 0; i < 3; i += 1) {
        const res = await api.post('/auth/otp/resend').send({ email: owner.email, purpose: 'REGISTRATION' });
        assert.equal(res.status, 204);
      }
      const limited = await api.post('/auth/otp/resend').send({ email: owner.email, purpose: 'REGISTRATION' });
      assert.equal(limited.status, 429);
      assert.equal(limited.body.error.code, 'OTP_RESEND_LIMIT');
      assert.ok(Number(limited.headers['retry-after']) > 0);
      // OTP terbaru tetap berlaku
      const ok = await api.post('/auth/otp/verify').send({ email: owner.email, otp: lastOtp(owner.email), purpose: 'REGISTRATION' });
      assert.equal(ok.status, 204);
    });

    it('kirim ulang untuk email tak terdaftar tetap 204 (tanpa bocor)', async () => {
      const res = await api.post('/auth/otp/resend').send({ email: `ghost-${runId}@test.local`, purpose: 'REGISTRATION' });
      assert.equal(res.status, 204);
      assert.equal(takeMails(`ghost-${runId}@test.local`).length, 0);
    });
  });

  describe('login OWNER, /me, refresh, logout (AUTH-03/07/10)', () => {
    it('login dengan email dan nomor HP → AuthSession sesuai kontrak', async () => {
      const owner = await verifiedOwner();
      const byEmail = await loginOwner(owner);
      assert.deepEqual(Object.keys(byEmail).sort(), ['tokens', 'user']);
      assert.equal(byEmail.tokens.tokenType, 'Bearer');
      assert.equal(byEmail.tokens.expiresIn, 900);
      assert.match(byEmail.tokens.refreshToken, /^rt_/);
      assert.equal(byEmail.user.role, 'OWNER');
      assert.equal(byEmail.user.merchantId, null);
      assert.equal(byEmail.user.isVerified, true);
      assert.match(byEmail.user.lastLoginAt, /\+07:00$/);

      const byPhone = await api.post('/auth/login').send({ identifier: owner.phone, password: owner.password });
      assert.equal(byPhone.status, 200);
    });

    it('password salah / akun tak ada → 401 INVALID_CREDENTIALS dengan pesan sama', async () => {
      const owner = await verifiedOwner();
      const wrong = await api.post('/auth/login').send({ identifier: owner.email, password: 'salah12345' });
      const ghost = await api.post('/auth/login').send({ identifier: `ghost-${runId}@test.local`, password: 'salah12345' });
      assert.equal(wrong.status, 401);
      assert.equal(wrong.body.error.code, 'INVALID_CREDENTIALS');
      assert.equal(ghost.body.error.code, 'INVALID_CREDENTIALS');
      assert.equal(wrong.body.error.message, ghost.body.error.message);
    });

    it('GET /auth/me → UserProfile; tanpa token → 401', async () => {
      const owner = await verifiedOwner();
      const { tokens } = await loginOwner(owner);
      const me = await api.get('/auth/me').set(bearer(tokens.accessToken));
      assert.equal(me.status, 200);
      assert.equal(me.body.data.email, owner.email);
      assert.equal(me.body.data.mustChangePassword, false);
      assert.equal('passwordHash' in me.body.data, false);

      const anon = await api.get('/auth/me');
      assert.equal(anon.status, 401);
    });

    it('refresh merotasi token; token lama ditolak dan memicu pencabutan sesi', async () => {
      const owner = await verifiedOwner();
      const { tokens } = await loginOwner(owner);

      const r1 = await api.post('/auth/refresh').send({ refreshToken: tokens.refreshToken });
      assert.equal(r1.status, 200);
      assert.notEqual(r1.body.data.refreshToken, tokens.refreshToken);
      assert.equal(r1.body.data.tokenType, 'Bearer');

      const reuse = await api.post('/auth/refresh').send({ refreshToken: tokens.refreshToken });
      assert.equal(reuse.status, 401);
      assert.equal(reuse.body.error.code, 'REFRESH_TOKEN_INVALID');

      // Reuse terdeteksi → sesi dicabut: token hasil rotasi pun tidak berlaku lagi.
      const after = await api.post('/auth/refresh').send({ refreshToken: r1.body.data.refreshToken });
      assert.equal(after.status, 401);
    });

    it('refresh token sampah → 401 REFRESH_TOKEN_INVALID', async () => {
      const res = await api.post('/auth/refresh').send({ refreshToken: 'rt_tidak_ada' });
      assert.equal(res.status, 401);
      assert.equal(res.body.error.code, 'REFRESH_TOKEN_INVALID');
    });

    it('logout mencabut refresh token & access token sesi ini, sesi lain tetap', async () => {
      const owner = await verifiedOwner();
      const web = (await loginOwner(owner)).tokens;
      const mobile = (await loginOwner(owner)).tokens;

      const out = await api.post('/auth/logout').set(bearer(web.accessToken)).send({ refreshToken: web.refreshToken });
      assert.equal(out.status, 204);

      assert.equal((await api.post('/auth/refresh').send({ refreshToken: web.refreshToken })).status, 401);
      assert.equal((await api.get('/auth/me').set(bearer(web.accessToken))).status, 401);
      assert.equal((await api.get('/auth/me').set(bearer(mobile.accessToken))).status, 200);
    });

    it('logout-all mencabut semua sesi', async () => {
      const owner = await verifiedOwner();
      const a = (await loginOwner(owner)).tokens;
      const b = (await loginOwner(owner)).tokens;

      const res = await api.post('/auth/logout-all').set(bearer(a.accessToken));
      assert.equal(res.status, 204);
      for (const t of [a, b]) {
        assert.equal((await api.get('/auth/me').set(bearer(t.accessToken))).status, 401);
        assert.equal((await api.post('/auth/refresh').send({ refreshToken: t.refreshToken })).status, 401);
      }
    });
  });

  describe('kunci akun (AUTH-06)', () => {
    it('5x gagal berturut-turut → 429 ACCOUNT_LOCKED + Retry-After; password benar tetap ditolak', async () => {
      const owner = await verifiedOwner();
      for (let i = 0; i < 4; i += 1) {
        const res = await api.post('/auth/login').send({ identifier: owner.email, password: 'salah12345' });
        assert.equal(res.status, 401);
      }
      const fifth = await api.post('/auth/login').send({ identifier: owner.email, password: 'salah12345' });
      assert.equal(fifth.status, 429);
      assert.equal(fifth.body.error.code, 'ACCOUNT_LOCKED');
      assert.equal(fifth.headers['retry-after'], '900');

      const correct = await api.post('/auth/login').send({ identifier: owner.email, password: owner.password });
      assert.equal(correct.status, 429);
      assert.ok(Number(correct.headers['retry-after']) > 0);
    });

    it('rate limit login per IP: 10 percobaan / 15 menit → 429 RATE_LIMITED', async () => {
      const ip = randomIp();
      for (let i = 0; i < 10; i += 1) {
        const res = await api.post('/auth/login', ip).send({ identifier: `ghost-${runId}-${i}@test.local`, password: 'x' });
        assert.equal(res.status, 401);
      }
      const limited = await api.post('/auth/login', ip).send({ identifier: `ghost-${runId}@test.local`, password: 'x' });
      assert.equal(limited.status, 429);
      assert.equal(limited.body.error.code, 'RATE_LIMITED');
      assert.ok(Number(limited.headers['retry-after']) > 0);
    });

    it('login sukses mereset penghitung gagal', async () => {
      const owner = await verifiedOwner();
      for (let i = 0; i < 4; i += 1) {
        await api.post('/auth/login').send({ identifier: owner.email, password: 'salah12345' });
      }
      await loginOwner(owner);
      const res = await api.post('/auth/login').send({ identifier: owner.email, password: 'salah12345' });
      assert.equal(res.status, 401);
    });
  });

  describe('login kasir (AUTH-08, CSH-02)', () => {
    it('login sukses → role CASHIER, mustChangePassword true, merchantId terisi', async () => {
      const c = await createCashierFixture();
      const res = await api.post('/auth/cashier/login').send({ username: c.username, password: c.password });
      assert.equal(res.status, 200, JSON.stringify(res.body));
      assert.equal(res.body.data.user.role, 'CASHIER');
      assert.equal(res.body.data.user.username, c.username);
      assert.equal(res.body.data.user.merchantId, c.merchantId);
      assert.equal(res.body.data.user.mustChangePassword, true);
    });

    it('satu sesi: login di perangkat lain mengakhiri sesi sebelumnya', async () => {
      const c = await createCashierFixture();
      const first = (await api.post('/auth/cashier/login').send({ username: c.username, password: c.password })).body.data;
      const second = (await api.post('/auth/cashier/login').send({ username: c.username, password: c.password })).body.data;

      const old = await api.get('/auth/me').set(bearer(first.tokens.accessToken));
      assert.equal(old.status, 401);
      assert.equal(old.body.error.message, 'Sesi berakhir karena akun login di perangkat lain');
      assert.equal((await api.post('/auth/refresh').send({ refreshToken: first.tokens.refreshToken })).status, 401);
      assert.equal((await api.get('/auth/me').set(bearer(second.tokens.accessToken))).status, 200);
    });

    it('menolak kasir nonaktif → 403 ACCOUNT_INACTIVE', async () => {
      const c = await createCashierFixture({ cashierActive: false });
      const res = await api.post('/auth/cashier/login').send({ username: c.username, password: c.password });
      assert.equal(res.status, 403);
      assert.equal(res.body.error.code, 'ACCOUNT_INACTIVE');
    });

    it('menolak login kasir saat POS nonaktif → 403', async () => {
      const c = await createCashierFixture({ posActive: false });
      const res = await api.post('/auth/cashier/login').send({ username: c.username, password: c.password });
      assert.equal(res.status, 403);
      assert.equal(res.body.error.code, 'FORBIDDEN');
    });

    it('menolak login kasir saat merchant disuspend → 403 MERCHANT_SUSPENDED', async () => {
      const c = await createCashierFixture({ merchantStatus: 'SUSPENDED' });
      const res = await api.post('/auth/cashier/login').send({ username: c.username, password: c.password });
      assert.equal(res.body.error.code, 'MERCHANT_SUSPENDED');
    });

    it('isolasi peran: kasir tidak bisa lewat /auth/login, owner tidak bisa lewat /auth/cashier/login', async () => {
      const c = await createCashierFixture();
      const viaOwner = await api.post('/auth/login').send({ identifier: c.username, password: c.password });
      assert.equal(viaOwner.status, 401);

      const owner = await verifiedOwner();
      const viaCashier = await api.post('/auth/cashier/login').send({ username: owner.email, password: owner.password });
      assert.equal(viaCashier.status, 401);
    });

    it('ganti password pertama kali menghapus mustChangePassword (CSH-02)', async () => {
      const c = await createCashierFixture();
      const { tokens } = (await api.post('/auth/cashier/login').send({ username: c.username, password: c.password })).body.data;
      const res = await api
        .patch('/auth/me/password')
        .set(bearer(tokens.accessToken))
        .send({ oldPassword: c.password, newPassword: 'kasirBaru99' });
      assert.equal(res.status, 204);
      const me = await api.get('/auth/me').set(bearer(tokens.accessToken));
      assert.equal(me.body.data.mustChangePassword, false);
    });
  });

  describe('lupa & reset password (AUTH-04)', () => {
    it('email tak terdaftar → 204 tanpa email terkirim', async () => {
      const email = `ghost2-${runId}@test.local`;
      const res = await api.post('/auth/password/forgot').send({ email });
      assert.equal(res.status, 204);
      assert.equal(takeMails(email).length, 0);
    });

    it('reset dengan OTP → password baru berlaku, sesi lama dicabut, OTP sekali pakai', async () => {
      const owner = await verifiedOwner();
      const old = (await loginOwner(owner)).tokens;

      assert.equal((await api.post('/auth/password/forgot').send({ email: owner.email })).status, 204);
      const otp = lastOtp(owner.email);

      const check = await api.post('/auth/otp/verify').send({ email: owner.email, otp, purpose: 'PASSWORD_RESET' });
      assert.equal(check.status, 204, 'verifikasi PASSWORD_RESET tidak memakai OTP');

      const reset = await api.post('/auth/password/reset').send({ email: owner.email, otp, newPassword: 'barubaru123' });
      assert.equal(reset.status, 204);

      const again = await api.post('/auth/password/reset').send({ email: owner.email, otp, newPassword: 'lagilagi123' });
      assert.equal(again.status, 422);
      assert.equal(again.body.error.code, 'OTP_EXPIRED');

      assert.equal((await api.get('/auth/me').set(bearer(old.accessToken))).status, 401);
      assert.equal((await api.post('/auth/refresh').send({ refreshToken: old.refreshToken })).status, 401);
      assert.equal((await api.post('/auth/login').send({ identifier: owner.email, password: owner.password })).status, 401);
      await loginOwner({ email: owner.email, password: 'barubaru123' });
    });

    it('reset dengan OTP salah → 422 OTP_INVALID', async () => {
      const owner = await verifiedOwner();
      await api.post('/auth/password/forgot').send({ email: owner.email });
      const otp = lastOtp(owner.email);
      const res = await api
        .post('/auth/password/reset')
        .send({ email: owner.email, otp: otp === '000000' ? '111111' : '000000', newPassword: 'barubaru123' });
      assert.equal(res.status, 422);
      assert.equal(res.body.error.code, 'OTP_INVALID');
    });
  });

  describe('ganti password sendiri (AUTH-10/11)', () => {
    it('password lama salah → 422 dengan details oldPassword', async () => {
      const owner = await verifiedOwner();
      const { tokens } = await loginOwner(owner);
      const res = await api
        .patch('/auth/me/password')
        .set(bearer(tokens.accessToken))
        .send({ oldPassword: 'salah12345', newPassword: 'barubaru123' });
      assert.equal(res.status, 422);
      assert.equal(res.body.error.details[0].field, 'oldPassword');
    });

    it('password baru lemah → 422 VALIDATION_ERROR', async () => {
      const owner = await verifiedOwner();
      const { tokens } = await loginOwner(owner);
      const res = await api
        .patch('/auth/me/password')
        .set(bearer(tokens.accessToken))
        .send({ oldPassword: owner.password, newPassword: 'pendek' });
      assert.equal(res.status, 422);
      assert.equal(res.body.error.details[0].field, 'newPassword');
    });

    it('sukses → sesi ini tetap, sesi lain dicabut', async () => {
      const owner = await verifiedOwner();
      const current = (await loginOwner(owner)).tokens;
      const other = (await loginOwner(owner)).tokens;
      const res = await api
        .patch('/auth/me/password')
        .set(bearer(current.accessToken))
        .send({ oldPassword: owner.password, newPassword: 'barubaru123' });
      assert.equal(res.status, 204);
      assert.equal((await api.get('/auth/me').set(bearer(current.accessToken))).status, 200);
      assert.equal((await api.get('/auth/me').set(bearer(other.accessToken))).status, 401);
      assert.equal((await api.post('/auth/refresh').send({ refreshToken: current.refreshToken })).status, 200);
    });
  });
});
