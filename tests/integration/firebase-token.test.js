// Uji integrasi POST /auth/firebase-token (POS-20): siapa yang boleh membuka template catatan outlet mana.
import assert from 'node:assert/strict';
import { generateKeyPairSync, randomBytes, randomInt, randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import jwt from 'jsonwebtoken';
import { api, cleanupUsers, closeInfra, createUser, env, initInfra, query, uniq } from '../helpers/integration.js';
import { signAccessToken } from '../../src/middlewares/auth.js';

const { publicKey, privateKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});
const serviceAccountB64 = Buffer.from(
  JSON.stringify({ client_email: 'uji@contoh.iam.gserviceaccount.com', private_key: privateKey }),
).toString('base64');

const infraReady = await initInfra('firebase-token.integration');
const createdUserIds = new Set();
const nmid = () => `ID${randomBytes(8).toString('hex').toUpperCase()}`;

const insertOutlet = async (merchantId, code, { status = 'ACTIVE', primary = 0 } = {}) => {
  const id = randomUUID();
  await query(
    `INSERT INTO outlets (id, merchant_id, code, name, display_name_qris, address, city_code, nmid, status, is_primary)
     VALUES (:id, :merchantId, :code, :name, 'TEMPLATE TEST', 'Jl. Uji', 'JKT', :nmid, :status, :primary)`,
    { id, merchantId, code, name: `Outlet ${uniq()}`, nmid: nmid(), status, primary },
  );
  return id;
};

/** OWNER + merchant dengan outlet utama & kedua (aktif) serta outlet ketiga (nonaktif). */
const createMerchant = async ({ status = 'ACTIVE', posActive = 1 } = {}) => {
  const owner = await createUser(createdUserIds);
  const merchantId = randomUUID();
  const code = randomBytes(2).toString('hex');
  await query(
    `INSERT INTO merchants (id, owner_user_id, status, pos_active, business_name, merchant_code, mid, nmid, mcc,
       business_type_code, city_code, activated_at)
     VALUES (:id, :ownerId, :status, :posActive, 'Template Uji', :code, :mid, :nmid, '5812', 'FNB', 'JKT',
       SYS_EXTRACT_UTC(SYSTIMESTAMP))`,
    { id: merchantId, ownerId: owner.id, status, posActive, code, mid: `1${randomInt(1e13, 1e14)}`, nmid: nmid() },
  );
  const cashierToken = (outletId) => signAccessToken({ userId: randomUUID(), role: 'CASHIER', merchantId, outletId });
  return {
    owner,
    cashierToken,
    main: await insertOutlet(merchantId, `${code}-01`, { primary: 1 }),
    second: await insertOutlet(merchantId, `${code}-02`),
    inactive: await insertOutlet(merchantId, `${code}-03`, { status: 'INACTIVE' }),
  };
};

const ask = (token, body) => api(token).post('/auth/firebase-token').send(body);

const assertDenied = (res, status, code) => {
  assert.equal(res.status, status, JSON.stringify(res.body));
  assert.equal(res.body.error.code, code);
  assert.equal(res.body.data, undefined);
};

const assertGranted = (res, { userId, outletId }) => {
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.deepEqual(Object.keys(res.body), ['data']);
  assert.deepEqual(Object.keys(res.body.data).sort(), ['expiresAt', 'token']);
  const claims = jwt.verify(res.body.data.token, publicKey, { algorithms: ['RS256'] });
  assert.deepEqual(claims.claims, { noteOutletId: outletId, noteAccessUntil: res.body.data.expiresAt });
  if (userId) assert.equal(claims.uid, userId);
};

describe('POST /auth/firebase-token (integrasi)', { skip: !infraReady && 'Oracle/Redis tidak tersedia' }, () => {
  let m;
  let other;

  before(async () => {
    env.firebase.serviceAccountB64 = serviceAccountB64;
    m = await createMerchant();
    other = await createMerchant();
  });

  after(async () => {
    await cleanupUsers(createdUserIds).catch((err) => console.error('cleanup firebase-token gagal:', err.message));
    await closeInfra();
  });

  it('OWNER, outlet miliknya dan aktif → 200 dengan claim outlet yang diminta', async () => {
    assertGranted(await ask(m.owner.token, { outletId: m.main }), { userId: m.owner.id, outletId: m.main });
    assertGranted(await ask(m.owner.token, { outletId: m.second }), { userId: m.owner.id, outletId: m.second });
  });

  it('OWNER, outlet merchant lain atau tidak ada → 404 OUTLET_NOT_FOUND', async () => {
    assertDenied(await ask(m.owner.token, { outletId: other.main }), 404, 'OUTLET_NOT_FOUND');
    assertDenied(await ask(m.owner.token, { outletId: randomUUID() }), 404, 'OUTLET_NOT_FOUND');
  });

  it('OWNER, outlet nonaktif → 409 OUTLET_INACTIVE', async () => {
    assertDenied(await ask(m.owner.token, { outletId: m.inactive }), 409, 'OUTLET_INACTIVE');
  });

  it('CASHIER, outlet penempatannya dan aktif → 200', async () => {
    assertGranted(await ask(m.cashierToken(m.second), { outletId: m.second }), { outletId: m.second });
  });

  it('CASHIER, meminta outlet lain → 403 FORBIDDEN', async () => {
    const token = m.cashierToken(m.second);
    for (const outletId of [m.main, m.inactive, other.main, randomUUID()]) {
      assertDenied(await ask(token, { outletId }), 403, 'FORBIDDEN');
    }
  });

  it('CASHIER, outlet penempatannya nonaktif → 403 OUTLET_INACTIVE', async () => {
    assertDenied(await ask(m.cashierToken(m.inactive), { outletId: m.inactive }), 403, 'OUTLET_INACTIVE');
  });

  it('peran lain → 403 FORBIDDEN', async () => {
    for (const role of ['VERIFIER', 'SUPER_ADMIN', 'NASABAH']) {
      const token = signAccessToken({ userId: randomUUID(), role });
      assertDenied(await ask(token, { outletId: m.main }), 403, 'FORBIDDEN');
    }
  });

  it('merchant tidak aktif, belum ada, atau POS tidak aktif → 403 untuk OWNER & CASHIER', async () => {
    const suspended = await createMerchant({ status: 'SUSPENDED' });
    const noPos = await createMerchant({ posActive: 0 });
    const applicant = await createUser(createdUserIds);
    assertDenied(await ask(suspended.owner.token, { outletId: suspended.main }), 403, 'MERCHANT_SUSPENDED');
    assertDenied(await ask(suspended.cashierToken(suspended.main), { outletId: suspended.main }), 403, 'MERCHANT_SUSPENDED');
    assertDenied(await ask(noPos.owner.token, { outletId: noPos.main }), 403, 'FORBIDDEN');
    assertDenied(await ask(noPos.cashierToken(noPos.main), { outletId: noPos.main }), 403, 'FORBIDDEN');
    assertDenied(await ask(applicant.token, { outletId: m.main }), 403, 'MERCHANT_SUSPENDED');
  });

  it('tanpa access token → 401', async () => {
    assertDenied(await ask(undefined, { outletId: m.main }), 401, 'UNAUTHENTICATED');
  });

  it('outletId kosong, bukan UUID, atau ada field lain → 422', async () => {
    for (const body of [{}, { outletId: '' }, { outletId: null }, { outletId: 'bukan-uuid' }, { outletId: m.main, extra: 1 }]) {
      assertDenied(await ask(m.owner.token, body), 422, 'VALIDATION_ERROR');
    }
  });

  it('kredensial Firebase kosong/rusak → 503, endpoint lain tidak terpengaruh, isi env tidak bocor', async (t) => {
    const errorLog = t.mock.method(console, 'error', () => {});
    t.after(() => {
      env.firebase.serviceAccountB64 = serviceAccountB64;
    });
    for (const value of [undefined, 'kredensial-rusak']) {
      env.firebase.serviceAccountB64 = value;
      const res = await ask(m.owner.token, { outletId: m.main });
      assertDenied(res, 503, 'SERVICE_UNAVAILABLE');
      assert.ok(!JSON.stringify(res.body).includes('kredensial-rusak'));
      assert.equal((await api(m.owner.token).get('/auth/me')).status, 200);
    }
    const logged = errorLog.mock.calls.flatMap((c) => c.arguments).map((a) => a?.stack ?? String(a)).join('\n');
    assert.ok(!logged.includes('kredensial-rusak'));
  });
});
