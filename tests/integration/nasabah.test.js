// Uji integrasi M9 nasabah multi-rekening (SIM-01..04/06).
import { randomInt } from 'node:crypto';

const h = await import('../helpers/integration.js');
const { api, cleanupUsers, closeInfra, createUser, initInfra, uniq } = h;

const { default: assert } = await import('node:assert/strict');
const { after, describe, it } = await import('node:test');

const infraReady = await initInfra('nasabah.integration');
const createdUserIds = new Set();
const randomAccountNumber = () => `${randomInt(1, 10)}${Array.from({ length: 9 }, () => randomInt(10)).join('')}`;
const randomNik = () => `32${String(randomInt(1e9, 1e10))}${String(randomInt(1e4, 1e5))}`.slice(0, 16);

describe('M9 nasabah multi-rekening (integrasi)', { skip: !infraReady && 'Oracle/Redis tidak tersedia' }, () => {
  after(async () => {
    await cleanupUsers(createdUserIds).catch((err) => console.error('cleanup nasabah gagal:', err.message));
    await closeInfra();
  });

  it('nasabah memiliki banyak rekening; perubahan identitas tersinkron dan status rekening tidak mematikan login', async () => {
    const admin = await createUser(createdUserIds, { role: 'SUPER_ADMIN' });
    const nik = randomNik();
    const created = await api(admin.token)
      .post('/backoffice/nasabah')
      .send({
        name: 'Nasabah M9',
        username: `n${uniq()}`.toLowerCase(),
        password: 'rahasia123',
        nik,
        address: 'Jl. Nasabah Lama',
        phone: '081234567890',
        initialBalance: 0,
      });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const userId = created.body.data.userId;
    createdUserIds.add(userId);
    assert.equal(created.body.data.accounts.length, 1);
    assert.equal(created.body.data.accounts[0].balance, 0);

    const added = await api(admin.token)
      .post(`/backoffice/nasabah/${userId}/accounts`)
      .send({ accountNumber: randomAccountNumber(), initialBalance: 25000 });
    assert.equal(added.status, 201, JSON.stringify(added.body));
    assert.equal(added.body.data.holderName, 'Nasabah M9');
    assert.equal(added.body.data.balance, 25000);

    const accountIds = created.body.data.accounts.concat(added.body.data).map((account) => account.id);
    const updated = await api(admin.token)
      .patch(`/backoffice/nasabah/${userId}`)
      .send({ name: 'Nasabah Baru', phone: '081298765432', address: 'Jl. Nasabah Baru', nik: randomNik() });
    assert.equal(updated.status, 200, JSON.stringify(updated.body));
    assert.equal(updated.body.data.name, 'Nasabah Baru');
    assert.equal(updated.body.data.phone, '081298765432');
    assert.ok(updated.body.data.accounts.every((account) => account.usedBy.length === 0));

    for (const accountId of accountIds) {
      const [{ HOLDER_NAME, PHONE, ADDRESS }] = (
        await h.query('SELECT holder_name, phone, address FROM sim_accounts WHERE id = :id', { id: accountId })
      ).rows;
      assert.equal(HOLDER_NAME, 'Nasabah Baru');
      assert.equal(PHONE, '081298765432');
      assert.equal(ADDRESS, 'Jl. Nasabah Baru');
    }

    for (const accountId of accountIds) {
      const res = await api(admin.token)
        .patch(`/backoffice/sim-accounts/${accountId}`)
        .send({ status: 'INACTIVE' });
      assert.equal(res.status, 200, JSON.stringify(res.body));
    }

    const login = await api()
      .post('/auth/nasabah/login')
      .send({ username: created.body.data.username, password: 'rahasia123' });
    assert.equal(login.status, 200, JSON.stringify(login.body));
    const accessToken = login.body.data.tokens.accessToken;
    const accounts = await api(accessToken).get('/wondr/accounts');
    assert.equal(accounts.status, 200);
    assert.equal(accounts.body.data.length, 2);
    assert.ok(accounts.body.data.every((account) => account.status === 'INACTIVE'));

    const otherAccount = await api(accessToken).get(`/wondr/accounts/${'00000000-0000-4000-8000-000000000000'}`);
    assert.equal(otherAccount.status, 404);
  });

  it('NIK duplikat antar-nasabah ditolak dan login nasabah dapat dinonaktifkan terpisah dari rekening', async () => {
    const admin = await createUser(createdUserIds, { role: 'SUPER_ADMIN' });
    const nik = randomNik();
    const first = await api(admin.token)
      .post('/backoffice/nasabah')
      .send({ name: 'Nasabah Satu', username: `n${uniq()}`.toLowerCase(), password: 'rahasia123', nik, address: 'Alamat 1' });
    assert.equal(first.status, 201, JSON.stringify(first.body));
    createdUserIds.add(first.body.data.userId);

    const duplicate = await api(admin.token)
      .post('/backoffice/nasabah')
      .send({ name: 'Nasabah Duplikat', username: `n${uniq()}`.toLowerCase(), password: 'rahasia123', nik, address: 'Alamat 2' });
    assert.equal(duplicate.status, 409);
    assert.equal(duplicate.body.error.code, 'NIK_ALREADY_USED');

    const disabled = await api(admin.token)
      .patch(`/backoffice/nasabah/${first.body.data.userId}`)
      .send({ isActive: false });
    assert.equal(disabled.status, 200);
    const login = await api()
      .post('/auth/nasabah/login')
      .send({ username: first.body.data.username, password: 'rahasia123' });
    assert.equal(login.status, 403);
    assert.equal(login.body.error.code, 'ACCOUNT_INACTIVE');
  });
});
