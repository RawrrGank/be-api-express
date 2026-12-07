// Set secret SEBELUM modul (yang meng-import env) dimuat via dynamic import.
process.env.JWT_ACCESS_SECRET = 'test-secret-xyz';

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

const { authenticate, requireRole, signAccessToken } = await import('../../src/middlewares/auth.js');

const call = (mw, req) => {
  let nexted = false;
  let error;
  try {
    mw(req, {}, () => {
      nexted = true;
    });
  } catch (e) {
    error = e;
  }
  return { nexted, error };
};

describe('auth.authenticate (JWT, AUTH-03)', () => {
  it('menerima token valid & mengisi req.user', () => {
    const token = signAccessToken({ userId: 'u1', role: 'OWNER', merchantId: 'm1' });
    const req = { headers: { authorization: `Bearer ${token}` } };
    const { nexted, error } = call(authenticate, req);
    assert.ok(nexted);
    assert.equal(error, undefined);
    assert.deepEqual(req.user, { userId: 'u1', role: 'OWNER', merchantId: 'm1' });
  });
  it('menolak tanpa header → 401', () => {
    assert.equal(call(authenticate, { headers: {} }).error.status, 401);
  });
  it('menolak token sampah → 401', () => {
    assert.equal(call(authenticate, { headers: { authorization: 'Bearer abc.def.ghi' } }).error.status, 401);
  });
});

describe('auth.requireRole (otorisasi)', () => {
  it('mengizinkan peran cocok', () => {
    assert.ok(call(requireRole('OWNER', 'CASHIER'), { user: { role: 'OWNER' } }).nexted);
  });
  it('menolak peran tak cocok → 403 FORBIDDEN', () => {
    const { error } = call(requireRole('OWNER'), { user: { role: 'CASHIER' } });
    assert.equal(error.status, 403);
    assert.equal(error.code, 'FORBIDDEN');
  });
});
