// Set secret SEBELUM modul (yang meng-import env) dimuat via dynamic import.
process.env.NODE_ENV = 'test';
process.env.JWT_ACCESS_SECRET = 'test-secret-xyz';

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import jwt from 'jsonwebtoken';

const { authenticate, requireRole, signAccessToken } = await import('../../src/middlewares/auth.js');
const schema = await import('../../src/modules/auth/auth.schema.js');
const { toUserProfile } = await import('../../src/modules/auth/auth.mapper.js');

const call = async (mw, req) => {
  let nexted = false;
  let error;
  try {
    await mw(req, {}, () => {
      nexted = true;
    });
  } catch (e) {
    error = e;
  }
  return { nexted, error };
};

describe('auth.authenticate (JWT, AUTH-03)', () => {
  it('menerima token valid & mengisi req.user', async () => {
    const token = signAccessToken({ userId: 'u1', role: 'OWNER', merchantId: 'm1' });
    const req = { headers: { authorization: `Bearer ${token}` } };
    const { nexted, error } = await call(authenticate, req);
    assert.ok(nexted);
    assert.equal(error, undefined);
    assert.deepEqual(req.user, { userId: 'u1', role: 'OWNER', merchantId: 'm1', outletId: null, sessionId: null });
  });
  it('menolak tanpa header → 401 UNAUTHENTICATED', async () => {
    const { error } = await call(authenticate, { headers: {} });
    assert.equal(error.status, 401);
    assert.equal(error.code, 'UNAUTHENTICATED');
  });
  it('menolak token sampah → 401', async () => {
    const { error } = await call(authenticate, { headers: { authorization: 'Bearer abc.def.ghi' } });
    assert.equal(error.status, 401);
  });
  it('menolak token kedaluwarsa → 401 TOKEN_EXPIRED', async () => {
    const token = jwt.sign({ role: 'OWNER', exp: Math.floor(Date.now() / 1000) - 10 }, 'test-secret-xyz', {
      subject: 'u1',
    });
    const { error } = await call(authenticate, { headers: { authorization: `Bearer ${token}` } });
    assert.equal(error.code, 'TOKEN_EXPIRED');
  });
  it('menolak token bertanda tangan secret lain → 401', async () => {
    const token = jwt.sign({ role: 'OWNER' }, 'secret-palsu', { subject: 'u1', expiresIn: 60 });
    const { error } = await call(authenticate, { headers: { authorization: `Bearer ${token}` } });
    assert.equal(error.code, 'UNAUTHENTICATED');
  });
  it('menolak algoritma none (forge token)', async () => {
    const token = jwt.sign({ role: 'SUPER_ADMIN', sub: 'u1' }, '', { algorithm: 'none' });
    const { error } = await call(authenticate, { headers: { authorization: `Bearer ${token}` } });
    assert.equal(error.status, 401);
  });
  it('menyertakan sid di access token bila sessionId diberikan', () => {
    const token = signAccessToken({ userId: 'u1', role: 'CASHIER', merchantId: 'm1', sessionId: 's1' });
    assert.equal(jwt.decode(token).sid, 's1');
  });
});

describe('auth.requireRole (otorisasi)', () => {
  it('mengizinkan peran cocok', async () => {
    assert.ok((await call(requireRole('OWNER', 'CASHIER'), { user: { role: 'OWNER' } })).nexted);
  });
  it('menolak peran tak cocok → 403 FORBIDDEN', async () => {
    const { error } = await call(requireRole('OWNER'), { user: { role: 'CASHIER' } });
    assert.equal(error.status, 403);
    assert.equal(error.code, 'FORBIDDEN');
  });
});

describe('auth.schema (kontrak B1)', () => {
  it('password wajib huruf + angka, min 8 (AUTH-01)', () => {
    assert.equal(schema.passwordRule().safeParse('rahasia123').success, true);
    assert.equal(schema.passwordRule().safeParse('rahasiaaa').success, false);
    assert.equal(schema.passwordRule().safeParse('12345678').success, false);
    assert.equal(schema.passwordRule().safeParse('ab12').success, false);
  });
  it('nomor HP harus diawali 08', () => {
    const base = { name: 'Budi', email: 'BUDI@Contoh.id', password: 'rahasia123' };
    assert.equal(schema.registerBody.safeParse({ ...base, phone: '081234567890' }).success, true);
    assert.equal(schema.registerBody.safeParse({ ...base, phone: '+6281234567890' }).success, false);
  });
  it('email dinormalisasi huruf kecil', () => {
    const r = schema.forgotPasswordBody.parse({ email: 'Budi@Contoh.ID' });
    assert.equal(r.email, 'budi@contoh.id');
  });
  it('menolak field asing (additionalProperties: false)', () => {
    const r = schema.loginBody.safeParse({ identifier: 'a@b.co', password: 'x', role: 'SUPER_ADMIN' });
    assert.equal(r.success, false);
    assert.equal(r.error.issues[0].code, 'unrecognized_keys');
  });
  it('cashierLoginBody: outletCode dinormalisasi huruf kecil & pola kontrak (CSH-04)', () => {
    const base = { username: 'andi', password: 'rahasia123' };
    const upper = schema.cashierLoginBody.safeParse({ ...base, outletCode: 'K7Q2-01' });
    assert.equal(upper.success, true);
    assert.equal(upper.data.outletCode, 'k7q2-01');
    // pola terlalu longgar (kontrak: ^[a-z0-9]{4}-[0-9]{2}$)
    assert.equal(schema.cashierLoginBody.safeParse({ ...base, outletCode: 'ab-1' }).success, false);
    assert.equal(schema.cashierLoginBody.safeParse({ ...base, outletCode: 'k7q2-001' }).success, false);
  });
  it('OTP harus 6 digit', () => {
    const base = { email: 'a@b.co', purpose: 'REGISTRATION' };
    assert.equal(schema.otpVerifyBody.safeParse({ ...base, otp: '123456' }).success, true);
    assert.equal(schema.otpVerifyBody.safeParse({ ...base, otp: '12345a' }).success, false);
    assert.equal(schema.otpVerifyBody.safeParse({ ...base, otp: '123456', purpose: 'X' }).success, false);
  });
});

describe('auth.mapper.toUserProfile', () => {
  it('membentuk UserProfile tanpa field sensitif', () => {
    const profile = toUserProfile({
      id: 'u1',
      role: 'CASHIER',
      name: 'Andi',
      email: null,
      phone: null,
      username: 'k7q2.andi',
      passwordHash: 'scrypt$rahasia',
      isVerified: true,
      isActive: true,
      mustChangePassword: true,
      merchantId: 'm1',
      lastLoginAt: '2026-12-08T03:00:00.000Z',
    });
    assert.equal('passwordHash' in profile, false);
    assert.equal(profile.mustChangePassword, true);
    assert.equal(profile.lastLoginAt, '2026-12-08T10:00:00+07:00');
    assert.deepEqual(Object.keys(profile).sort(), [
      'email', 'id', 'isActive', 'isVerified', 'lastLoginAt', 'merchantId', 'mustChangePassword', 'name', 'outlet',
      'outletId', 'phone', 'role', 'username',
    ]);
  });
});
