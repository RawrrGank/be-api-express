// Uji integrasi M3 — QRIS, Payments, Webhook SNAP, job kedaluwarsa (Oracle + Redis nyata).
// Penyedia QRIS (simulator) diperankan server HTTP lokal yang jawabannya bisa diatur per uji.
import { generateKeyPairSync, randomInt, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';

const { publicKey, privateKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});
const CLIENT_ID = 'SIM-TEST';
const SECRET = 'test-snap-client-secret';

/** Penyedia palsu: inquiry qr-mpm-query. */
const provider = { mode: 'unpaid', paidTime: null, amountValue: null, referenceNo: null, calls: 0 };
const providerServer = createServer((req, res) => {
  provider.calls += 1;
  const send = (status, body) => res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(body));
  if (provider.mode === 'timeout') return setTimeout(() => send(200, {}), 2000);
  if (provider.mode === 'notfound') return send(404, { responseCode: req.url.includes('mpm') ? '4044701' : '4046000', responseMessage: 'Transaction Not Found' });
  if (provider.mode === 'error') return send(500, { responseCode: '5004700', responseMessage: 'General Error' });
  const paid = provider.mode === 'paid';
  const failed = provider.mode === 'failed'; // CPM ditolak penyedia (QR-16)
  return send(200, {
    responseCode: '2004700',
    responseMessage: 'Successful',
    latestTransactionStatus: failed ? '06' : paid ? '00' : '03',
    paidTime: paid ? (provider.paidTime ?? new Date().toISOString()) : null,
    ...(provider.amountValue ? { amount: { value: provider.amountValue, currency: 'IDR' } } : {}),
    ...(provider.referenceNo ? { referenceNo: provider.referenceNo, originalReferenceNo: provider.referenceNo } : {}),
    additionalInfo: { issuerName: 'Bank Uji', issuerRrn: '123456789012' },
  });
});
await new Promise((resolve) => providerServer.listen(0, '127.0.0.1', resolve));

process.env.SNAP_CLIENT_ID = CLIENT_ID;
process.env.SNAP_PROVIDER_PUBLIC_KEY = publicKey;
process.env.QRIS_WEBHOOK_SECRET = SECRET;
process.env.QRIS_PROVIDER_BASE_URL = `http://127.0.0.1:${providerServer.address().port}`;
process.env.QRIS_PROVIDER_TIMEOUT_MS = '500';

const h = await import('../helpers/integration.js');
const { api, app, cleanupUsers, closeInfra, createUser, env, initInfra, query, runId } = h;

const { default: assert } = await import('node:assert/strict');
const { after, before, beforeEach, describe, it } = await import('node:test');
const { default: request } = await import('supertest');
const { signNotify, signTokenRequest } = await import('../../src/utils/snap-signature.js');
const { buildStaticEmv, crc16ccitt, parseTlv } = await import('../../src/utils/qris.js');
const { withTransaction } = await import('../../src/lib/oracle.js');
const paymentsService = await import('../../src/modules/payments/payments.service.js');
const { paymentEvents } = await import('../../src/lib/payment-events.js');

const { parseMigration } = await import('../../scripts/migrate.js');

const infraReady = await initInfra('payments.integration');
if (!infraReady) providerServer.close();
const createdUserIds = new Set();
const NOTIFY_PATH = '/snap/v1.0/qr-mpm-payment-notify';

// ---------------- Fixture ----------------

/** Owner dengan merchant ACTIVE + QRIS statis (setara hasil QR-01), token membawa merchantId. */
const merchantOwner = async ({ status = 'ACTIVE', scale = 'MIKRO' } = {}) => {
  const owner = await createUser(createdUserIds);
  const merchantId = randomUUID();
  const outletId = randomUUID();
  const code = Array.from({ length: 4 }, () => 'abcdefghijklmnopqrstuvwxyz0123456789'[randomInt(36)]).join('');
  const nmid = `ID10${String(randomInt(1e10, 1e11))}`;
  const mid = `1${String(randomInt(1e13, 1e14))}`;
  await query(
    `INSERT INTO merchants (id, owner_user_id, status, business_name, display_name_qris, merchant_code, mid, nmid, mcc,
       business_type_code, city_code, scale, activated_at)
     VALUES (:id, :owner, :status, 'Warung Budi', 'WARUNG BUDI', :code, :mid, :nmid, '5812', 'FNB', 'JKT', :scale,
       SYS_EXTRACT_UTC(SYSTIMESTAMP))`,
    { id: merchantId, owner: owner.id, status, code, mid, nmid, scale },
  );
  // M9: outlet utama + QRIS statis tertaut (setara hasil QR-01 Tahap 2).
  await query(
    `INSERT INTO outlets (id, merchant_id, code, name, display_name_qris, address, city_code, nmid, status, is_primary)
     VALUES (:id, :m, :code, 'Warung Budi', 'WARUNG BUDI', 'Jl. Uji', 'JKT', :nmid, 'ACTIVE', 1)`,
    { id: outletId, m: merchantId, code: `${code}-01`, nmid },
  );
  await query(
    `INSERT INTO qris_static (id, merchant_id, qr_string, nmid, mid, mcc, city, outlet_id) VALUES (:id, :m, :qr, :nmid, :mid, '5812', 'JAKARTA', :outletId)`,
    { id: randomUUID(), m: merchantId, qr: buildStaticEmv({ nmid, merchantName: 'WARUNG BUDI', city: 'JAKARTA', mcc: '5812' }), nmid, mid, outletId },
  );
  await query('UPDATE users SET merchant_id = :m WHERE id = :id', { m: merchantId, id: owner.id });
  const login = await api().post('/auth/login').send({ identifier: owner.email, password: 'rahasia123' });
  return { ...owner, token: login.body.data.tokens.accessToken, merchantId, outletId, nmid };
};

const createDynamic = async (owner, amount = 10000) => {
  const res = await api(owner.token).post('/qris/dynamic').send({ amount });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.data;
};

const paymentRow = async (id) =>
  (await query('SELECT status, amount, reference_no, mdr_amount, related_payment_id FROM payments WHERE id = :id', { id })).rows[0];

/** Satu-satunya pembayaran NEEDS_REVIEW milik owner di outletnya: daftar (terfilter outlet), detail, dan notifikasi (K1). */
const assertReview = async (owner, { relatedPaymentId, reviewReason, amount }) => {
  const list = await api(owner.token).get(`/payments?status=NEEDS_REVIEW&outletId=${owner.outletId}`);
  assert.equal(list.status, 200, JSON.stringify(list.body));
  assert.equal(list.body.data.length, 1, 'tampil saat outletnya dipilih');
  const [item] = list.body.data;
  const detail = (await api(owner.token).get(`/payments/${item.id}`)).body.data;
  for (const p of [item, detail]) {
    assert.deepEqual([p.amount, p.outlet?.id, p.relatedPaymentId, p.reviewReason], [amount, owner.outletId, relatedPaymentId, reviewReason]);
  }
  assert.equal(detail.orderId, null);

  // Penerima event berjalan setelah respons → polling singkat.
  let notif;
  for (let i = 0; i < 20 && !notif; i += 1) {
    notif = (await api(owner.token).get('/notifications')).body.data.find((n) => n.type === 'PAYMENT_NEEDS_REVIEW');
    if (!notif) await new Promise((r) => setTimeout(r, 100));
  }
  assert.ok(notif, 'OWNER diberi tahu');
  assert.equal(notif.link, `/payments/${item.id}`);
  assert.match(notif.body, /di outlet Warung Budi/);
  assert.ok(notif.body.includes(`Rp ${amount.toLocaleString('id-ID')}`), notif.body);
  return item;
};

const expireNow = (id) =>
  query(`UPDATE payments SET validity_period = SYS_EXTRACT_UTC(SYSTIMESTAMP) - INTERVAL '1' SECOND WHERE id = :id`, { id });

/** Kasir login di satu outlet. Mengembalikan klien API ber-token kasir. */
const cashierAt = async (merchantId, outletId) => {
  const { hashPassword } = await import('../../src/utils/password.js');
  const id = randomUUID();
  const username = `${runId.slice(0, 4)}.k${randomInt(1e6)}`;
  await query(
    `INSERT INTO users (id, merchant_id, outlet_id, role, name, username, password_hash, is_verified)
     VALUES (:id, :m, :o, 'CASHIER', 'Kasir Uji', :u, :h, 1)`,
    { id, m: merchantId, o: outletId, u: username, h: await hashPassword('kasir12345') },
  );
  createdUserIds.add(id);
  await query('UPDATE merchants SET pos_active = 1 WHERE id = :id', { id: merchantId });
  const login = await api().post('/auth/cashier/login').send({ username, password: 'kasir12345' });
  assert.equal(login.status, 200, JSON.stringify(login.body));
  return api(login.body.data.tokens.accessToken);
};

// ---------------- SNAP (peran penyedia) ----------------

const nowTs = () => new Date().toISOString();

const getSnapToken = async ({ clientKey = CLIENT_ID, timestamp = nowTs(), key = privateKey } = {}) =>
  request(app)
    .post('/snap/v1.0/access-token/b2b')
    .set({ 'X-CLIENT-KEY': clientKey, 'X-TIMESTAMP': timestamp, 'X-SIGNATURE': signTokenRequest({ clientKey, timestamp, privateKey: key }) })
    .send({ grantType: 'client_credentials' });

let snapToken;
const notify = async (body, { externalId = randomUUID(), token = snapToken, secret = SECRET, timestamp = nowTs(), headers = {} } = {}) =>
  request(app)
    .post(NOTIFY_PATH)
    .set({
      Authorization: `Bearer ${token}`,
      'X-TIMESTAMP': timestamp,
      'X-PARTNER-ID': CLIENT_ID,
      'X-EXTERNAL-ID': externalId,
      'X-SIGNATURE': signNotify({ secret, method: 'POST', path: NOTIFY_PATH, accessToken: token, body, timestamp }),
      ...headers,
    })
    .send(body);

let refSeq = 0;
const providerRef = () => `${runId}R${++refSeq}`;
const dynamicCallback = (qr, { amount = qr.amount, status = '00', referenceNo = providerRef() } = {}) => ({
  originalReferenceNo: referenceNo,
  originalPartnerReferenceNo: qr.partnerReferenceNo,
  latestTransactionStatus: status,
  transactionStatusDesc: status === '00' ? 'Success' : 'Failed',
  amount: { value: `${amount}.00`, currency: 'IDR' },
  additionalInfo: { issuerName: 'Bank Uji', issuerRrn: '123456789012' },
});
const staticCallback = (nmid, amount, referenceNo = providerRef()) => ({
  originalReferenceNo: referenceNo,
  originalPartnerReferenceNo: '',
  latestTransactionStatus: '00',
  transactionStatusDesc: 'Success',
  amount: { value: `${amount}.00`, currency: 'IDR' },
  additionalInfo: { issuerName: 'Bank Uji', issuerRrn: '999', nmid },
});

describe('M3 Pembayaran & QRIS (integrasi)', { skip: !infraReady && 'Oracle/Redis tidak tersedia' }, () => {
  before(async () => {
    const res = await getSnapToken();
    snapToken = res.body.accessToken;
  });
  beforeEach(() => {
    provider.mode = 'unpaid';
    provider.paidTime = null;
    provider.amountValue = null;
    provider.referenceNo = null;
  });
  after(async () => {
    await query(`DELETE FROM webhook_log WHERE reference_no LIKE :p`, { p: `${runId}R%` }).catch(() => {});
    await cleanupUsers(createdUserIds).catch((err) => console.error('cleanup gagal:', err.message));
    await closeInfra();
    if (providerServer.listening) providerServer.close();
  });

  describe('QRIS statis (QR-02, QR-12)', () => {
    it('GET /qris/static → payload EMV valid + nama + NMID', async () => {
      const owner = await merchantOwner();
      const res = await api(owner.token).get('/qris/static');
      assert.equal(res.status, 200);
      const d = res.body.data;
      assert.deepEqual([d.merchantName, d.nmid, d.city], ['WARUNG BUDI', owner.nmid, 'JAKARTA']);
      assert.equal(d.qrString.slice(-4), crc16ccitt(d.qrString.slice(0, -4)));
    });

    it('PDF siap cetak → application/pdf + attachment', async () => {
      const owner = await merchantOwner();
      const res = await api(owner.token).get('/qris/static/pdf').buffer(true).parse((r, cb) => {
        const chunks = [];
        r.on('data', (c) => chunks.push(c));
        r.on('end', () => cb(null, Buffer.concat(chunks)));
      });
      assert.equal(res.status, 200);
      assert.equal(res.headers['content-type'], 'application/pdf');
      assert.match(res.headers['content-disposition'], /attachment; filename="qris-ID10\d+\.pdf"/);
      assert.equal(res.body.subarray(0, 5).toString(), '%PDF-');
    });

    it('belum punya merchant → 404; verifikator → 403', async () => {
      const owner = await createUser(createdUserIds);
      assert.equal((await api(owner.token).get('/qris/static')).status, 404);
      const verifier = await createUser(createdUserIds, { role: 'VERIFIER' });
      assert.equal((await api(verifier.token).get('/qris/static')).status, 403);
    });
  });

  describe('Terima Pembayaran / QRIS dinamis (QR-03, QR-09)', () => {
    it('membuat QR dinamis 15 menit: tag 54 nominal, tag 62 partnerReferenceNo, Location', async () => {
      const owner = await merchantOwner();
      const res = await api(owner.token).post('/qris/dynamic').send({ amount: 25000, note: 'Pesanan meja 3' });
      assert.equal(res.status, 201);
      assert.equal(res.headers.location, `${env.apiPrefix}/payments/${res.body.data.paymentId}`);
      const qr = res.body.data;
      assert.equal(qr.status, 'PENDING');
      const tags = parseTlv(qr.qrString);
      assert.equal(tags['54'], '25000');
      assert.deepEqual(parseTlv(tags['62']), { '01': qr.partnerReferenceNo });
      const minutes = (Date.parse(qr.validityPeriod) - Date.now()) / 60000;
      // Waktu pembuatan terjadi setelah request dimulai; beri toleransi kecil untuk latensi respons.
      assert.ok(minutes > 14.9 && minutes <= 15.1, `validityPeriod ${minutes} menit`);
      assert.match(qr.validityPeriod, /\+07:00$/);
    });

    it('nominal di luar batas master data → 422; merchant SUSPENDED → 403', async () => {
      const owner = await merchantOwner();
      for (const amount of [0, 10_000_001, 1.5]) {
        const res = await api(owner.token).post('/qris/dynamic').send({ amount });
        assert.equal(res.status, 422, `amount ${amount}`);
        assert.equal(res.body.error.details[0].field, 'amount');
      }
      const suspended = await merchantOwner({ status: 'SUSPENDED' });
      const res = await api(suspended.token).post('/qris/dynamic').send({ amount: 1000 });
      assert.equal(res.status, 403);
      assert.equal(res.body.error.code, 'MERCHANT_SUSPENDED');
    });

    it('GET /payments/{id} PENDING mengembalikan qrString + validityPeriod (buka ulang dari perangkat lain)', async () => {
      const owner = await merchantOwner();
      const qr = await createDynamic(owner);
      const res = await api(owner.token).get(`/payments/${qr.paymentId}`);
      assert.equal(res.status, 200);
      assert.equal(res.body.data.qrString, qr.qrString);
      assert.equal(res.body.data.validityPeriod, qr.validityPeriod);
    });

    it('batalkan PENDING → CANCELLED; ulang → 409', async () => {
      const owner = await merchantOwner();
      const qr = await createDynamic(owner);
      const res = await api(owner.token).post(`/payments/${qr.paymentId}/cancel`);
      assert.equal(res.status, 200);
      assert.equal(res.body.data.status, 'CANCELLED');
      assert.equal(res.body.data.qrString, null);
      const again = await api(owner.token).post(`/payments/${qr.paymentId}/cancel`);
      assert.equal(again.status, 409);
      assert.equal(again.body.error.code, 'INVALID_STATUS_TRANSITION');
    });
  });

  describe('QRIS CPM — merchant memindai QR pelanggan (QR-16)', () => {
    it('penyedia 00 → SUCCESS sinkron: qrMode CPM, tanpa qrString, MDR terhitung', async () => {
      const owner = await merchantOwner({ scale: 'KECIL' });
      provider.mode = 'paid';
      provider.referenceNo = providerRef();
      const res = await api(owner.token).post('/qris/cpm').send({ amount: 150000, qrContent: 'QR-PELANGGAN-XYZ' });
      assert.equal(res.status, 201, JSON.stringify(res.body));
      assert.equal(res.headers.location, `${env.apiPrefix}/payments/${res.body.data.id}`);
      const d = res.body.data;
      assert.equal(d.status, 'SUCCESS');
      assert.equal(d.qrMode, 'CPM');
      assert.equal(d.qrString, null);
      assert.equal(d.mdr.mdrAmount, 1050); // KECIL 0,7% dari 150.000
      const row = await paymentRow(d.id);
      assert.equal(row.STATUS, 'SUCCESS');
      assert.equal(row.REFERENCE_NO, provider.referenceNo);
    });

    it('penyedia 06 → FAILED', async () => {
      const owner = await merchantOwner();
      provider.mode = 'failed';
      const res = await api(owner.token).post('/qris/cpm').send({ amount: 20000, qrContent: 'QR-SALDO-KURANG' });
      assert.equal(res.status, 201, JSON.stringify(res.body));
      assert.equal(res.body.data.status, 'FAILED');
      assert.equal((await paymentRow(res.body.data.id)).STATUS, 'FAILED');
    });

    it('nominal melebihi batas CPM → 422; merchant SUSPENDED → 403', async () => {
      const owner = await merchantOwner();
      const over = await api(owner.token).post('/qris/cpm').send({ amount: 6_000_000, qrContent: 'Q' });
      assert.equal(over.status, 422);
      assert.equal(over.body.error.details[0].field, 'amount');
      const suspended = await merchantOwner({ status: 'SUSPENDED' });
      const res = await api(suspended.token).post('/qris/cpm').send({ amount: 1000, qrContent: 'Q' });
      assert.equal(res.status, 403);
      assert.equal(res.body.error.code, 'MERCHANT_SUSPENDED');
    });

    it('job: penyedia 03 → PENDING; tak terjangkau + lewat TTL tetap PENDING (tak FAILED palsu); 03 + lewat TTL → FAILED', async () => {
      const owner = await merchantOwner();
      provider.mode = 'unpaid'; // penyedia balas 03 (pending)
      const res = await api(owner.token).post('/qris/cpm').send({ amount: 30000, qrContent: 'QR-PENDING' });
      assert.equal(res.status, 201, JSON.stringify(res.body));
      assert.equal(res.body.data.status, 'PENDING');
      const id = res.body.data.id;

      // Tuakan transaksi melewati CPM_PENDING_TTL_SEC.
      await query(`UPDATE payments SET created_at = SYS_EXTRACT_UTC(SYSTIMESTAMP) - INTERVAL '1' HOUR WHERE id = :id`, { id });

      // Penyedia tak terjangkau → JANGAN FAILED (pembayaran mungkin sudah terdebit).
      provider.mode = 'error';
      await paymentsService.finalizeCpmOne(id);
      assert.equal((await paymentRow(id)).STATUS, 'PENDING');

      // Penyedia terjangkau & tetap 03 setelah lewat TTL → FAILED.
      provider.mode = 'unpaid';
      assert.equal(await paymentsService.finalizeCpmOne(id), 'FAILED');
      assert.equal((await paymentRow(id)).STATUS, 'FAILED');
    });

    it('kasir boleh memantau CPM PENDING miliknya: GET 200 + inquiry melewati MPM (updated:false)', async () => {
      const owner = await merchantOwner();
      provider.mode = 'unpaid'; // CPM 03 → PENDING, tunggu job
      const cashier = await cashierAt(owner.merchantId, owner.outletId);
      const res = await cashier.post('/qris/cpm').send({ amount: 30000, qrContent: 'QR-PENDING' });
      assert.equal(res.status, 201, JSON.stringify(res.body));
      assert.equal(res.body.data.status, 'PENDING');
      const id = res.body.data.id;

      const own = await cashier.get(`/payments/${id}`);
      assert.equal(own.status, 200, JSON.stringify(own.body));
      assert.equal(own.body.data.qrMode, 'CPM');
      const inq = await cashier.post(`/payments/${id}/inquiry`);
      assert.equal(inq.status, 200);
      assert.equal(inq.body.data.status, 'PENDING');
      assert.equal(inq.body.data.updated, false, 'CPM tidak di-inquire lewat MPM');
    });

    it('pembayaran kasir lain → 404 untuk rekan satu outlet, outlet lain, dan milik pemilik; pemilik tetap 200 (POS-13)', async () => {
      const owner = await merchantOwner();
      const branchId = randomUUID();
      await query(
        `INSERT INTO outlets (id, merchant_id, code, name, display_name_qris, address, city_code, nmid, status, is_primary)
         VALUES (:id, :m, :code, 'Cabang', 'CABANG', 'Jl. Uji', 'JKT', :nmid, 'ACTIVE', 0)`,
        { id: branchId, m: owner.merchantId, code: `${runId.slice(0, 2)}${randomInt(10, 99)}-02`, nmid: `ID10${String(randomInt(1e10, 1e11))}` },
      );
      const budi = await cashierAt(owner.merchantId, owner.outletId);
      const rekan = await cashierAt(owner.merchantId, owner.outletId);
      const cabang = await cashierAt(owner.merchantId, branchId);
      provider.mode = 'unpaid';
      const requestId = randomUUID();
      const body = { amount: 30000, qrContent: 'QR-MILIK-BUDI', requestId };
      const paid = await budi.post('/qris/cpm').send(body);
      assert.equal(paid.status, 201, JSON.stringify(paid.body));
      const calls = provider.calls;
      for (const [who, client] of [['rekan', rekan], ['cabang', cabang]]) {
        assert.equal((await client.get(`/payments/${paid.body.data.id}`)).status, 404, who);
        assert.equal((await client.post(`/payments/${paid.body.data.id}/inquiry`)).status, 404, who);
        assert.equal((await client.post('/qris/cpm').send(body)).status, 404, `${who}: replay requestId`);
      }
      assert.equal(provider.calls, calls, 'tidak menagih ulang');
      assert.equal((await budi.post('/qris/cpm').send(body)).body.data.id, paid.body.data.id, 'replay milik sendiri');
      assert.equal((await api(owner.token).get(`/payments/${paid.body.data.id}`)).status, 200);

      const byOwner = await api(owner.token).post('/qris/cpm').send({ amount: 30000, qrContent: 'QR-MILIK-PEMILIK' });
      assert.equal((await budi.get(`/payments/${byOwner.body.data.id}`)).status, 404);
    });
  });

  describe('QRIS CPM: idempotensi & pembatalan (QR-16)', () => {
    it('requestId sama (berurutan & bersamaan) → satu pembayaran, satu tagihan ke penyedia', async () => {
      const owner = await merchantOwner();
      provider.mode = 'paid';
      const send = (requestId) => api(owner.token).post('/qris/cpm').send({ amount: 15000, qrContent: 'QR-ULANG', requestId });

      const requestId = randomUUID();
      const calls = provider.calls;
      const first = await send(requestId);
      const again = await send(requestId);
      assert.equal(first.status, 201, JSON.stringify(first.body));
      assert.equal(again.status, 201, JSON.stringify(again.body));
      assert.equal(first.body.data.id, requestId);
      assert.equal(again.body.data.id, requestId);
      assert.equal(provider.calls - calls, 1);

      const parallelId = randomUUID();
      const before = provider.calls;
      const both = await Promise.all([send(parallelId), send(parallelId)]);
      assert.deepEqual(both.map((r) => [r.status, r.body.data?.id]), [[201, parallelId], [201, parallelId]]);
      assert.equal(provider.calls - before, 1);
    });

    it('requestId milik merchant lain atau pembayaran non-CPM → 409 tanpa menagih', async () => {
      const owner = await merchantOwner();
      const other = await merchantOwner();
      provider.mode = 'paid';
      const requestId = randomUUID();
      await api(other.token).post('/qris/cpm').send({ amount: 15000, qrContent: 'Q', requestId });
      const mpm = await createDynamic(owner);
      const calls = provider.calls;
      for (const id of [requestId, mpm.paymentId]) {
        const res = await api(owner.token).post('/qris/cpm').send({ amount: 15000, qrContent: 'Q', requestId: id });
        assert.equal(res.status, 409, JSON.stringify(res.body));
      }
      assert.equal(provider.calls, calls);
    });

    it('CPM nominal bebas PENDING tidak bisa dibatalkan → 409', async () => {
      const owner = await merchantOwner();
      const res = await api(owner.token).post('/qris/cpm').send({ amount: 15000, qrContent: 'QR-PENDING' });
      const cancel = await api(owner.token).post(`/payments/${res.body.data.id}/cancel`);
      assert.equal(cancel.status, 409);
      assert.equal(cancel.body.error.code, 'INVALID_STATUS_TRANSITION');
      assert.equal((await paymentRow(res.body.data.id)).STATUS, 'PENDING');
    });

    it('GET /reference/nominal-limits memuat cpmMax', async () => {
      const owner = await merchantOwner();
      const { data } = (await api(owner.token).get('/reference/nominal-limits')).body;
      assert.equal(data.cpmMax, Math.min(data.max, env.qris.cpmMaxAmount));
    });
  });

  describe('checkout POS dengan QRIS CPM (POS-19)', () => {
    /** Merchant dengan POS aktif + satu produk (stok 5, Rp20.000). */
    const posOwner = async (product = {}) => {
      const owner = await merchantOwner();
      await query('UPDATE merchants SET pos_active = 1 WHERE id = :id', { id: owner.merchantId });
      const category = await api(owner.token).post('/pos/categories').send({ name: 'Minuman' });
      const res = await api(owner.token).post('/pos/products').send({
        categoryId: category.body.data.id, name: 'Kopi', sellPrice: 20_000, unit: 'pcs', initialStock: 5, ...product,
      });
      assert.equal(res.status, 201, JSON.stringify(res.body));
      return { ...owner, productId: res.body.data.id };
    };
    const checkout = (owner, body = {}, token = owner.token) =>
      api(token).post('/pos/orders/checkout/cpm').send({ items: [{ productId: owner.productId, quantity: 2 }], qrContent: 'QR-PELANGGAN', ...body });
    const stock = async (owner) => (await api(owner.token).get(`/pos/products/${owner.productId}`)).body.data.stockCurrent;
    const movements = async (owner) =>
      (await api(owner.token).get(`/pos/products/${owner.productId}/stock/history`)).body.data.map((m) => m.type).filter((t) => t !== 'IN').sort();
    const orderCount = async (owner) =>
      Number((await query('SELECT COUNT(*) AS n FROM orders WHERE merchant_id = :m', { m: owner.merchantId })).rows[0].N);
    const getOrder = async (owner, id) => (await api(owner.token).get(`/pos/orders/${id}`)).body.data;
    const pastTtl = (id) =>
      query(`UPDATE payments SET created_at = SYS_EXTRACT_UTC(SYSTIMESTAMP) - INTERVAL '1' HOUR WHERE id = :id`, { id });
    const cashierOf = async (owner, name) => {
      const res = await api(owner.token).post('/pos/cashiers').send({ name });
      assert.equal(res.status, 201, JSON.stringify(res.body));
      createdUserIds.add(res.body.data.cashier.id);
      const login = await api().post('/auth/cashier/login').send({ username: res.body.data.cashier.username, password: res.body.data.initialPassword });
      return login.body.data.tokens.accessToken;
    };

    it('catatan item ikut tersimpan pada order CPM, termasuk replay requestId', async () => {
      const owner = await posOwner();
      provider.mode = 'paid';
      const body = { items: [{ productId: owner.productId, quantity: 1, note: 'less sugar' }], requestId: randomUUID() };
      const first = await checkout(owner, body);
      assert.equal(first.status, 201, JSON.stringify(first.body));
      const replay = await checkout(owner, body);
      for (const order of [first.body.data, replay.body.data, await getOrder(owner, first.body.data.id)]) {
        assert.equal(order.items[0].note, 'less sugar');
      }
    });

    it('penyedia 00 → order PAID, stok turun, masuk laporan POS & sumber POS (bukan QRIS luar kasir)', async () => {
      const owner = await posOwner();
      provider.mode = 'paid';
      const res = await checkout(owner, { discount: { type: 'NOMINAL', value: 5_000 } });
      assert.equal(res.status, 201, JSON.stringify(res.body));
      const order = res.body.data;
      assert.equal(res.headers.location, `${env.apiPrefix}/pos/orders/${order.id}`);
      assert.deepEqual([order.status, order.method, order.netTotal], ['PAID', 'QRIS', 35_000]);
      assert.deepEqual([order.payment.status, order.payment.qrMode, order.payment.qrString], ['SUCCESS', 'CPM', null]);
      assert.equal(await stock(owner), 3);

      const payment = (await api(owner.token).get(`/payments/${order.payment.paymentId}`)).body.data;
      assert.deepEqual([payment.source, payment.orderId, payment.amount], ['POS', order.id, 35_000]);
      assert.ok(payment.mdr);

      const report = (await api(owner.token).get('/pos/reports/sales')).body.data;
      assert.deepEqual([report.netSales, report.qrisTotal, report.externalQrisTotal, report.transactionCount], [35_000, 35_000, 0, 1]);
      const source = (await api(owner.token).get('/analytics/by-source')).body.data;
      assert.match(JSON.stringify(source), /35000/);
      const row = (await query('SELECT source, qr_mode FROM payments WHERE merchant_id = :m', { m: owner.merchantId })).rows;
      assert.deepEqual(row, [{ SOURCE: 'POS', QR_MODE: 'CPM' }]);
    });

    it('penyedia 06 → pembayaran FAILED, order CANCELLED, stok kembali, tanpa penjualan', async () => {
      const owner = await posOwner();
      provider.mode = 'failed';
      const res = await checkout(owner);
      assert.equal(res.status, 201, JSON.stringify(res.body));
      assert.deepEqual([res.body.data.status, res.body.data.payment.status], ['CANCELLED', 'FAILED']);
      assert.equal(await stock(owner), 5);
      assert.deepEqual(await movements(owner), ['RELEASE', 'SALE']);
      assert.equal((await api(owner.token).get('/pos/reports/sales')).body.data.netSales, 0);
    });

    it('penyedia 03 → PENDING & stok tertahan; batal ditolak 409; lewat TTL → CANCELLED, stok kembali tepat sekali', async () => {
      const owner = await posOwner();
      const order = (await checkout(owner)).body.data;
      assert.deepEqual([order.status, order.payment.status], ['PENDING', 'PENDING']);
      assert.equal(await stock(owner), 3);

      const paymentId = order.payment.paymentId;
      for (const path of [`/pos/orders/${order.id}/cancel`, `/payments/${paymentId}/cancel`]) {
        const cancel = await api(owner.token).post(path);
        assert.equal(cancel.status, 409, path);
        assert.equal(cancel.body.error.code, 'INVALID_STATUS_TRANSITION');
      }
      assert.equal(await stock(owner), 3);

      await pastTtl(paymentId);
      const outcomes = await Promise.all([1, 2].map(() => paymentsService.finalizeCpmOne(paymentId)));
      assert.ok(outcomes.includes('FAILED'));
      assert.equal(await paymentsService.finalizeCpmOne(paymentId), null, 'idempoten');
      assert.equal((await getOrder(owner, order.id)).status, 'CANCELLED');
      assert.equal(await stock(owner), 5);
      assert.deepEqual(await movements(owner), ['RELEASE', 'SALE']);
    });

    it('paket produk (PRD-12): 00 memotong stok komponen; 06 mengembalikan stok komponen tanpa baris stok paket', async () => {
      const owner = await posOwner(); // Kopi stok 5
      const categoryId = (await api(owner.token).get(`/pos/products/${owner.productId}`)).body.data.categoryId;
      const roti = await api(owner.token).post('/pos/products').send({ categoryId, name: 'Roti', sellPrice: 10_000, unit: 'pcs', initialStock: 6 });
      assert.equal(roti.status, 201, JSON.stringify(roti.body));
      const bundle = await api(owner.token).post('/pos/products').send({
        categoryId, name: 'Paket Sarapan', sellPrice: 35_000, unit: 'pkt', productType: 'BUNDLE',
        components: [{ productId: owner.productId, quantity: 1 }, { productId: roti.body.data.id, quantity: 2 }],
      });
      assert.equal(bundle.status, 201, JSON.stringify(bundle.body));
      const stockOf = async (id) => (await api(owner.token).get(`/pos/products/${id}`)).body.data.stockCurrent;
      const cart = (requestId) => ({ items: [{ productId: bundle.body.data.id, quantity: 2 }], requestId });

      provider.mode = 'paid';
      const paid = await checkout(owner, cart(randomUUID()));
      assert.equal(paid.status, 201, JSON.stringify(paid.body));
      assert.deepEqual([paid.body.data.status, paid.body.data.netTotal], ['PAID', 70_000]);
      const line = paid.body.data.items.find((i) => i.productType === 'BUNDLE');
      assert.equal(line.components.reduce((s, c) => s + c.total, 0), 70_000);
      assert.deepEqual([await stockOf(owner.productId), await stockOf(roti.body.data.id), await stockOf(bundle.body.data.id)], [3, 2, 1]);

      provider.mode = 'failed';
      const rejected = await checkout(owner, { items: [{ productId: bundle.body.data.id, quantity: 1 }], requestId: randomUUID() });
      assert.equal(rejected.status, 201, JSON.stringify(rejected.body));
      assert.equal(rejected.body.data.status, 'CANCELLED');
      assert.deepEqual([await stockOf(owner.productId), await stockOf(roti.body.data.id)], [3, 2], 'stok komponen kembali');
      const bundleStockRows = await query('SELECT COUNT(*) AS n FROM outlet_product_stock WHERE product_id = :id', { id: bundle.body.data.id });
      assert.equal(Number(bundleStockRows.rows[0].N), 0, 'tidak ada stok fiktif untuk paket');
    });

    it('penyedia timeout → PENDING (bukan gagal); job menemukan 00 → PAID', async () => {
      const owner = await posOwner();
      provider.mode = 'timeout';
      const res = await checkout(owner);
      assert.equal(res.status, 201, JSON.stringify(res.body));
      assert.equal(res.body.data.status, 'PENDING');
      assert.equal(await stock(owner), 3);
      provider.mode = 'paid';
      assert.equal(await paymentsService.finalizeCpmOne(res.body.data.payment.paymentId), 'SUCCESS');
      assert.equal((await getOrder(owner, res.body.data.id)).status, 'PAID');
      assert.equal(await stock(owner), 3);
    });

    it('transaksi tidak dikenal penyedia: tunggu TTL lalu CANCELLED (tidak menggantung); galat 5xx tetap PENDING', async () => {
      const owner = await posOwner();
      provider.mode = 'error';
      const order = (await checkout(owner)).body.data;
      const paymentId = order.payment.paymentId;
      provider.mode = 'notfound';
      assert.equal(await paymentsService.finalizeCpmOne(paymentId), 'PENDING', 'belum lewat TTL');
      await pastTtl(paymentId);
      provider.mode = 'error';
      assert.equal(await paymentsService.finalizeCpmOne(paymentId), 'PENDING', 'penyedia tak terjangkau');
      assert.equal(await stock(owner), 3);
      provider.mode = 'notfound';
      assert.equal(await paymentsService.finalizeCpmOne(paymentId), 'FAILED');
      assert.equal((await getOrder(owner, order.id)).status, 'CANCELLED');
      assert.equal(await stock(owner), 5);
    });

    it('requestId sama, bersamaan lalu diulang → satu order, satu tagihan, stok turun sekali', async () => {
      const owner = await posOwner();
      provider.mode = 'paid';
      const requestId = randomUUID();
      const calls = provider.calls;
      const both = await Promise.all([checkout(owner, { requestId }), checkout(owner, { requestId })]);
      const again = await checkout(owner, { requestId });
      const all = [...both, again];
      assert.deepEqual(all.map((r) => r.status), [201, 201, 201], JSON.stringify(all.map((r) => r.body)));
      assert.equal(new Set(all.map((r) => r.body.data.id)).size, 1);
      assert.equal(again.body.data.payment.paymentId, requestId);
      assert.equal(provider.calls - calls, 1);
      assert.equal(await orderCount(owner), 1);
      assert.equal(await stock(owner), 3);
    });

    it('stok kurang, di atas batas CPM, atau total Rp0 → 422 tanpa menagih dan tanpa sisa order', async () => {
      const owner = await posOwner({ sellPrice: 2_000_000 });
      const calls = provider.calls;
      const short = await checkout(owner, { items: [{ productId: owner.productId, quantity: 6 }], discount: { type: 'PERCENT', value: 90 } });
      assert.equal(short.status, 422);
      assert.equal(short.body.error.code, 'INSUFFICIENT_STOCK');
      const over = await checkout(owner, { items: [{ productId: owner.productId, quantity: 3 }] });
      assert.equal(over.status, 422);
      assert.equal(over.body.error.details[0].field, 'amount');
      const zero = await checkout(owner, { discount: { type: 'PERCENT', value: 100 } });
      assert.equal(zero.status, 422);
      assert.equal((await checkout(owner, { qrContent: '' })).status, 422);
      assert.equal(provider.calls, calls);
      assert.equal(await orderCount(owner), 0);
      assert.equal(await stock(owner), 5);
    });

    it('kasir: outlet dari token (outletId request diabaikan); requestId order kasir lain → 404', async () => {
      const owner = await posOwner();
      const [budi, sari] = [await cashierOf(owner, 'Budi'), await cashierOf(owner, 'Sari')];
      provider.mode = 'paid';
      const requestId = randomUUID();
      const res = await checkout(owner, { requestId, outletId: randomUUID() }, budi);
      assert.equal(res.status, 201, JSON.stringify(res.body));
      assert.equal(res.body.data.outlet.id, owner.outletId);
      const calls = provider.calls;
      assert.equal((await checkout(owner, { requestId }, sari)).status, 404);
      assert.equal(provider.calls, calls);
      assert.equal(await stock(owner), 3);
    });
  });

  describe('SNAP access token B2B (QR-05 langkah 1)', () => {
    it('tanda tangan valid → 2007300 + token 900 detik', async () => {
      const res = await getSnapToken();
      assert.equal(res.status, 200);
      assert.deepEqual([res.body.responseCode, res.body.tokenType, res.body.expiresIn], ['2007300', 'Bearer', '900']);
      assert.ok(res.body.accessToken);
      assert.equal('data' in res.body, false, 'bukan envelope standar');
    });

    it('client salah / tanda tangan kunci lain / timestamp basi → 401 4017300', async () => {
      const other = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
      for (const res of [
        await getSnapToken({ clientKey: 'ASING' }),
        await getSnapToken({ key: other.privateKey }),
        await getSnapToken({ timestamp: new Date(Date.now() - 3600_000).toISOString() }),
      ]) {
        assert.equal(res.status, 401);
        assert.equal(res.body.responseCode, '4017300');
      }
    });

    it('grantType salah → 400 4007301', async () => {
      const ts = nowTs();
      const res = await request(app)
        .post('/snap/v1.0/access-token/b2b')
        .set({ 'X-CLIENT-KEY': CLIENT_ID, 'X-TIMESTAMP': ts, 'X-SIGNATURE': signTokenRequest({ clientKey: CLIENT_ID, timestamp: ts, privateKey }) })
        .send({ grantType: 'password' });
      assert.equal(res.status, 400);
      assert.equal(res.body.responseCode, '4007301');
    });
  });

  describe('notifikasi pembayaran (QR-05/07/13/14/15)', () => {
    it('token / tanda tangan tidak valid → 401 4015200; tanpa X-EXTERNAL-ID → 400 4005202', async () => {
      const owner = await merchantOwner();
      const qr = await createDynamic(owner);
      const body = dynamicCallback(qr);
      assert.equal((await notify(body, { token: 'palsu' })).body.responseCode, '4015200');
      assert.equal((await notify(body, { secret: 'secret-lain' })).status, 401);
      const tampered = await notify(body, { headers: { 'X-SIGNATURE': 'AAAA' } });
      assert.equal(tampered.body.responseMessage, 'Unauthorized. [Signature]');
      const noExt = await notify(body, { headers: { 'X-EXTERNAL-ID': '' } });
      assert.deepEqual([noExt.status, noExt.body.responseCode], [400, '4005202']);
      const badAmount = await notify({ ...body, amount: { value: '10.000', currency: 'IDR' } });
      assert.deepEqual([badAmount.status, badAmount.body.responseCode], [400, '4005201']);
      assert.equal((await paymentRow(qr.paymentId)).STATUS, 'PENDING');
    });

    it('JSON rusak → 400 SNAP (bukan envelope)', async () => {
      const res = await request(app).post(NOTIFY_PATH).set('Content-Type', 'application/json').send('{"a":');
      assert.deepEqual([res.status, res.body.responseCode], [400, '4005201']);
    });

    it('callback valid → SUCCESS + MDR; X-EXTERNAL-ID sama → respons sama tanpa proses ulang', async () => {
      const owner = await merchantOwner();
      const qr = await createDynamic(owner, 600000);
      const events = [];
      const listener = (e) => events.push(e);
      paymentEvents.on('payment.succeeded', listener);

      const externalId = randomUUID();
      const body = dynamicCallback(qr);
      const first = await notify(body, { externalId });
      assert.deepEqual([first.status, first.body], [200, { responseCode: '2005200', responseMessage: 'Successful' }]);
      const dup = await notify(body, { externalId });
      assert.deepEqual(dup.body, first.body);
      paymentEvents.off('payment.succeeded', listener);

      const detail = await api(owner.token).get(`/payments/${qr.paymentId}`);
      const p = detail.body.data;
      assert.equal(p.status, 'SUCCESS');
      assert.equal(p.referenceNo, body.originalReferenceNo);
      assert.ok(p.completedAt);
      assert.deepEqual(p.mdr, { tariffPercent: 0.3, mdrAmount: 1800, netAmount: 598200 });
      assert.equal(events.filter((e) => e.paymentId === qr.paymentId).length, 1, 'event lunas sekali');

      const [{ N }] = (await query('SELECT COUNT(*) AS n FROM webhook_log WHERE external_id = :e', { e: externalId })).rows;
      assert.equal(N, 1);
    });

    it('nominal beda (QR-13) → tagihan tetap PENDING, catatan NEEDS_REVIEW di mutasi', async () => {
      const owner = await merchantOwner();
      const qr = await createDynamic(owner, 10000);
      const res = await notify(dynamicCallback(qr, { amount: 9000 }));
      assert.equal(res.body.responseCode, '2005200');
      assert.equal((await paymentRow(qr.paymentId)).STATUS, 'PENDING');

      await assertReview(owner, { relatedPaymentId: qr.paymentId, reviewReason: 'AMOUNT_MISMATCH', amount: 9000 });
      const original = (await api(owner.token).get(`/payments/${qr.paymentId}`)).body.data;
      assert.deepEqual([original.relatedPaymentId, original.reviewReason], [null, null]);
    });

    it('pembayaran kedua untuk QR yang sudah lunas (BC-16) → tetap SUCCESS + NEEDS_REVIEW', async () => {
      const owner = await merchantOwner();
      const qr = await createDynamic(owner, 12000);
      await notify(dynamicCallback(qr));
      await notify(dynamicCallback(qr));
      assert.equal((await paymentRow(qr.paymentId)).STATUS, 'SUCCESS');
      await assertReview(owner, { relatedPaymentId: qr.paymentId, reviewReason: 'DOUBLE_PAYMENT', amount: 12000 });
    });

    it('migrasi outlet NEEDS_REVIEW: down mengosongkan, up mengisi lagi dari pembayaran asal', async () => {
      const owner = await merchantOwner();
      const qr = await createDynamic(owner, 10000);
      await notify(dynamicCallback(qr, { amount: 9000 }));
      const [item] = (await api(owner.token).get('/payments?status=NEEDS_REVIEW')).body.data;
      const sql = parseMigration(await readFile('migrations/20261228100001__review_payment_outlet.sql', 'utf8'));
      const rollback = new Error('rollback');
      await assert.rejects(withTransaction(async (conn) => {
        const outletOf = async (id) => (await conn.execute('SELECT outlet_id FROM payments WHERE id = :id', { id })).rows[0].OUTLET_ID;
        for (const stmt of sql.down) await conn.execute(stmt);
        assert.deepEqual([await outletOf(item.id), await outletOf(qr.paymentId)], [null, owner.outletId]);
        for (const stmt of sql.up) await conn.execute(stmt);
        assert.equal(await outletOf(item.id), owner.outletId);
        throw rollback; // jangan ubah data lain di DB dev bersama
      }), rollback);
    });

    it('notifikasi pembayaran diterima menyebut nama outlet (NOTIF-03, S24)', async () => {
      const owner = await merchantOwner();
      await notify(dynamicCallback(await createDynamic(owner, 10000)));
      let notif;
      for (let i = 0; i < 20 && !notif; i += 1) {
        notif = (await api(owner.token).get('/notifications')).body.data.find((n) => n.type === 'PAYMENT_RECEIVED');
        if (!notif) await new Promise((r) => setTimeout(r, 100));
      }
      assert.match(notif?.body ?? '', /di outlet Warung Budi telah diterima$/);
    });

    it('catatan QR dinamis tetap ada di detail setelah lunas (S23)', async () => {
      const owner = await merchantOwner();
      const qr = (await api(owner.token).post('/qris/dynamic').send({ amount: 10000, note: 'Meja 3' })).body.data;
      await notify(dynamicCallback(qr));
      const p = (await api(owner.token).get(`/payments/${qr.paymentId}`)).body.data;
      assert.deepEqual([p.status, p.note], ['SUCCESS', 'Meja 3']);
    });

    it('status gagal (QR-15) tidak mengubah apa pun dan tidak dihitung duplikat', async () => {
      const owner = await merchantOwner();
      const qr = await createDynamic(owner);
      const externalId = randomUUID();
      const referenceNo = providerRef();
      await notify(dynamicCallback(qr, { status: '06', referenceNo }), { externalId });
      assert.equal((await paymentRow(qr.paymentId)).STATUS, 'PENDING');
      await notify(dynamicCallback(qr, { referenceNo }), { externalId });
      assert.equal((await paymentRow(qr.paymentId)).STATUS, 'SUCCESS');
    });

    it('callback untuk transaksi CANCELLED (QR-14) → tetap CANCELLED + NEEDS_REVIEW', async () => {
      const owner = await merchantOwner();
      const qr = await createDynamic(owner, 15000);
      await api(owner.token).post(`/payments/${qr.paymentId}/cancel`);
      assert.equal((await notify(dynamicCallback(qr))).body.responseCode, '2005200');
      assert.equal((await paymentRow(qr.paymentId)).STATUS, 'CANCELLED');
      await assertReview(owner, { relatedPaymentId: qr.paymentId, reviewReason: 'LATE', amount: 15000 });
    });

    it('callback setelah validityPeriod (QR-03): inquiry lunas tepat waktu → SUCCESS; terlambat → NEEDS_REVIEW', async () => {
      const owner = await merchantOwner();
      const onTime = await createDynamic(owner, 20000);
      await expireNow(onTime.paymentId);
      provider.mode = 'paid';
      provider.paidTime = new Date(Date.now() - 60_000).toISOString();
      await notify(dynamicCallback(onTime));
      assert.equal((await paymentRow(onTime.paymentId)).STATUS, 'SUCCESS');

      const late = await createDynamic(owner, 21000);
      await expireNow(late.paymentId);
      provider.paidTime = new Date(Date.now() + 60_000).toISOString();
      await notify(dynamicCallback(late));
      assert.equal((await paymentRow(late.paymentId)).STATUS, 'PENDING', 'dibiarkan untuk job kedaluwarsa');
      const review = await api(owner.token).get('/payments?status=NEEDS_REVIEW');
      assert.ok(review.body.data.some((p) => p.amount === 21000));
    });

    it('QRIS statis (QR-07): nominal bebas langsung SUCCESS; NMID tak dikenal hanya dicatat', async () => {
      const owner = await merchantOwner({ status: 'SUSPENDED' }); // BC-04: QRIS statis tetap tercatat
      const ref = providerRef();
      assert.equal((await notify(staticCallback(owner.nmid, 12345, ref))).body.responseCode, '2005200');
      await notify(staticCallback(owner.nmid, 12345, ref)); // referensi sama, external id beda → tidak dobel

      const list = await api(owner.token).get('/payments?source=STATIC_QRIS');
      assert.equal(list.body.data.length, 1);
      assert.deepEqual([list.body.data[0].amount, list.body.data[0].status], [12345, 'SUCCESS']);

      const unknown = await notify(staticCallback('ID109999999999999', 5000));
      assert.equal(unknown.body.responseCode, '2005200');
      const [{ RESULT }] = (
        await query('SELECT result FROM webhook_log WHERE reference_no = :r', { r: unknown.request._data.originalReferenceNo })
      ).rows;
      assert.equal(RESULT, 'UNKNOWN_MERCHANT');
    });

    it('QRIS statis: callback paralel dengan referensi sama (external id beda) hanya tercatat sekali', async () => {
      const owner = await merchantOwner();
      const ref = providerRef();
      const res = await Promise.all(Array.from({ length: 8 }, () => notify(staticCallback(owner.nmid, 15000, ref))));
      assert.ok(res.every((r) => r.body.responseCode === '2005200'));
      const n = (await query('SELECT COUNT(*) AS N FROM payments WHERE merchant_id = :m AND reference_no = :r', { m: owner.merchantId, r: ref })).rows[0].N;
      assert.equal(Number(n), 1);
    });
  });

  describe('inquiry manual (POS-14)', () => {
    it('lunas → SUCCESS updated=true; belum lunas → updated=false; bukan PENDING → tanpa panggil penyedia', async () => {
      const owner = await merchantOwner();
      const qr = await createDynamic(owner);
      const unpaid = await api(owner.token).post(`/payments/${qr.paymentId}/inquiry`);
      assert.deepEqual(unpaid.body.data, { paymentId: qr.paymentId, status: 'PENDING', updated: false });

      provider.mode = 'paid';
      const paid = await api(owner.token).post(`/payments/${qr.paymentId}/inquiry`);
      assert.deepEqual(paid.body.data, { paymentId: qr.paymentId, status: 'SUCCESS', updated: true });

      const calls = provider.calls;
      const again = await api(owner.token).post(`/payments/${qr.paymentId}/inquiry`);
      assert.equal(again.body.data.updated, false);
      assert.equal(provider.calls, calls);
    });

    it('penyedia belum mengenal QR (4044701, belum dibayar) → 200 updated=false, tetap PENDING', async () => {
      const owner = await merchantOwner();
      const qr = await createDynamic(owner);
      provider.mode = 'notfound';
      const res = await api(owner.token).post(`/payments/${qr.paymentId}/inquiry`);
      assert.equal(res.status, 200, JSON.stringify(res.body));
      assert.deepEqual(res.body.data, { paymentId: qr.paymentId, status: 'PENDING', updated: false });
    });

    it('penyedia galat → 503 UPSTREAM_ERROR; timeout → 503 UPSTREAM_TIMEOUT', async () => {
      const owner = await merchantOwner();
      const qr = await createDynamic(owner);
      provider.mode = 'error';
      const err = await api(owner.token).post(`/payments/${qr.paymentId}/inquiry`);
      assert.deepEqual([err.status, err.body.error.code], [503, 'UPSTREAM_ERROR']);
      provider.mode = 'timeout';
      const slow = await api(owner.token).post(`/payments/${qr.paymentId}/inquiry`);
      assert.deepEqual([slow.status, slow.body.error.code], [503, 'UPSTREAM_TIMEOUT']);
    });
  });

  describe('job kedaluwarsa (QR-06) & order POS (BC-34)', () => {
    const orderFixture = async (owner, amount) => {
      const orderId = randomUUID();
      const payment = await withTransaction(async (conn) => {
        await conn.execute(
          `INSERT INTO orders (id, merchant_id, outlet_id, cashier_user_id, order_number, status, method, gross_total, net_total)
           VALUES (:id, :m, :outletId, :u, :num, 'PENDING', 'QRIS', :amt, :amt)`,
          {
            id: orderId,
            m: owner.merchantId,
            outletId: owner.outletId,
            u: owner.id,
            num: `TRX-${runId}-${randomInt(1e6)}`,
            amt: amount,
          },
        );
        const p = await paymentsService.createForOrder(conn, {
          merchantId: owner.merchantId,
          outletId: owner.outletId,
          orderId,
          amount,
          createdBy: owner.id,
        });
        await conn.execute('UPDATE orders SET payment_id = :p WHERE id = :id', { p: p.paymentId, id: orderId });
        return p;
      });
      return { orderId, payment };
    };
    const orderStatus = async (id) => (await query('SELECT status FROM orders WHERE id = :id', { id })).rows[0].STATUS;

    it('createForOrder: pembayaran POS PENDING + QR; callback lunas → order PAID', async () => {
      const owner = await merchantOwner();
      const { orderId, payment } = await orderFixture(owner, 30000);
      assert.equal(payment.status, 'PENDING');
      assert.ok(payment.qrString && payment.validityPeriod);
      await notify(dynamicCallback({ amount: 30000, partnerReferenceNo: payment.partnerReferenceNo }));
      assert.equal(await orderStatus(orderId), 'PAID');
      const cancel = await api(owner.token).post(`/payments/${payment.paymentId}/cancel`);
      assert.equal(cancel.status, 409, 'pembayaran POS tidak dibatalkan lewat /payments');
    });

    it('lewat masa berlaku & penyedia belum lunas → EXPIRED; order ikut EXPIRED', async () => {
      const owner = await merchantOwner();
      const { orderId, payment } = await orderFixture(owner, 40000);
      await expireNow(payment.paymentId);
      assert.equal(await paymentsService.expireOne(payment.paymentId), 'EXPIRED');
      assert.equal((await paymentRow(payment.paymentId)).STATUS, 'EXPIRED');
      assert.equal(await orderStatus(orderId), 'EXPIRED');
      assert.equal(await paymentsService.expireOne(payment.paymentId), null, 'idempoten');
    });

    it('lewat masa berlaku tetapi lunas tepat waktu menurut inquiry → SUCCESS', async () => {
      const owner = await merchantOwner();
      const qr = await createDynamic(owner);
      await expireNow(qr.paymentId);
      provider.mode = 'paid';
      provider.paidTime = new Date(Date.now() - 30_000).toISOString();
      assert.equal(await paymentsService.expireOne(qr.paymentId), 'SUCCESS');
      assert.equal((await paymentRow(qr.paymentId)).STATUS, 'SUCCESS');
    });

    it('inquiry lunas tetapi nominal berbeda (QR-13) → EXPIRED + NEEDS_REVIEW sebesar nominal dibayar', async () => {
      const owner = await merchantOwner();
      const qr = await createDynamic(owner, 100000);
      await expireNow(qr.paymentId);
      provider.mode = 'paid';
      provider.paidTime = new Date(Date.now() - 30_000).toISOString();
      provider.amountValue = '1000.00';
      provider.referenceNo = providerRef();
      assert.equal(await paymentsService.expireOne(qr.paymentId), 'EXPIRED');
      assert.equal((await paymentRow(qr.paymentId)).STATUS, 'EXPIRED');
      await assertReview(owner, { relatedPaymentId: qr.paymentId, reviewReason: 'AMOUNT_MISMATCH', amount: 1000 });
    });

    it('penyedia tidak terjangkau → tetap EXPIRED (callback berikutnya jadi NEEDS_REVIEW)', async () => {
      const owner = await merchantOwner();
      const qr = await createDynamic(owner);
      await expireNow(qr.paymentId);
      provider.mode = 'error';
      assert.equal(await paymentsService.expireOne(qr.paymentId), 'EXPIRED');
    });

    it('belum lewat masa berlaku → tidak disentuh', async () => {
      const owner = await merchantOwner();
      const qr = await createDynamic(owner);
      assert.equal(await paymentsService.expireOne(qr.paymentId), null);
    });
  });

  describe('mutasi & detail (QR-10/11, BC-30/31/39)', () => {
    it('default hanya SUCCESS, filter sumber, paginasi; tunai tidak muncul', async () => {
      const owner = await merchantOwner();
      await createDynamic(owner, 5000); // PENDING
      await notify(staticCallback(owner.nmid, 7000));
      await withTransaction((conn) =>
        paymentsService.createCashForOrder(conn, { merchantId: owner.merchantId, orderId: null, amount: 9999, createdBy: owner.id }),
      );

      const res = await api(owner.token).get('/payments');
      assert.equal(res.status, 200);
      assert.deepEqual(res.body.data.map((p) => [p.amount, p.status, p.method]), [[7000, 'SUCCESS', 'QRIS']]);
      assert.deepEqual(res.body.meta, { page: 1, perPage: 20, total: 1, totalPages: 1 });

      const pending = await api(owner.token).get('/payments?status=PENDING&source=TERIMA_PEMBAYARAN');
      assert.deepEqual(pending.body.data.map((p) => p.amount), [5000]);
      assert.deepEqual((await api(owner.token).get('/payments?source=POS')).body.data, []);
    });

    it('filter lebih dari 6 bulan ke belakang → 422 (BC-39)', async () => {
      const owner = await merchantOwner();
      const res = await api(owner.token).get('/payments?dateFrom=2020-01-01');
      assert.equal(res.status, 422);
      assert.equal(res.body.error.details[0].field, 'dateFrom');
    });

    it('pembayaran merchant lain → 404; kasir tidak bisa melihat mutasi → 403', async () => {
      const a = await merchantOwner();
      const b = await merchantOwner();
      const qr = await createDynamic(a);
      assert.equal((await api(b.token).get(`/payments/${qr.paymentId}`)).status, 404);
      assert.equal((await api(b.token).post(`/payments/${qr.paymentId}/cancel`)).status, 404);

      const cashierId = randomUUID();
      const { hashPassword } = await import('../../src/utils/password.js');
      await query(
        `INSERT INTO users (id, merchant_id, role, name, username, password_hash, is_verified) VALUES (:id, :m, 'CASHIER', 'Andi', :u, :h, 1)`,
        { id: cashierId, m: a.merchantId, u: `${runId.slice(0, 4)}.p${randomInt(1e6)}`, h: await hashPassword('kasir12345') },
      );
      createdUserIds.add(cashierId);
      await query('UPDATE merchants SET pos_active = 1 WHERE id = :id', { id: a.merchantId });
      const { username } = { username: (await query('SELECT username FROM users WHERE id = :id', { id: cashierId })).rows[0].USERNAME };
      const login = await api().post('/auth/cashier/login').send({ username, password: 'kasir12345' });
      const cashier = api(login.body.data.tokens.accessToken);
      assert.equal((await cashier.get('/payments')).status, 403);
      assert.equal((await cashier.post(`/payments/${qr.paymentId}/inquiry`)).status, 404, 'kasir hanya pembayaran POS');
    });
  });

  describe('M9 per-outlet (QR-02/03/07, QR-10, BC-48)', () => {
    const codeChars = 'abcdefghijklmnopqrstuvwxyz0123456789';
    /** Outlet cabang (non-primary) + QRIS statis ber-NMID sendiri. */
    const addOutlet = async (merchantId, { status = 'ACTIVE' } = {}) => {
      const outletId = randomUUID();
      const code = Array.from({ length: 4 }, () => codeChars[randomInt(36)]).join('');
      const nmid = `ID10${String(randomInt(1e10, 1e11))}`;
      await query(
        `INSERT INTO outlets (id, merchant_id, code, name, display_name_qris, address, city_code, nmid, status, is_primary)
         VALUES (:id, :m, :code, :name, 'CABANG UJI', 'Jl. Cabang', 'JKT', :nmid, :status, 0)`,
        { id: outletId, m: merchantId, code: `${code}-02`, name: `Cabang ${runId}${randomInt(1e6)}`, nmid, status },
      );
      await query(
        `INSERT INTO qris_static (id, merchant_id, qr_string, nmid, mcc, city, outlet_id)
         VALUES (:id, :m, :qr, :nmid, '5812', 'JAKARTA', :outletId)`,
        { id: randomUUID(), m: merchantId, qr: buildStaticEmv({ nmid, merchantName: 'CABANG UJI', city: 'JAKARTA', mcc: '5812' }), nmid, outletId },
      );
      return { outletId, nmid };
    };
    const outletIdOfPayment = async (id) => (await query('SELECT outlet_id FROM payments WHERE id = :id', { id })).rows[0].OUTLET_ID;

    it('GET /qris/static: default = outlet utama + ref; ?outletId cabang = QRIS cabang; outletId asing → 404', async () => {
      const owner = await merchantOwner();
      const second = await addOutlet(owner.merchantId);
      const primary = await api(owner.token).get('/qris/static');
      assert.equal(primary.status, 200, JSON.stringify(primary.body));
      assert.equal(primary.body.data.outlet.id, owner.outletId);
      assert.equal(primary.body.data.nmid, owner.nmid);
      const cabang = await api(owner.token).get(`/qris/static?outletId=${second.outletId}`);
      assert.equal(cabang.body.data.outlet.id, second.outletId);
      assert.equal(cabang.body.data.nmid, second.nmid);
      assert.equal((await api(owner.token).get(`/qris/static?outletId=${randomUUID()}`)).status, 404);
    });

    it('kasir: GET /qris/static & /pdf = QRIS outlet penempatan (outletId request diabaikan); POST /qris/dynamic → 403', async () => {
      const owner = await merchantOwner();
      const second = await addOutlet(owner.merchantId);
      const { hashPassword } = await import('../../src/utils/password.js');
      const cashierId = randomUUID();
      const username = `${runId.slice(0, 4)}.q${randomInt(1e6)}`;
      await query(
        `INSERT INTO users (id, merchant_id, outlet_id, role, name, username, password_hash, is_verified)
         VALUES (:id, :m, :o, 'CASHIER', 'Sari', :u, :h, 1)`,
        { id: cashierId, m: owner.merchantId, o: second.outletId, u: username, h: await hashPassword('kasir12345') },
      );
      createdUserIds.add(cashierId);
      await query('UPDATE merchants SET pos_active = 1 WHERE id = :id', { id: owner.merchantId });
      const login = await api().post('/auth/cashier/login').send({ username, password: 'kasir12345' });
      assert.equal(login.status, 200, JSON.stringify(login.body));
      const cashier = api(login.body.data.tokens.accessToken);

      const own = await cashier.get('/qris/static');
      assert.equal(own.status, 200, JSON.stringify(own.body));
      assert.equal(own.body.data.outlet.id, second.outletId);
      assert.equal(own.body.data.nmid, second.nmid);
      const other = await cashier.get(`/qris/static?outletId=${owner.outletId}`);
      assert.equal(other.body.data.outlet.id, second.outletId, 'klaim outlet kasir menang');
      const pdf = await cashier.get('/qris/static/pdf');
      assert.equal(pdf.status, 200);
      assert.match(pdf.headers['content-disposition'], new RegExp(`qris-${second.nmid}\\.pdf`));
      assert.equal((await cashier.post('/qris/dynamic').send({ amount: 10000 })).status, 403);
    });

    it('POST /qris/dynamic: default outlet utama; outletId cabang → payment.outlet_id cabang + ref', async () => {
      const owner = await merchantOwner();
      const second = await addOutlet(owner.merchantId);
      const def = await api(owner.token).post('/qris/dynamic').send({ amount: 10000 });
      assert.equal(def.status, 201, JSON.stringify(def.body));
      assert.equal(def.body.data.outlet.id, owner.outletId);
      assert.equal(await outletIdOfPayment(def.body.data.paymentId), owner.outletId);
      const atSecond = await api(owner.token).post('/qris/dynamic').send({ amount: 12000, outletId: second.outletId });
      assert.equal(atSecond.body.data.outlet.id, second.outletId);
      assert.equal(await outletIdOfPayment(atSecond.body.data.paymentId), second.outletId);
    });

    it('POST /qris/dynamic ke outlet INACTIVE → 409 OUTLET_INACTIVE; outlet asing → 404', async () => {
      const owner = await merchantOwner();
      const off = await addOutlet(owner.merchantId, { status: 'INACTIVE' });
      const res = await api(owner.token).post('/qris/dynamic').send({ amount: 10000, outletId: off.outletId });
      assert.equal(res.status, 409);
      assert.equal(res.body.error.code, 'OUTLET_INACTIVE');
      const unknown = await api(owner.token).post('/qris/dynamic').send({ amount: 10000, outletId: randomUUID() });
      assert.equal(unknown.body.error.code, 'OUTLET_NOT_FOUND');
    });

    it('GET /payments: item membawa outlet; filter outletId memisahkan per outlet (QR-10)', async () => {
      const owner = await merchantOwner();
      const second = await addOutlet(owner.merchantId);
      await notify(staticCallback(owner.nmid, 11000));
      await notify(staticCallback(second.nmid, 22000));
      const all = await api(owner.token).get('/payments?source=STATIC_QRIS');
      assert.equal(all.body.data.length, 2);
      assert.ok(all.body.data.every((p) => p.outlet && p.outlet.id));
      const onlySecond = await api(owner.token).get(`/payments?source=STATIC_QRIS&outletId=${second.outletId}`);
      assert.deepEqual(onlySecond.body.data.map((p) => p.amount), [22000]);
      assert.equal(onlySecond.body.data[0].outlet.id, second.outletId);
    });

    it('webhook QRIS statis cabang: payment tercatat di outlet sesuai NMID (QR-07)', async () => {
      const owner = await merchantOwner();
      const second = await addOutlet(owner.merchantId);
      const ref = providerRef();
      assert.equal((await notify(staticCallback(second.nmid, 33000, ref))).body.responseCode, '2005200');
      const [row] = (await query('SELECT outlet_id FROM payments WHERE reference_no = :r', { r: ref })).rows;
      assert.equal(row.OUTLET_ID, second.outletId);
    });
  });
});
