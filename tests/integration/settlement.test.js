// Uji integrasi PRD 3.14 — rekening simulasi wondr (SIM-01..04), validasi onboarding (ONB-12), settlement
// (STL-01..05, BC-42..45) dan laporan email/notifikasi (NOTIF-06). Oracle + Redis nyata.
import { randomInt, randomUUID } from 'node:crypto';

const h = await import('../helpers/integration.js');
const { api, cleanupUsers, closeInfra, createSimAccount, createUser, initInfra, query, randomNik, uniq } = h;

/** Data KTP wajib saat admin membuat nasabah (SIM-01). */
const ktp = () => ({ nik: randomNik(), address: 'Jl. Uji No. 1, Jakarta' });

const { default: assert } = await import('node:assert/strict');
const { after, before, describe, it } = await import('node:test');
const { takeMails } = await import('../../src/lib/mailer.js');
const settlementService = await import('../../src/modules/settlement/settlement.service.js');

const infraReady = await initInfra('settlement.integration');
const createdUserIds = new Set();
const outletByMerchant = new Map();

// ---------------- Fixture ----------------

/** OWNER + merchant ACTIVE (setara QR-01) yang rekening pencairannya = rekening simulasi `account`. */
const merchantWithAccount = async ({ account, status = 'ACTIVE', lastRunDaysAgo = null } = {}) => {
  const owner = await createUser(createdUserIds);
  const sim = account ?? (await createSimAccount(createdUserIds));
  const merchantId = randomUUID();
  await query(
    `INSERT INTO merchants (id, owner_user_id, status, business_name, display_name_qris, mid, nmid, mcc,
       business_type_code, city_code, scale, settlement_account_id, activated_at, settlement_last_run_at)
     VALUES (:id, :owner, :status, :name, 'WARUNG UJI', :mid, :nmid, '5812', 'FNB', 'JKT', 'MIKRO', :acct,
       SYS_EXTRACT_UTC(SYSTIMESTAMP) - INTERVAL '30' DAY,
       CASE WHEN :days IS NULL THEN NULL ELSE SYS_EXTRACT_UTC(SYSTIMESTAMP) - NUMTODSINTERVAL(:days, 'DAY') END)`,
    {
      id: merchantId,
      owner: owner.id,
      status,
      name: `Warung Uji ${uniq()}`,
      mid: `1${String(randomInt(1e13, 1e14))}`,
      nmid: `ID10${String(randomInt(1e10, 1e11))}`,
      acct: sim.id,
      days: lastRunDaysAgo,
    },
  );
  await query('UPDATE users SET merchant_id = :m WHERE id = :id', { m: merchantId, id: owner.id });
  const outletId = randomUUID();
  await query(
    `INSERT INTO outlets (id, merchant_id, code, name, nmid, settlement_account_id, status, is_primary)
     VALUES (:id, :merchantId, :code, :name, :nmid, :accountId, 'ACTIVE', 1)`,
    {
      id: outletId,
      merchantId,
      code: `S${randomUUID().replaceAll('-', '').slice(0, 8).toUpperCase()}`,
      name: `Settlement ${uniq()}`,
      nmid: `ID${randomUUID().replaceAll('-', '').slice(0, 12).toUpperCase()}`,
      accountId: sim.id,
    },
  );
  outletByMerchant.set(merchantId, outletId);
  const login = await api().post('/auth/login').send({ identifier: owner.email, password: 'rahasia123' });
  return { ...owner, token: login.body.data.tokens.accessToken, merchantId, outletId, sim };
};

/** Sisipkan pembayaran langsung (status/metode/MDR bebas) untuk merchant. */
const insertPayment = async (
  merchantId,
  { amount, method = 'QRIS', status = 'SUCCESS', mdr = 0, source = 'STATIC_QRIS', orderId = null, hoursAgo = 1, outletId },
) => {
  const id = randomUUID();
  const selectedOutletId = outletId ?? outletByMerchant.get(merchantId);
  await query(
    `INSERT INTO payments (id, merchant_id, order_id, source, method, amount, status, reference_no, mdr_amount, net_amount,
       completed_at, paid_at, outlet_id)
     VALUES (:id, :merchantId, :orderId, :source, :method, :amount, :status, :ref, :mdr, :net,
       SYS_EXTRACT_UTC(SYSTIMESTAMP) - NUMTODSINTERVAL(:hoursAgo, 'HOUR'),
       SYS_EXTRACT_UTC(SYSTIMESTAMP) - NUMTODSINTERVAL(:hoursAgo, 'HOUR'), :outletId)`,
    { id, merchantId, orderId, source, method, amount, status, ref: `REF${randomInt(1e9, 1e10)}`, mdr, net: amount - mdr, hoursAgo, outletId: selectedOutletId },
  );
  return id;
};

/** Order POS REFUNDED + pembayaran QRIS SUCCESS-nya (BC-43: tidak ikut settlement). */
const insertRefundedOrderPayment = async (merchantId, amount) => {
  const orderId = randomUUID();
  const outletId = outletByMerchant.get(merchantId);
  await query(
    `INSERT INTO orders (id, merchant_id, outlet_id, order_number, status, method, gross_total, net_total)
     VALUES (:id, :merchantId, :outletId, :num, 'REFUNDED', 'QRIS', :amount, :amount)`,
    { id: orderId, merchantId, outletId, num: `TRX-${uniq()}`, amount },
  );
  return insertPayment(merchantId, { amount, source: 'POS', orderId });
};

const balanceOf = async (accountId) =>
  Number((await query('SELECT balance FROM sim_accounts WHERE id = :id', { id: accountId })).rows[0].BALANCE);

const settledIdOf = async (paymentId) =>
  (await query('SELECT settlement_id FROM payments WHERE id = :id', { id: paymentId })).rows[0].SETTLEMENT_ID;

/** Email & notifikasi dikirim fire-and-forget setelah commit → tunggu sebentar. */
const waitFor = async (fn, { timeoutMs = 3000 } = {}) => {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) return v;
    await new Promise((r) => setTimeout(r, 50));
  }
};

const nasabahLogin = (username, password = 'rahasia123') => api().post('/auth/nasabah/login').send({ username, password });

describe('PRD 3.14 — rekening simulasi wondr & settlement (integrasi)', { skip: !infraReady && 'Oracle/Redis tidak tersedia' }, () => {
  let admin;
  let verifier;

  before(async () => {
    admin = await createUser(createdUserIds, { role: 'SUPER_ADMIN' });
    verifier = await createUser(createdUserIds, { role: 'VERIFIER' });
  });

  after(async () => {
    await cleanupUsers(createdUserIds).catch((err) => console.error('cleanup settlement gagal:', err.message));
    await closeInfra();
  });

  describe('RBAC menu admin (SIM-01, STL-05: hanya SUPER_ADMIN)', () => {
    it('VERIFIER & OWNER → 403; SUPER_ADMIN → 200; tanpa token → 401', async () => {
      const owner = await createUser(createdUserIds);
      for (const path of ['/backoffice/sim-accounts', '/backoffice/settlements']) {
        assert.equal((await api(verifier.token).get(path)).status, 403, `VERIFIER ${path}`);
        assert.equal((await api(owner.token).get(path)).status, 403, `OWNER ${path}`);
        assert.equal((await api(admin.token).get(path)).status, 200, `SUPER_ADMIN ${path}`);
        assert.equal((await api().get(path)).status, 401);
      }
      assert.equal((await api(verifier.token).post('/backoffice/settlements/run').send({})).status, 403);
      assert.equal((await api(verifier.token).post('/backoffice/sim-accounts').send({})).status, 403);
    });

    it('NASABAH ditolak di API merchant & backoffice; OWNER ditolak di /wondr', async () => {
      const sim = await createSimAccount(createdUserIds);
      const login = await nasabahLogin(sim.username);
      assert.equal(login.status, 200, JSON.stringify(login.body));
      const token = login.body.data.tokens.accessToken;
      assert.equal(login.body.data.user.role, 'NASABAH');
      for (const path of ['/merchant', '/payments', '/settlements', '/backoffice/sim-accounts', '/onboarding/application']) {
        assert.equal((await api(token).get(path)).status, 403, path);
      }
      const owner = await createUser(createdUserIds);
      assert.equal((await api(owner.token).get('/wondr/account')).status, 403);
    });
  });

  describe('kelola rekening simulasi (SIM-01..03)', () => {
    it('buat → 201 + Location, nomor otomatis 10 digit, saldo awal tercatat sebagai mutasi; wajib ganti password', async () => {
      const username = `nsb${uniq()}`;
      const res = await api(admin.token)
        .post('/backoffice/sim-accounts')
        .send({ name: 'Siti Aminah', username, password: 'rahasia123', initialBalance: 50_000, ...ktp() });
      assert.equal(res.status, 201, JSON.stringify(res.body));
      const acct = res.body.data;
      createdUserIds.add(acct.userId);
      assert.match(res.headers.location, new RegExp(`/backoffice/sim-accounts/${acct.id}$`));
      assert.match(acct.accountNumber, /^[1-9][0-9]{9}$/);
      assert.equal(acct.balance, 50_000);
      assert.equal(acct.mustChangePassword, true);
      assert.equal(acct.merchant, null);

      const [row] = (await query('SELECT account_no_enc FROM sim_accounts WHERE id = :id', { id: acct.id })).rows;
      assert.ok(!row.ACCOUNT_NO_ENC.includes(acct.accountNumber), 'nomor rekening terenkripsi (BC-46)');

      const muts = await api(admin.token).get(`/backoffice/sim-accounts/${acct.id}/mutations`);
      assert.equal(muts.status, 200);
      assert.equal(muts.body.data.length, 1);
      assert.equal(muts.body.data[0].type, 'OPENING_BALANCE');
      assert.equal(muts.body.data[0].balanceAfter, 50_000);

      const search = await api(admin.token).get(`/backoffice/sim-accounts?q=${acct.accountNumber}`);
      assert.deepEqual(search.body.data.map((a) => a.id), [acct.id], 'cari nomor rekening persis');

      // Login pertama: mustChangePassword → ganti password.
      const login = await nasabahLogin(username);
      assert.equal(login.status, 200);
      assert.equal(login.body.data.user.mustChangePassword, true);
      const change = await api(login.body.data.tokens.accessToken)
        .patch('/auth/me/password')
        .send({ oldPassword: 'rahasia123', newPassword: 'barunih123' });
      assert.equal(change.status, 204);
    });

    it('username / nomor rekening ganda → 409 USERNAME_ALREADY_USED / ACCOUNT_NUMBER_ALREADY_USED', async () => {
      const sim = await createSimAccount(createdUserIds);
      const dupUser = await api(admin.token)
        .post('/backoffice/sim-accounts')
        .send({ name: 'X', username: sim.username, password: 'rahasia123', ...ktp() });
      assert.equal(dupUser.status, 409);
      assert.equal(dupUser.body.error.code, 'USERNAME_ALREADY_USED');

      const dupNo = await api(admin.token)
        .post('/backoffice/sim-accounts')
        .send({ name: 'X', username: `nsb${uniq()}`, password: 'rahasia123', accountNumber: sim.accountNumber, ...ktp() });
      assert.equal(dupNo.status, 409);
      assert.equal(dupNo.body.error.code, 'ACCOUNT_NUMBER_ALREADY_USED');
    });

    it('INACTIVE hanya menonaktifkan rekening, bukan login atau sesi nasabah', async () => {
      const sim = await createSimAccount(createdUserIds);
      const login = await nasabahLogin(sim.username);
      const token = login.body.data.tokens.accessToken;
      assert.equal((await api(token).get('/wondr/account')).status, 200);

      const off = await api(admin.token).patch(`/backoffice/sim-accounts/${sim.id}`).send({ status: 'INACTIVE' });
      assert.equal(off.status, 200, JSON.stringify(off.body));
      assert.equal(off.body.data.status, 'INACTIVE');
      assert.equal((await api(token).get('/wondr/account')).status, 200, 'sesi tetap aktif');
      assert.equal((await nasabahLogin(sim.username)).status, 200, 'login tetap aktif');

      await api(admin.token).patch(`/backoffice/sim-accounts/${sim.id}`).send({ status: 'ACTIVE' });
      assert.equal((await nasabahLogin(sim.username)).status, 200);
    });

    it('nama tidak bisa diubah bila rekening sudah dipakai merchant (BC-03) → 409', async () => {
      const m = await merchantWithAccount();
      const res = await api(admin.token).patch(`/backoffice/nasabah/${m.sim.userId}`).send({ name: 'Nama Lain' });
      assert.equal(res.status, 409);
      const detail = await api(admin.token).get(`/backoffice/sim-accounts/${m.sim.id}`);
      assert.equal(detail.body.data.merchant.id, m.merchantId);
    });

    it('data KTP (NIK + alamat): wajib saat buat, NIK termasking & terenkripsi, unik, bisa dicari', async () => {
      const base = () => ({ name: 'Ani Wijaya', username: `nsb${uniq()}`, password: 'rahasia123' });
      const missing = await api(admin.token).post('/backoffice/sim-accounts').send(base());
      assert.equal(missing.status, 422);
      assert.deepEqual(missing.body.error.details.map((d) => d.field).sort(), ['address', 'nik']);

      const data = ktp();
      const res = await api(admin.token).post('/backoffice/sim-accounts').send({ ...base(), ...data });
      assert.equal(res.status, 201, JSON.stringify(res.body));
      createdUserIds.add(res.body.data.userId);
      assert.equal(res.body.data.nik, `${data.nik.slice(0, 4)}********${data.nik.slice(-4)}`);
      assert.equal(res.body.data.address, data.address);
      const [row] = (await query('SELECT nik_enc FROM sim_accounts WHERE id = :id', { id: res.body.data.id })).rows;
      assert.ok(!row.NIK_ENC.includes(data.nik), 'NIK terenkripsi (BC-35)');

      // M9: identitas orang dicatat di nasabah_profiles saat rekening dibuat.
      const [profile] = (
        await query('SELECT nik_enc, nik_hash, address FROM nasabah_profiles WHERE user_id = :id', {
          id: res.body.data.userId,
        })
      ).rows;
      assert.ok(profile, 'nasabah_profiles terisi');
      assert.equal(profile.ADDRESS, data.address);
      assert.ok(!profile.NIK_ENC.includes(data.nik), 'NIK profil terenkripsi');

      const dup = await api(admin.token).post('/backoffice/sim-accounts').send({ ...base(), nik: data.nik, address: 'X' });
      assert.equal(dup.status, 409);
      assert.equal(dup.body.error.code, 'NIK_ALREADY_USED');

      const search = await api(admin.token).get(`/backoffice/sim-accounts?q=${data.nik}`);
      assert.deepEqual(search.body.data.map((a) => a.id), [res.body.data.id], 'cari NIK persis');
      assert.equal(search.body.data[0].nik, res.body.data.nik);
    });

    it('rekening lama tanpa NIK bisa dilengkapi; NIK bentrok → 409; NIK rekening yang dipakai merchant terkunci', async () => {
      const legacy = await createSimAccount(createdUserIds);
      const before = await api(admin.token).get(`/backoffice/sim-accounts/${legacy.id}`);
      assert.equal(before.body.data.nik, null);
      const data = ktp();
      const upd = await api(admin.token).patch(`/backoffice/nasabah/${legacy.userId}`).send(data);
      assert.equal(upd.status, 200, JSON.stringify(upd.body));
      assert.equal(upd.body.data.nik, `${data.nik.slice(0, 4)}********${data.nik.slice(-4)}`);
      assert.equal(upd.body.data.address, data.address);
      const account = await api(admin.token).get(`/backoffice/sim-accounts/${legacy.id}`);
      assert.equal(account.body.data.nik, upd.body.data.nik, 'identitas profil tersinkron ke tampilan rekening');

      const other = await createSimAccount(createdUserIds);
      const clash = await api(admin.token).patch(`/backoffice/nasabah/${other.userId}`).send({ nik: data.nik });
      assert.equal(clash.status, 409);
      assert.equal(clash.body.error.code, 'NIK_ALREADY_USED');

      const m = await merchantWithAccount({ account: await createSimAccount(createdUserIds, { nik: randomNik() }) });
      const locked = await api(admin.token).patch(`/backoffice/nasabah/${m.sim.userId}`).send({ nik: randomNik() });
      assert.equal(locked.status, 409);
      const addr = await api(admin.token).patch(`/backoffice/nasabah/${m.sim.userId}`).send({ address: 'Alamat baru' });
      assert.equal(addr.status, 200, 'alamat tetap bisa diubah');
    });

    it('reset password → mustChangePassword & sesi dicabut', async () => {
      const sim = await createSimAccount(createdUserIds);
      const token = (await nasabahLogin(sim.username)).body.data.tokens.accessToken;
      const res = await api(admin.token).post(`/backoffice/sim-accounts/${sim.id}/reset-password`).send({ newPassword: 'resetan123' });
      assert.equal(res.status, 204);
      assert.equal((await api(token).get('/wondr/account')).status, 401);
      const login = await nasabahLogin(sim.username, 'resetan123');
      assert.equal(login.status, 200);
      assert.equal(login.body.data.user.mustChangePassword, true);
    });

    it('akun NASABAH tidak bisa login lewat /auth/login maupun /auth/cashier/login', async () => {
      const sim = await createSimAccount(createdUserIds);
      assert.equal((await api().post('/auth/cashier/login').send({ username: sim.username, password: 'rahasia123' })).status, 401);
      assert.equal((await api().post('/auth/login').send({ identifier: sim.username, password: 'rahasia123' })).status, 401);
    });
  });

  describe('cek rekening + nomor HP sebelum registrasi (ONB-13, publik)', () => {
    const check = (body) => api().post('/onboarding/bank-account/check').send(body);
    const phone = () => `08${randomInt(1e9, 1e10)}`;

    it('VALID + HP cocok → nama termasking; HP beda → phoneMatches=false tanpa nama; tanpa token', async () => {
      const hp = phone();
      const sim = await createSimAccount(createdUserIds, { holderName: 'Rina Lestari', phone: hp });
      const ok = await check({ accountNumber: sim.accountNumber, phone: hp });
      assert.equal(ok.status, 200, JSON.stringify(ok.body));
      assert.deepEqual(ok.body.data, { status: 'VALID', phoneMatches: true, holderNameMasked: 'RI** LE*****' });

      const beda = await check({ accountNumber: sim.accountNumber, phone: phone() });
      assert.deepEqual(beda.body.data, { status: 'VALID', phoneMatches: false, holderNameMasked: null });
    });

    it('rekening tanpa data HP → phoneMatches=null (lewati cek HP)', async () => {
      const sim = await createSimAccount(createdUserIds, { holderName: 'Budi Santoso' });
      const res = await check({ accountNumber: sim.accountNumber, phone: phone() });
      assert.deepEqual(res.body.data, { status: 'VALID', phoneMatches: null, holderNameMasked: 'BU** SA*****' });
    });

    it('tidak terdaftar / nonaktif → NOT_FOUND; dipakai merchant → ALREADY_LINKED; tanpa data lain', async () => {
      const none = await check({ accountNumber: '9999999999', phone: phone() });
      assert.deepEqual(none.body.data, { status: 'NOT_FOUND', phoneMatches: null, holderNameMasked: null });
      const hp = phone();
      const off = await createSimAccount(createdUserIds, { status: 'INACTIVE', phone: hp });
      assert.equal((await check({ accountNumber: off.accountNumber, phone: hp })).body.data.status, 'NOT_FOUND');
      const linked = await merchantWithAccount();
      const res = await check({ accountNumber: linked.sim.accountNumber, phone: phone() });
      assert.deepEqual(res.body.data, { status: 'ALREADY_LINKED', phoneMatches: null, holderNameMasked: null });
    });

    it('format salah / field asing → 422', async () => {
      assert.equal((await check({ accountNumber: '12ab', phone: '0812345678' })).status, 422);
      assert.equal((await check({ accountNumber: '1234567890', phone: '+6281234' })).status, 422);
      assert.equal((await check({ accountNumber: '1234567890', phone: '081234567890', x: 1 })).status, 422);
    });

    it('admin bisa mengisi & mengubah nomor HP rekening; format salah → 422', async () => {
      const hp = phone();
      const res = await api(admin.token)
        .post('/backoffice/sim-accounts')
        .send({ name: 'Dewi', username: `nsb${uniq()}`, password: 'rahasia123', phone: hp, ...ktp() });
      assert.equal(res.status, 201, JSON.stringify(res.body));
      createdUserIds.add(res.body.data.userId);
      assert.equal(res.body.data.phone, hp);
      const hp2 = phone();
      const upd = await api(admin.token).patch(`/backoffice/nasabah/${res.body.data.userId}`).send({ phone: hp2 });
      assert.equal(upd.body.data.phone, hp2);
      assert.equal((await check({ accountNumber: res.body.data.accountNumber, phone: hp2 })).body.data.phoneMatches, true);
      const bad = await api(admin.token).patch(`/backoffice/nasabah/${res.body.data.userId}`).send({ phone: '12345' });
      assert.equal(bad.status, 422);
    });
  });

  describe('validasi rekening di onboarding (ONB-12)', () => {
    it('nomor tak terdaftar / nonaktif → 422 BANK_ACCOUNT_NOT_FOUND; dipakai merchant lain → 409 BANK_ACCOUNT_ALREADY_LINKED', async () => {
      const owner = await createUser(createdUserIds);
      const put = (accountNumber) => api(owner.token).put('/onboarding/application').send({ bankAccount: { accountNumber } });

      const unknown = await put('9999999999');
      assert.equal(unknown.status, 422);
      assert.equal(unknown.body.error.code, 'BANK_ACCOUNT_NOT_FOUND');
      assert.equal(unknown.body.error.details[0].field, 'bankAccount.accountNumber');

      const inactive = await createSimAccount(createdUserIds, { status: 'INACTIVE' });
      assert.equal((await put(inactive.accountNumber)).body.error.code, 'BANK_ACCOUNT_NOT_FOUND');

      const linked = await merchantWithAccount();
      const res = await put(linked.sim.accountNumber);
      assert.equal(res.status, 409);
      assert.equal(res.body.error.code, 'BANK_ACCOUNT_ALREADY_LINKED');

      const ok = await createSimAccount(createdUserIds);
      assert.equal((await put(ok.accountNumber)).status, 200);
    });

    it('nama pemilik rekening diubah manual ≠ nama pemegang rekening → ringkasan tidak lengkap (BC-03)', async () => {
      const owner = await createUser(createdUserIds);
      const sim = await createSimAccount(createdUserIds, { holderName: 'Orang Lain' });
      const put = await api(owner.token)
        .put('/onboarding/application')
        .send({ owner: { name: 'Budi Santoso' }, bankAccount: { accountNumber: sim.accountNumber, accountHolderName: 'Budi Santoso' } });
      assert.equal(put.body.data.bankAccount.accountHolderName, 'Orang Lain', 'nama diisi otomatis dari rekening');
      await api(owner.token).put('/onboarding/application').send({ bankAccount: { accountHolderName: 'Budi Santoso' } });
      const summary = await api(owner.token).get('/onboarding/application/summary');
      assert.equal(summary.body.data.complete, false);
      assert.ok(summary.body.data.missing.some((m) => m.section === 'bankAccount' && m.field === 'accountHolderName'));
    });
  });

  describe('settlement (STL-01..05, BC-42..45, NOTIF-06)', () => {
    it('manual: hanya QRIS SUCCESS belum disettle & bukan order REFUNDED; MDR dipotong; saldo + mutasi; email & notifikasi', async () => {
      const m = await merchantWithAccount();
      const included = [
        await insertPayment(m.merchantId, { amount: 25_000, mdr: 0 }),
        await insertPayment(m.merchantId, { amount: 750_000, mdr: 2_250, source: 'TERIMA_PEMBAYARAN' }),
      ];
      const excluded = [
        await insertPayment(m.merchantId, { amount: 10_000, method: 'CASH', source: 'POS' }),
        await insertPayment(m.merchantId, { amount: 9_000, status: 'NEEDS_REVIEW' }),
        await insertPayment(m.merchantId, { amount: 8_000, status: 'PENDING' }),
        await insertRefundedOrderPayment(m.merchantId, 7_000),
      ];

      const run = await api(admin.token).post('/backoffice/settlements/run').send({ merchantId: m.merchantId });
      assert.equal(run.status, 200, JSON.stringify(run.body));
      assert.deepEqual({ ...run.body.data, settlementIds: undefined }, {
        merchantsChecked: 1, outletsChecked: 1, succeeded: 1, failed: 0, skipped: 0, settlementIds: undefined,
      });
      const [settlementId] = run.body.data.settlementIds;

      for (const id of included) assert.equal(await settledIdOf(id), settlementId);
      for (const id of excluded) assert.equal(await settledIdOf(id), null);
      assert.equal(await balanceOf(m.sim.id), 772_750);

      // OWNER: daftar & rincian (STL-04), rekening termasking.
      const list = await api(m.token).get('/settlements');
      assert.equal(list.status, 200);
      const item = list.body.data[0];
      assert.equal(item.id, settlementId);
      assert.equal(item.status, 'SUCCESS');
      assert.deepEqual([item.transactionCount, item.grossAmount, item.mdrAmount, item.netAmount], [2, 775_000, 2_250, 772_750]);
      assert.equal(item.accountNumberMasked, `${m.sim.accountNumber.slice(0, 4)}**${m.sim.accountNumber.slice(-4)}`);
      const detail = await api(m.token).get(`/settlements/${settlementId}`);
      assert.deepEqual(detail.body.data.payments.map((p) => p.paymentId).sort(), [...included].sort());

      // Ringkasan berikutnya: semua sudah dicairkan; jadwal berikutnya = jam jadwal WIB berikutnya; rekening termasking.
      const upcoming = await api(m.token).get('/settlements/upcoming');
      assert.equal(upcoming.status, 200, JSON.stringify(upcoming.body));
      assert.equal(upcoming.body.data.pendingCount, 0, 'CASH/NEEDS_REVIEW/PENDING/REFUNDED tidak dihitung');
      assert.deepEqual(upcoming.body.data.scheduleWib, ['08:00', '11:00', '14:00', '17:00', '20:00']);
      assert.equal(upcoming.body.data.account.accountNumberMasked, item.accountNumberMasked);
      const hours = (Date.parse(upcoming.body.data.nextSettlementAt) - Date.now()) / 3_600_000;
      assert.ok(hours > 0 && hours <= 12, `jadwal berikutnya ≤ 12 jam lagi (${hours})`);
      assert.match(upcoming.body.data.nextSettlementAt, /T(08|11|14|17|20):00:00\+07:00$/);
      await insertPayment(m.merchantId, { amount: 10_000, mdr: 100 });
      const upcoming2 = await api(m.token).get('/settlements/upcoming');
      assert.deepEqual(
        [upcoming2.body.data.pendingCount, upcoming2.body.data.pendingGross, upcoming2.body.data.pendingNet],
        [1, 10_000, 9_900],
      );

      const payment = await api(m.token).get(`/payments/${included[0]}`);
      assert.equal(payment.body.data.settlementId, settlementId);

      // Nasabah pemilik rekening melihat kredit settlement (SIM-04).
      const nasabahToken = (await nasabahLogin(m.sim.username)).body.data.tokens.accessToken;
      const acct = await api(nasabahToken).get('/wondr/account');
      assert.equal(acct.body.data.accountNumber, m.sim.accountNumber, 'nasabah melihat nomor utuh');
      assert.equal(acct.body.data.balance, 772_750);
      const muts = await api(nasabahToken).get('/wondr/account/mutations');
      assert.equal(muts.body.data[0].type, 'SETTLEMENT');
      assert.equal(muts.body.data[0].settlementId, settlementId);
      assert.match(muts.body.data[0].merchantName, /^Warung Uji/);

      // NOTIF-06: email ke OWNER + notifikasi in-app + email_sent_at.
      const mails = await waitFor(() => {
        const got = takeMails(m.email);
        return got.length ? got : null;
      });
      assert.ok(mails?.length === 1, 'satu email laporan');
      assert.match(mails[0].subject, /Rp772\.750/);
      assert.ok(!mails[0].text.includes(m.sim.accountNumber), 'rekening termasking di email');
      const notif = await waitFor(async () =>
        (await query("SELECT COUNT(*) AS n FROM notifications WHERE user_id = :id AND notif_type = 'SETTLEMENT_SUCCESS'", { id: m.id })).rows[0].N,
      );
      assert.equal(Number(notif), 1);
      const sent = await waitFor(async () =>
        (await query('SELECT email_sent_at FROM settlements WHERE id = :id', { id: settlementId })).rows[0].EMAIL_SENT_AT,
      );
      assert.ok(sent);
    });

    it('idempoten: dijalankan ulang & paralel tidak mengkredit dua kali (BC-42)', async () => {
      const m = await merchantWithAccount();
      await insertPayment(m.merchantId, { amount: 100_000, mdr: 0 });

      const results = await Promise.all([
        settlementService.settleMerchant(m.merchantId, { actor: 'TEST', force: true }),
        settlementService.settleMerchant(m.merchantId, { actor: 'TEST', force: true }),
        settlementService.settleMerchant(m.merchantId, { actor: 'TEST', force: true }),
      ]);
      assert.equal(results.filter((r) => r.outcome === 'SUCCESS').length, 1);
      assert.equal(await balanceOf(m.sim.id), 100_000);

      const again = await api(admin.token).post('/backoffice/settlements/run').send({ merchantId: m.merchantId });
      assert.equal(again.body.data.succeeded, 0, 'tidak ada pembayaran baru');
      assert.equal(await balanceOf(m.sim.id), 100_000);
      const { rows } = await query('SELECT COUNT(*) AS n FROM settlements WHERE merchant_id = :m', { m: m.merchantId });
      assert.equal(Number(rows[0].N), 1);
      takeMails(m.email);
    });

    it('M9: settlement dipisah per outlet/rekening dan digest hanya sekali per merchant', async () => {
      const m = await merchantWithAccount();
      const secondAccount = await createSimAccount(createdUserIds);
      const secondOutletId = randomUUID();
      const secondOutletName = `Settlement cabang ${uniq()}`;
      const secondOutletCode = `S${randomUUID().replaceAll('-', '').slice(0, 8).toUpperCase()}`;
      await query(
        `INSERT INTO outlets (id, merchant_id, code, name, nmid, settlement_account_id, status, is_primary)
         VALUES (:id, :merchantId, :code, :name, :nmid, :accountId, 'ACTIVE', 0)`,
        {
          id: secondOutletId,
          merchantId: m.merchantId,
          code: secondOutletCode,
          name: secondOutletName,
          nmid: `ID${randomUUID().replaceAll('-', '').slice(0, 12).toUpperCase()}`,
          accountId: secondAccount.id,
        },
      );
      await insertPayment(m.merchantId, { amount: 20_000, mdr: 200, outletId: m.outletId });
      await insertPayment(m.merchantId, { amount: 30_000, mdr: 300, outletId: secondOutletId });

      const run = await api(admin.token).post('/backoffice/settlements/run').send({ merchantId: m.merchantId });
      assert.equal(run.status, 200, JSON.stringify(run.body));
      assert.deepEqual(
        [run.body.data.outletsChecked, run.body.data.succeeded, run.body.data.failed, run.body.data.skipped],
        [2, 2, 0, 0],
      );
      assert.equal(await balanceOf(m.sim.id), 19_800);
      assert.equal(await balanceOf(secondAccount.id), 29_700);

      const { rows } = await query(
        'SELECT outlet_id, sim_account_id FROM settlements WHERE merchant_id = :merchantId',
        { merchantId: m.merchantId },
      );
      assert.deepEqual(
        rows.map((row) => [row.OUTLET_ID, row.SIM_ACCOUNT_ID]).sort(([a], [b]) => a.localeCompare(b)),
        [[m.outletId, m.sim.id], [secondOutletId, secondAccount.id]].sort(([a], [b]) => a.localeCompare(b)),
      );
      assert.equal((await api(m.token).get(`/settlements?outletId=${secondOutletId}`)).body.data.length, 1);

      const mails = await waitFor(() => {
        const got = takeMails(m.email);
        return got.length ? got : null;
      });
      assert.equal(mails.length, 1, 'satu email digest untuk dua settlement outlet');
      assert.match(mails[0].text, new RegExp(`Outlet ${secondOutletCode}`));
      const notificationCount = await waitFor(async () =>
        (
          await query(
            "SELECT COUNT(*) AS n FROM notifications WHERE user_id = :id AND notif_type = 'SETTLEMENT_SUCCESS'",
            { id: m.id },
          )
        ).rows[0].N,
      );
      assert.equal(Number(notificationCount), 1);
    });

    it('jadwal 5x sehari (STL-01): sudah diproses setelah jadwal terakhir → dilewati; belum → disettle oleh job', async () => {
      // Jeda antarjadwal maks 12 jam (20:00 → 08:00), jadi pembayaran 24 jam lalu pasti ≤ batas jadwal terakhir.
      const fresh = await merchantWithAccount({ lastRunDaysAgo: 0 });
      const due = await merchantWithAccount({ lastRunDaysAgo: 2 });
      const pFresh = await insertPayment(fresh.merchantId, { amount: 20_000, hoursAgo: 24 });
      const pDue = await insertPayment(due.merchantId, { amount: 30_000, hoursAgo: 24 });

      // Seperti job (force=false), dibatasi ke merchant uji agar data lain di DB tidak ikut diproses.
      const r1 = await settlementService.runSettlements({ merchantId: fresh.merchantId });
      const r2 = await settlementService.runSettlements({ merchantId: due.merchantId });
      assert.equal(r1.merchantsChecked, 0, 'kueri kandidat menyaring yang belum jatuh tempo');
      assert.equal(r2.succeeded, 1);
      assert.equal(await settledIdOf(pFresh), null, 'sudah diproses setelah jadwal terakhir');
      assert.ok(await settledIdOf(pDue), 'jadwal terlewat → disettle');
      assert.equal(await balanceOf(due.sim.id), 30_000);
      const [row] = (await query('SELECT settlement_last_run_at FROM merchants WHERE id = :id', { id: due.merchantId })).rows;
      assert.ok(row.SETTLEMENT_LAST_RUN_AT, 'jangkar siklus bergeser');
      takeMails(due.email);
    });

    it('rekening nonaktif → FAILED (STL-03), pembayaran tetap belum disettle lalu ikut setelah aktif', async () => {
      const m = await merchantWithAccount();
      const p = await insertPayment(m.merchantId, { amount: 40_000 });
      await query("UPDATE sim_accounts SET status = 'INACTIVE' WHERE id = :id", { id: m.sim.id });

      const run = await api(admin.token).post('/backoffice/settlements/run').send({ merchantId: m.merchantId });
      assert.equal(run.body.data.failed, 1);
      assert.equal(await settledIdOf(p), null);
      const list = await api(m.token).get('/settlements?status=FAILED');
      assert.equal(list.body.data[0].failureReason, 'Rekening pencairan simulasi wondr tidak aktif');
      assert.equal(await balanceOf(m.sim.id), 0);

      await query("UPDATE sim_accounts SET status = 'ACTIVE' WHERE id = :id", { id: m.sim.id });
      await api(admin.token).post('/backoffice/settlements/run').send({ merchantId: m.merchantId });
      assert.ok(await settledIdOf(p));
      assert.equal(await balanceOf(m.sim.id), 40_000);
      takeMails(m.email);
    });

    it('merchant SUSPENDED tidak disettle (BC-44); settlement merchant lain → 404 (BC-31)', async () => {
      const suspended = await merchantWithAccount({ status: 'SUSPENDED' });
      const p = await insertPayment(suspended.merchantId, { amount: 15_000 });
      const run = await api(admin.token).post('/backoffice/settlements/run').send({ merchantId: suspended.merchantId });
      assert.equal(run.body.data.merchantsChecked, 0);
      assert.equal(await settledIdOf(p), null);

      const a = await merchantWithAccount();
      await insertPayment(a.merchantId, { amount: 5_000 });
      const [sid] = (await api(admin.token).post('/backoffice/settlements/run').send({ merchantId: a.merchantId })).body.data.settlementIds;
      assert.ok(sid, 'settlement merchant A terbentuk');
      assert.equal((await api(a.token).get(`/settlements/${sid}`)).status, 200);
      const b = await merchantWithAccount();
      assert.equal((await api(b.token).get(`/settlements/${sid}`)).status, 404);
      takeMails(a.email);
    });

    it('run manual merchant tak dikenal → 404; daftar admin bisa difilter merchantId', async () => {
      assert.equal((await api(admin.token).post('/backoffice/settlements/run').send({ merchantId: randomUUID() })).status, 404);
      const m = await merchantWithAccount();
      await insertPayment(m.merchantId, { amount: 1_000 });
      await api(admin.token).post('/backoffice/settlements/run').send({ merchantId: m.merchantId });
      const list = await api(admin.token).get(`/backoffice/settlements?merchantId=${m.merchantId}`);
      assert.equal(list.status, 200);
      assert.equal(list.body.data.length, 1);
      assert.equal(list.body.data[0].merchantId, m.merchantId);
      takeMails(m.email);
    });
  });
});

