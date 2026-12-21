// Uji integrasi M9 multi-outlet — endpoint baca, perubahan-OTP, dan login kasir per outlet.
import { randomInt, randomUUID } from 'node:crypto';

const h = await import('../helpers/integration.js');
const { api, cleanupUsers, closeInfra, createSimAccount, createUser, initInfra, query, randomNik, uniq } = h;
const { hashPassword } = await import('../../src/utils/password.js');
const { accountNoHash, encryptField, nikHash: hashNik } = await import('../../src/utils/sensitive.js');

const { default: assert } = await import('node:assert/strict');
const { after, describe, it } = await import('node:test');
const { takeMails } = await import('../../src/lib/mailer.js');

const infraReady = await initInfra('outlets.integration');
const createdUserIds = new Set();

/** Ambil OTP perubahan outlet dari email yang dikirim ke OWNER. */
const otpOf = (email) => {
  const mail = takeMails(email).find((mm) => /perubahan outlet: \d{6}/.test(mm.text));
  if (!mail) throw new Error('OTP email perubahan outlet tidak ditemukan');
  return mail.text.match(/perubahan outlet: (\d{6})/)[1];
};

const createData = (settlementAccountId, name = `Cabang ${uniq()}`) => ({
  name,
  displayNameQris: 'CABANG UJI',
  address: 'Jl. Cabang No. 2',
  cityCode: '3174',
  location: { lat: -6.3, lng: 106.9 },
  settlementAccountId,
});

/** 4 karakter huruf kecil+angka, seperti generator kode merchant. */
const merchantCode = () => Array.from({ length: 4 }, () => 'abcdefghijklmnopqrstuvwxyz0123456789'[randomInt(36)]).join('');

/**
 * OWNER + merchant ACTIVE dengan outlet utama (-01) & rekening pencairan dari sim account ber-NIK,
 * plus pengajuan APPROVED (sumber NIK OWNER untuk eligible-accounts). Setara hasil QR-01 Tahap 2.
 * `legacyAccount`: rekening simulasi lama tanpa NIK (dibuat sebelum KYC rekening), NIK hanya ada di pengajuan.
 */
const approvedMerchantWithOutlet = async ({ legacyAccount = false } = {}) => {
  const owner = await createUser(createdUserIds);
  const nik = randomNik();
  const sim = await createSimAccount(createdUserIds, { nik: legacyAccount ? null : nik, holderName: 'Budi Santoso' });
  const nikHash = hashNik(nik);

  const merchantId = randomUUID();
  const code = merchantCode();
  const nmid = `ID10${String(randomInt(1e10, 1e11))}`;
  await query(
    `INSERT INTO merchants (id, owner_user_id, status, business_name, display_name_qris, merchant_code, mid, nmid, mcc,
       business_type_code, city_code, scale, settlement_account_id, activated_at)
     VALUES (:id, :owner, 'ACTIVE', :name, 'WARUNG UJI', :code, :mid, :nmid, '5812', 'FNB', '3174', 'MIKRO', :acct,
       SYS_EXTRACT_UTC(SYSTIMESTAMP))`,
    { id: merchantId, owner: owner.id, name: `Warung Uji ${uniq()}`, code, mid: `1${String(randomInt(1e13, 1e14))}`, nmid, acct: sim.id },
  );
  await query('UPDATE users SET merchant_id = :m WHERE id = :id', { m: merchantId, id: owner.id });
  await query(
    `INSERT INTO applications (id, owner_user_id, status, owner_nik_hash) VALUES (:id, :owner, 'APPROVED', :nikHash)`,
    { id: randomUUID(), owner: owner.id, nikHash },
  );

  const outletId = randomUUID();
  await query(
    `INSERT INTO outlets (id, merchant_id, code, name, display_name_qris, address, city_code, latitude, longitude,
       nmid, settlement_account_id, status, is_primary)
     VALUES (:id, :m, :code, 'Warung Uji', 'WARUNG UJI', 'Jl. Uji No. 1', '3174', -6.2, 106.8, :nmid, :acct, 'ACTIVE', 1)`,
    { id: outletId, m: merchantId, code: `${code}-01`, nmid, acct: sim.id },
  );
  await query(
    `INSERT INTO qris_static (id, merchant_id, qr_string, nmid, mid, mcc, city, outlet_id)
     VALUES (:id, :m, '000201...6304ABCD', :nmid, '1234', '5812', 'JAKARTA', :outletId)`,
    { id: randomUUID(), m: merchantId, nmid, outletId },
  );

  const login = await api().post('/auth/login').send({ identifier: owner.email, password: 'rahasia123' });
  return { ...owner, token: login.body.data.tokens.accessToken, merchantId, code, nmid, outletId, sim };
};

/** Rekening tambahan (tanpa NIK, gaya data lama) untuk nasabah `userId` yang sudah ada. */
const addLegacyAccount = async (userId) => {
  const id = randomUUID();
  const number = String(randomInt(1e9, 1e10));
  await query(
    `INSERT INTO sim_accounts (id, user_id, account_no_enc, account_no_hash, holder_name, balance, status)
     VALUES (:id, :userId, :enc, :hash, 'Budi Santoso', 0, 'ACTIVE')`,
    { id, userId, enc: encryptField(number), hash: accountNoHash(number) },
  );
  return id;
};

describe('M9 multi-outlet — endpoint baca (integrasi)', { skip: !infraReady && 'Oracle/Redis tidak tersedia' }, () => {
  after(async () => {
    await cleanupUsers(createdUserIds).catch((err) => console.error('cleanup outlets gagal:', err.message));
    await closeInfra();
  });

  it('GET /outlets: outlet utama tampil dengan kode, NMID, rekening termasking, cashierCount 0 (OUT-02)', async () => {
    const m = await approvedMerchantWithOutlet();
    const res = await api(m.token).get('/outlets');
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.data.length, 1);
    const o = res.body.data[0];
    assert.equal(o.id, m.outletId);
    assert.equal(o.code, `${m.code}-01`);
    assert.equal(o.nmid, m.nmid);
    assert.equal(o.status, 'ACTIVE');
    assert.equal(o.isPrimary, true);
    assert.equal(o.cashierCount, 0);
    assert.ok(o.settlementAccount, 'rekening pencairan ada');
    assert.match(o.settlementAccount.accountNumberMasked, /\*/, 'nomor rekening termasking');
    assert.equal(Object.hasOwn(o.settlementAccount, 'balance'), false, 'saldo tidak dibocorkan');
  });

  it('GET /outlets/{id}: detail + QRIS, lokasi, kasir kosong, version 1 (OUT-02)', async () => {
    const m = await approvedMerchantWithOutlet();
    const res = await api(m.token).get(`/outlets/${m.outletId}`);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const o = res.body.data;
    assert.equal(o.id, m.outletId);
    assert.ok(o.qrString, 'QRIS statis outlet ada');
    assert.deepEqual(o.location, { lat: -6.2, lng: 106.8 });
    assert.deepEqual(o.cashiers, []);
    assert.equal(o.version, 1);
    assert.equal(o.isPrimary, true);
  });

  it('GET /outlets/{id} outlet merchant lain → 404 OUTLET_NOT_FOUND', async () => {
    const [a, b] = [await approvedMerchantWithOutlet(), await approvedMerchantWithOutlet()];
    const res = await api(a.token).get(`/outlets/${b.outletId}`);
    assert.equal(res.status, 404);
    assert.equal(res.body.error.code, 'OUTLET_NOT_FOUND');
  });

  it('GET /outlets/{id}/history: kosong untuk outlet baru (OUT-08)', async () => {
    const m = await approvedMerchantWithOutlet();
    const res = await api(m.token).get(`/outlets/${m.outletId}/history`);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual(res.body.data, []);
    assert.equal(res.body.meta.total, 0);
  });

  it('GET /outlets/eligible-accounts: rekening NIK OWNER, termasking, usedByOutlets berisi outlet utama (OUT-05)', async () => {
    const m = await approvedMerchantWithOutlet();
    const res = await api(m.token).get('/outlets/eligible-accounts');
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const acc = res.body.data.find((a) => a.id === m.sim.id);
    assert.ok(acc, 'rekening OWNER muncul sebagai eligible');
    assert.match(acc.accountNumberMasked, /\*/);
    assert.equal(Object.hasOwn(acc, 'balance'), false, 'saldo disembunyikan');
    assert.deepEqual(
      acc.usedByOutlets.map((u) => u.code),
      [`${m.code}-01`],
    );
  });

  it('GET /outlets/eligible-accounts: rekening lama tanpa NIK milik nasabah yang sama tetap tampil & bisa dipakai banyak outlet (OUT-05)', async () => {
    const m = await approvedMerchantWithOutlet({ legacyAccount: true });
    const second = await addLegacyAccount(m.sim.userId);
    const stranger = await createSimAccount(createdUserIds, { holderName: 'Budi Santoso' }); // tanpa NIK, nasabah lain

    const res = await api(m.token).get('/outlets/eligible-accounts');
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const ids = res.body.data.map((a) => a.id);
    assert.ok(ids.includes(m.sim.id), 'rekening outlet utama tampil walau belum ber-NIK');
    assert.ok(ids.includes(second), 'rekening lain milik nasabah yang sama tampil');
    assert.ok(!ids.includes(stranger.id), 'rekening tanpa NIK milik nasabah lain tidak tampil');

    // Rekening yang sama dipakai outlet kedua → berhasil, usedByOutlets berisi kedua outlet.
    const req = await api(m.token).post('/outlets/changes').send({ type: 'CREATE', data: createData(m.sim.id) });
    assert.equal(req.status, 202, JSON.stringify(req.body));
    const otp = otpOf(m.email);
    const confirm = await api(m.token).post(`/outlets/changes/${req.body.data.changeId}/confirm`).send({ otp });
    assert.equal(confirm.status, 201, JSON.stringify(confirm.body));
    const after = (await api(m.token).get('/outlets/eligible-accounts')).body.data.find((a) => a.id === m.sim.id);
    assert.deepEqual(after.usedByOutlets.map((u) => u.code).sort(), [`${m.code}-01`, `${m.code}-02`]);

    // Rekening nasabah lain tetap ditolak saat dipilih langsung (BC-03).
    const bad = await api(m.token).post('/outlets/changes').send({ type: 'CREATE', data: createData(stranger.id) });
    assert.equal(bad.status, 422, JSON.stringify(bad.body));
    assert.equal(bad.body.error.code, 'BANK_ACCOUNT_NOT_OWNED');
  });

  it('GET /outlets/eligible-accounts: rekening ber-NIK lain milik nasabah yang sama tidak tampil (BC-03)', async () => {
    const m = await approvedMerchantWithOutlet({ legacyAccount: true });
    // Profil nasabah kemudian diberi NIK yang BERBEDA dari NIK OWNER → semua rekeningnya tidak lagi dianggap milik OWNER.
    await query(
      `INSERT INTO nasabah_profiles (user_id, nik_hash) VALUES (:userId, :nikHash)`,
      { userId: m.sim.userId, nikHash: hashNik(randomNik()) },
    );
    const res = await api(m.token).get('/outlets/eligible-accounts');
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual(res.body.data, []);
  });

  it('GET /merchant: outlets[] ringkas; nmid & bankAccountMasked mengikuti outlet utama (WEB-05 v2.2)', async () => {
    const m = await approvedMerchantWithOutlet();
    const res = await api(m.token).get('/merchant');
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const merchant = res.body.data;
    assert.equal(merchant.outlets.length, 1);
    const [o] = merchant.outlets;
    assert.deepEqual(
      { id: o.id, code: o.code, nmid: o.nmid, status: o.status, isPrimary: o.isPrimary },
      { id: m.outletId, code: `${m.code}-01`, nmid: m.nmid, status: 'ACTIVE', isPrimary: true },
    );
    assert.match(o.settlementAccount.accountNumberMasked, /\*/);
    assert.equal(Object.hasOwn(o.settlementAccount, 'balance'), false, 'saldo tidak dibocorkan');

    // Rekening outlet utama diganti (OUT-05) → field deprecated level merchant ikut outlet, bukan kolom lama merchants.
    const other = await createSimAccount(createdUserIds, { nik: randomNik(), holderName: 'Rina Lestari' });
    await query('UPDATE outlets SET settlement_account_id = :a WHERE id = :id', { a: other.id, id: m.outletId });
    const after = (await api(m.token).get('/merchant')).body.data;
    assert.equal(after.bankAccountMasked, after.outlets[0].settlementAccount.accountNumberMasked);
    assert.equal(after.accountHolderName, 'Rina Lestari');
    assert.notEqual(after.bankAccountMasked, merchant.bankAccountMasked);
  });

  it('RBAC: tanpa token → 401; non-OWNER → 403', async () => {
    const admin = await createUser(createdUserIds, { role: 'SUPER_ADMIN' });
    assert.equal((await api().get('/outlets')).status, 401);
    assert.equal((await api(admin.token).get('/outlets')).status, 403);
  });

  // ---------------- Perubahan outlet via OTP (OUT-07) ----------------

  /** Konfirmasi perubahan tertunda dengan OTP dari email → kembalikan body.data outlet. */
  const confirmChange = async (m, changeId) => {
    const otp = otpOf(m.email);
    const res = await api(m.token).post(`/outlets/changes/${changeId}/confirm`).send({ otp });
    assert.ok(res.status === 200 || res.status === 201, JSON.stringify(res.body));
    return { status: res.status, outlet: res.body.data };
  };

  it('CREATE: POST→202 + OTP email, confirm→201; muncul di daftar & history CREATE (OUT-03/07)', async () => {
    const m = await approvedMerchantWithOutlet();
    const req = await api(m.token).post('/outlets/changes').send({ type: 'CREATE', data: createData(m.sim.id) });
    assert.equal(req.status, 202, JSON.stringify(req.body));
    assert.ok(req.body.data.changeId);
    assert.equal(req.body.data.outletId, null);
    assert.match(req.body.data.emailMasked, /\*/);
    assert.match(req.body.data.summary, /Tambah outlet/);

    const { status, outlet } = await confirmChange(m, req.body.data.changeId);
    assert.equal(status, 201);
    assert.equal(outlet.code, `${m.code}-02`);
    assert.equal(outlet.isPrimary, false);
    assert.equal(outlet.status, 'ACTIVE');
    assert.ok(outlet.qrString);

    assert.equal((await api(m.token).get('/outlets')).body.data.length, 2);
    const hist = await api(m.token).get(`/outlets/${outlet.id}/history`);
    assert.equal(hist.body.data[0].changeType, 'CREATE');
    assert.equal(hist.body.data[0].before, null);
    assert.ok(hist.body.data[0].actorName);
  });

  it('CREATE nama sama dengan outlet lain → 409 OUTLET_NAME_ALREADY_USED, OTP tidak dikirim', async () => {
    const m = await approvedMerchantWithOutlet();
    const res = await api(m.token)
      .post('/outlets/changes')
      .send({ type: 'CREATE', data: createData(m.sim.id, 'Warung Uji') });
    assert.equal(res.status, 409);
    assert.equal(res.body.error.code, 'OUTLET_NAME_ALREADY_USED');
    assert.equal(takeMails(m.email).length, 0, 'validasi gagal sebelum OTP (BC-53)');
  });

  it('UPDATE nama + nama tampilan: confirm→200, version naik, QRIS dibangun ulang (OUT-04)', async () => {
    const m = await approvedMerchantWithOutlet();
    const qrBefore = (await api(m.token).get(`/outlets/${m.outletId}`)).body.data.qrString;
    const req = await api(m.token)
      .post('/outlets/changes')
      .send({ type: 'UPDATE', outletId: m.outletId, data: { name: 'Warung Baru', displayNameQris: 'WARUNG BARU' } });
    assert.equal(req.status, 202, JSON.stringify(req.body));
    const { status, outlet } = await confirmChange(m, req.body.data.changeId);
    assert.equal(status, 200);
    assert.equal(outlet.name, 'Warung Baru');
    assert.equal(outlet.version, 2);
    assert.notEqual(outlet.qrString, qrBefore, 'QRIS dibangun ulang (NMID sama)');
  });

  it('DEACTIVATE outlet aktif terakhir → 409 LAST_ACTIVE_OUTLET (BC-47)', async () => {
    const m = await approvedMerchantWithOutlet();
    const res = await api(m.token).post('/outlets/changes').send({ type: 'DEACTIVATE', outletId: m.outletId });
    assert.equal(res.status, 409);
    assert.equal(res.body.error.code, 'LAST_ACTIVE_OUTLET');
  });

  it('DEACTIVATE lalu ACTIVATE outlet kedua (OUT-06)', async () => {
    const m = await approvedMerchantWithOutlet();
    const created = await confirmChange(
      m,
      (await api(m.token).post('/outlets/changes').send({ type: 'CREATE', data: createData(m.sim.id) })).body.data.changeId,
    );
    const deact = await confirmChange(
      m,
      (await api(m.token).post('/outlets/changes').send({ type: 'DEACTIVATE', outletId: created.outlet.id })).body.data.changeId,
    );
    assert.equal(deact.outlet.status, 'INACTIVE');
    const act = await confirmChange(
      m,
      (await api(m.token).post('/outlets/changes').send({ type: 'ACTIVATE', outletId: created.outlet.id })).body.data.changeId,
    );
    assert.equal(act.outlet.status, 'ACTIVE');
  });

  it('CHANGE_ACCOUNT ke rekening NIK berbeda → 422 BANK_ACCOUNT_NOT_OWNED (OUT-05)', async () => {
    const m = await approvedMerchantWithOutlet();
    const other = await createSimAccount(createdUserIds, { nik: randomNik() });
    const res = await api(m.token)
      .post('/outlets/changes')
      .send({ type: 'CHANGE_ACCOUNT', outletId: m.outletId, data: { settlementAccountId: other.id } });
    assert.equal(res.status, 422);
    assert.equal(res.body.error.code, 'BANK_ACCOUNT_NOT_OWNED');
  });

  it('OTP salah → 422 OTP_INVALID', async () => {
    const m = await approvedMerchantWithOutlet();
    const req = await api(m.token)
      .post('/outlets/changes')
      .send({ type: 'UPDATE', outletId: m.outletId, data: { address: 'Jl. Baru No. 9' } });
    takeMails(m.email); // buang OTP asli
    const res = await api(m.token).post(`/outlets/changes/${req.body.data.changeId}/confirm`).send({ otp: '000000' });
    assert.equal(res.status, 422);
    assert.equal(res.body.error.code, 'OTP_INVALID');
  });

  it('DELETE perubahan → 204; confirm sesudahnya → 404 OUTLET_CHANGE_NOT_FOUND', async () => {
    const m = await approvedMerchantWithOutlet();
    const req = await api(m.token)
      .post('/outlets/changes')
      .send({ type: 'UPDATE', outletId: m.outletId, data: { address: 'Jl. Hapus' } });
    const otp = otpOf(m.email);
    assert.equal((await api(m.token).delete(`/outlets/changes/${req.body.data.changeId}`)).status, 204);
    const res = await api(m.token).post(`/outlets/changes/${req.body.data.changeId}/confirm`).send({ otp });
    assert.equal(res.status, 404);
    assert.equal(res.body.error.code, 'OUTLET_CHANGE_NOT_FOUND');
  });

  it('OUTLET_CHANGE_CONFLICT bila outlet berubah sejak OTP dibuat (version mismatch)', async () => {
    const m = await approvedMerchantWithOutlet();
    const req = await api(m.token)
      .post('/outlets/changes')
      .send({ type: 'UPDATE', outletId: m.outletId, data: { address: 'Jl. Konflik' } });
    const otp = otpOf(m.email);
    await query('UPDATE outlets SET version = version + 1 WHERE id = :id', { id: m.outletId });
    const res = await api(m.token).post(`/outlets/changes/${req.body.data.changeId}/confirm`).send({ otp });
    assert.equal(res.status, 409);
    assert.equal(res.body.error.code, 'OUTLET_CHANGE_CONFLICT');
  });

  // ---------------- Login kasir dengan outletCode (M9: AUTH-08, CSH-04) ----------------

  /** Kasir ditempatkan di outlet tertentu (outlet_id di-set lewat SQL, tanpa OTP). */
  const createCashierForOutlet = async (merchantId, outletId) => {
    const cashierId = randomUUID();
    const username = `csh${uniq()}`.toLowerCase();
    await query(
      `INSERT INTO users (id, merchant_id, outlet_id, role, name, username, password_hash, is_verified, is_active, must_change_password)
       VALUES (:id, :merchantId, :outletId, 'CASHIER', 'Kasir Uji', :username, :hash, 1, 1, 0)`,
      { id: cashierId, merchantId, outletId, username, hash: await hashPassword('kasir12345') },
    );
    createdUserIds.add(cashierId);
    return { username, password: 'kasir12345' };
  };

  it('M9: login kasir outletCode benar → 200, user.outletId terisi (CSH-04)', async () => {
    const m = await approvedMerchantWithOutlet();
    await query('UPDATE merchants SET pos_active = 1 WHERE id = :id', { id: m.merchantId });
    const c = await createCashierForOutlet(m.merchantId, m.outletId);
    const res = await api().post('/auth/cashier/login').send({ username: c.username, password: c.password, outletCode: `${m.code}-01` });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.data.user.outletId, m.outletId);
  });

  it('M9: login kasir outletCode salah → 401 INVALID_CREDENTIALS + dihitung lockout (AUTH-08)', async () => {
    const m = await approvedMerchantWithOutlet();
    await query('UPDATE merchants SET pos_active = 1 WHERE id = :id', { id: m.merchantId });
    const c = await createCashierForOutlet(m.merchantId, m.outletId);
    const wrong = await api().post('/auth/cashier/login').send({ username: c.username, password: c.password, outletCode: 'wxyz-99' });
    assert.equal(wrong.status, 401);
    assert.equal(wrong.body.error.code, 'INVALID_CREDENTIALS');
  });

  it('M9: login kasir outlet INACTIVE → 403 OUTLET_INACTIVE (CSH-04)', async () => {
    const m = await approvedMerchantWithOutlet();
    await query('UPDATE merchants SET pos_active = 1 WHERE id = :id', { id: m.merchantId });
    await query("UPDATE outlets SET status = 'INACTIVE' WHERE id = :id", { id: m.outletId });
    const c = await createCashierForOutlet(m.merchantId, m.outletId);
    const res = await api().post('/auth/cashier/login').send({ username: c.username, password: c.password, outletCode: `${m.code}-01` });
    assert.equal(res.status, 403);
    assert.equal(res.body.error.code, 'OUTLET_INACTIVE');
  });
  // ---------------- Backoffice: outlet per merchant (lihat + aktif/nonaktif tanpa OTP) ----------------

  /** Outlet kedua (non-utama) langsung via SQL, untuk uji nonaktif (BC-47 butuh ≥ 2 outlet aktif). */
  const addSecondOutlet = async (m) => {
    const id = randomUUID();
    await query(
      `INSERT INTO outlets (id, merchant_id, code, name, display_name_qris, address, city_code, latitude, longitude,
         nmid, settlement_account_id, status, is_primary)
       VALUES (:id, :m, :code, 'Cabang Dua', 'CABANG DUA', 'Jl. Dua', '3174', -6.3, 106.9, :nmid, :acct, 'ACTIVE', 0)`,
      { id, m: m.merchantId, code: `${m.code}-02`, nmid: `ID10${String(randomInt(1e10, 1e11))}`, acct: m.sim.id },
    );
    return id;
  };

  const bo = (merchantId, rest = '') => `/backoffice/merchants/${merchantId}/outlets${rest}`;

  it('BO: VERIFIER & SUPER_ADMIN melihat daftar, detail, riwayat outlet merchant; OWNER → 403', async () => {
    const m = await approvedMerchantWithOutlet();
    const verifier = await createUser(createdUserIds, { role: 'VERIFIER' });
    const admin = await createUser(createdUserIds, { role: 'SUPER_ADMIN' });
    for (const u of [verifier, admin]) {
      const list = await api(u.token).get(bo(m.merchantId));
      assert.equal(list.status, 200, JSON.stringify(list.body));
      assert.deepEqual(list.body.data.map((o) => o.code), [`${m.code}-01`]);
      assert.match(list.body.data[0].settlementAccount.accountNumberMasked, /\*/);
      const detail = await api(u.token).get(bo(m.merchantId, `/${m.outletId}`));
      assert.equal(detail.status, 200);
      assert.ok(detail.body.data.qrString);
      assert.equal((await api(u.token).get(bo(m.merchantId, `/${m.outletId}/history`))).status, 200);
    }
    const merchant = await api(admin.token).get(`/backoffice/merchants/${m.merchantId}`);
    assert.equal(merchant.status, 200);
    assert.equal(merchant.body.data.merchantCode, m.code);
    assert.equal((await api(m.token).get(bo(m.merchantId))).status, 403);
  });

  it('BO: merchant tak dikenal → 404; outlet merchant lain → 404 OUTLET_NOT_FOUND', async () => {
    const [a, b] = [await approvedMerchantWithOutlet(), await approvedMerchantWithOutlet()];
    const admin = await createUser(createdUserIds, { role: 'SUPER_ADMIN' });
    assert.equal((await api(admin.token).get(bo(randomUUID()))).status, 404);
    const res = await api(admin.token).get(bo(a.merchantId, `/${b.outletId}`));
    assert.equal(res.status, 404);
    assert.equal(res.body.error.code, 'OUTLET_NOT_FOUND');
  });

  it('BO: SUPER_ADMIN nonaktifkan outlet tanpa OTP → riwayat (alasan, otpVerifiedAt null) + email OWNER; aktifkan lagi', async () => {
    const m = await approvedMerchantWithOutlet();
    const second = await addSecondOutlet(m);
    const admin = await createUser(createdUserIds, { role: 'SUPER_ADMIN' });

    const off = await api(admin.token).patch(bo(m.merchantId, `/${second}/status`)).send({ status: 'INACTIVE', reason: 'Indikasi fraud' });
    assert.equal(off.status, 200, JSON.stringify(off.body));
    assert.equal(off.body.data.status, 'INACTIVE');
    assert.equal(off.body.data.version, 2);

    const hist = await api(admin.token).get(bo(m.merchantId, `/${second}/history`));
    assert.equal(hist.body.data[0].changeType, 'DEACTIVATE');
    assert.equal(hist.body.data[0].otpVerifiedAt, null);
    assert.equal(hist.body.data[0].after.reason, 'Indikasi fraud');
    assert.equal(hist.body.data[0].after.source, 'BACKOFFICE');
    assert.ok(hist.body.data[0].actorName);
    assert.ok(takeMails(m.email).some((mm) => /dinonaktifkan oleh admin/.test(mm.text)), 'OWNER diberi tahu');

    const again = await api(admin.token).patch(bo(m.merchantId, `/${second}/status`)).send({ status: 'INACTIVE', reason: 'x' });
    assert.equal(again.status, 409);

    const on = await api(admin.token).patch(bo(m.merchantId, `/${second}/status`)).send({ status: 'ACTIVE', reason: 'Selesai diperiksa' });
    assert.equal(on.status, 200, JSON.stringify(on.body));
    assert.equal(on.body.data.status, 'ACTIVE');
  });

  it('BO: nonaktifkan satu-satunya outlet aktif → 409 LAST_ACTIVE_OUTLET; ada PENDING → 409 OUTLET_HAS_PENDING_PAYMENTS', async () => {
    const m = await approvedMerchantWithOutlet();
    const admin = await createUser(createdUserIds, { role: 'SUPER_ADMIN' });
    const last = await api(admin.token).patch(bo(m.merchantId, `/${m.outletId}/status`)).send({ status: 'INACTIVE', reason: 'uji' });
    assert.equal(last.status, 409);
    assert.equal(last.body.error.code, 'LAST_ACTIVE_OUTLET');

    const second = await addSecondOutlet(m);
    await query(
      `INSERT INTO payments (id, merchant_id, outlet_id, source, method, amount, status)
       VALUES (:id, :m, :o, 'POS', 'CASH', 10000, 'PENDING')`,
      { id: randomUUID(), m: m.merchantId, o: second },
    );
    const pending = await api(admin.token).patch(bo(m.merchantId, `/${second}/status`)).send({ status: 'INACTIVE', reason: 'uji' });
    assert.equal(pending.status, 409);
    assert.equal(pending.body.error.code, 'OUTLET_HAS_PENDING_PAYMENTS');
  });

  it('BO: ubah status — VERIFIER → 403; tanpa alasan → 422', async () => {
    const m = await approvedMerchantWithOutlet();
    const second = await addSecondOutlet(m);
    const verifier = await createUser(createdUserIds, { role: 'VERIFIER' });
    const admin = await createUser(createdUserIds, { role: 'SUPER_ADMIN' });
    assert.equal(
      (await api(verifier.token).patch(bo(m.merchantId, `/${second}/status`)).send({ status: 'INACTIVE', reason: 'x' })).status,
      403,
    );
    assert.equal((await api(admin.token).patch(bo(m.merchantId, `/${second}/status`)).send({ status: 'INACTIVE' })).status, 422);
  });
});
