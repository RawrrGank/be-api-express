// Uji integrasi M6 — Analytics (Oracle + Redis nyata).
// Fokus: agregasi hanya SUCCESS (BC-40) + batas hari/jam WIB (FROM_TZ ... AT TIME ZONE 'Asia/Jakarta').
import { randomInt, randomUUID } from 'node:crypto';

const h = await import('../helpers/integration.js');
const { api, cleanupUsers, closeInfra, createUser, initInfra, query } = h;

const { default: assert } = await import('node:assert/strict');
const { after, describe, it } = await import('node:test');
const analyticsRepo = await import('../../src/modules/analytics/analytics.repository.js');

const infraReady = await initInfra('analytics.integration');
const createdUserIds = new Set();
const outletByMerchant = new Map();

/** Owner + merchant ACTIVE; token membawa merchantId (via re-login setelah users.merchant_id di-set). */
const merchantOwner = async ({ status = 'ACTIVE' } = {}) => {
  const owner = await createUser(createdUserIds);
  const merchantId = randomUUID();
  const outletId = randomUUID();
  const outletCode = `A${randomUUID().replaceAll('-', '').slice(0, 9)}`;
  await query(
    `INSERT INTO merchants (id, owner_user_id, status, business_name, display_name_qris, mid, nmid, mcc,
       business_type_code, city_code, scale, activated_at)
     VALUES (:id, :owner, :status, 'Warung Budi', 'WARUNG BUDI', :mid, :nmid, '5812', 'FNB', 'JKT', 'MIKRO',
       SYS_EXTRACT_UTC(SYSTIMESTAMP))`,
    { id: merchantId, owner: owner.id, status, mid: `1${String(randomInt(1e13, 1e14))}`, nmid: `ID10${String(randomInt(1e10, 1e11))}` },
  );
  await query(
    `INSERT INTO outlets (id, merchant_id, code, name, status, is_primary)
     VALUES (:id, :merchantId, :code, :name, 'ACTIVE', 1)`,
    { id: outletId, merchantId, code: outletCode, name: `Analytics ${outletCode}` },
  );
  outletByMerchant.set(merchantId, outletId);
  await query('UPDATE users SET merchant_id = :m WHERE id = :id', { m: merchantId, id: owner.id });
  const login = await api().post('/auth/login').send({ identifier: owner.email, password: 'rahasia123' });
  return { ...owner, token: login.body.data.tokens.accessToken, merchantId, outletId, outletCode };
};

/** Seed baris payments dengan created_at (UTC) eksplisit — kunci uji batas WIB. */
const seedPayment = (
  merchantId,
  { amount, source = 'POS', method = 'QRIS', status = 'SUCCESS', createdAtUtc, outletId = outletByMerchant.get(merchantId) },
) =>
  query(
    `INSERT INTO payments (id, merchant_id, outlet_id, source, method, amount, status, created_at)
     VALUES (:id, :m, :outletId, :source, :method, :amount, :status,
       ${createdAtUtc ? `TO_TIMESTAMP(:createdAt, 'YYYY-MM-DD"T"HH24:MI:SS.FF3"Z"')` : 'SYS_EXTRACT_UTC(SYSTIMESTAMP)'})`,
    {
      id: randomUUID(),
      m: merchantId,
      outletId,
      source,
      method,
      amount,
      status,
      ...(createdAtUtc && { createdAt: new Date(createdAtUtc).toISOString() }),
    },
  );

describe('M6 Analytics (integrasi)', { skip: !infraReady && 'Oracle/Redis tidak tersedia' }, () => {
  after(async () => {
    await cleanupUsers(createdUserIds).catch((err) => console.error('cleanup analytics gagal:', err.message));
    await closeInfra();
  });

  // ---- Batas hari WIB di level repository (deterministik, lepas dari tanggal run) ----
  it('getRevenueSummary: memisahkan transaksi di seberang tengah malam WIB + abaikan non-SUCCESS (BC-40)', async () => {
    const { merchantId } = await merchantOwner();
    // 16:30Z = 23:30 WIB (15 Jun) ; 17:30Z = 00:30 WIB (16 Jun)
    await seedPayment(merchantId, { amount: 1000, createdAtUtc: '2026-06-15T16:30:00.000Z' });
    await seedPayment(merchantId, { amount: 2000, createdAtUtc: '2026-06-15T17:30:00.000Z' });
    await seedPayment(merchantId, { amount: 5000, status: 'PENDING', createdAtUtc: '2026-06-15T18:00:00.000Z' }); // BC-40: diabaikan

    const today0 = new Date('2026-06-15T17:00:00.000Z'); // 16 Jun 00:00 WIB
    const { agg, daily } = await analyticsRepo.getRevenueSummary(merchantId, {
      today0,
      since7: new Date('2026-06-09T17:00:00.000Z'),
      since30: new Date('2026-05-17T17:00:00.000Z'),
    });

    assert.equal(agg.todayTotal, 2000, 'hanya transaksi >= 00:00 WIB 16 Jun masuk "hari ini"');
    assert.equal(agg.todayCount, 1);
    assert.equal(agg.last30DaysTotal, 3000, 'PENDING tidak dihitung (BC-40)');
    assert.equal(agg.last30DaysCount, 2);
    assert.equal(agg.avgAmount, 1500);

    const byDate = Object.fromEntries(daily.map((d) => [d.date, d.total]));
    assert.equal(byDate['2026-06-15'], 1000, 'wibDay mengelompokkan 23:30 WIB ke 15 Jun');
    assert.equal(byDate['2026-06-16'], 2000, 'wibDay mengelompokkan 00:30 WIB ke 16 Jun');
  });

  it('getBusyHoursData: jam dihitung dalam WIB, bukan UTC', async () => {
    const { merchantId } = await merchantOwner();
    await seedPayment(merchantId, { amount: 100, createdAtUtc: '2026-06-15T16:30:00.000Z' }); // 23 WIB
    await seedPayment(merchantId, { amount: 100, createdAtUtc: '2026-06-15T17:30:00.000Z' }); // 0 WIB
    const rows = await analyticsRepo.getBusyHoursData(merchantId, new Date('2026-06-09T17:00:00.000Z'), new Date('2026-06-16T17:00:00.000Z'));
    const byHour = Object.fromEntries(rows.map((r) => [r.hour, r.count]));
    assert.equal(byHour[23], 1);
    assert.equal(byHour[0], 1);
  });

  // ---- Endpoint (data di-seed pada "sekarang" agar masuk jendela 7/30 hari) ----
  it('GET /analytics/revenue: 200 + mencerminkan SUCCESS, PENDING diabaikan (BC-40)', async () => {
    const owner = await merchantOwner();
    await seedPayment(owner.merchantId, { amount: 7000, source: 'STATIC_QRIS', method: 'QRIS' });
    await seedPayment(owner.merchantId, { amount: 9999, source: 'STATIC_QRIS', method: 'QRIS', status: 'PENDING' });
    const res = await api(owner.token).get('/analytics/revenue');
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.data.last30DaysTotal, 7000);
    assert.equal(res.body.data.last7DaysTotal, 7000);
    assert.ok(Array.isArray(res.body.data.daily));
    assert.equal(res.body.data.daily.length, 7);
  });

  it('GET /analytics/busy-hours: 200 + selalu 24 bucket 0..23', async () => {
    const owner = await merchantOwner();
    const res = await api(owner.token).get('/analytics/busy-hours');
    assert.equal(res.status, 200);
    assert.equal(res.body.data.hours.length, 24);
    assert.deepEqual(res.body.data.hours[0], { hour: 0, count: res.body.data.hours[0].count });
    assert.equal(res.body.data.hours[23].hour, 23);
  });

  it('GET /analytics/by-source: memecah total per sumber', async () => {
    const owner = await merchantOwner();
    // Stempel beberapa jam lalu agar tak balapan dengan batas atas window (< now) saat jam DB sedikit beda dari Node.
    const recent = new Date(Date.now() - 6 * 60 * 60 * 1000).toISOString();
    await seedPayment(owner.merchantId, { amount: 1000, source: 'STATIC_QRIS', method: 'QRIS', createdAtUtc: recent });
    await seedPayment(owner.merchantId, { amount: 2000, source: 'TERIMA_PEMBAYARAN', method: 'QRIS', createdAtUtc: recent });
    await seedPayment(owner.merchantId, { amount: 3000, source: 'POS', method: 'QRIS', createdAtUtc: recent });
    const res = await api(owner.token).get('/analytics/by-source');
    assert.equal(res.status, 200);
    assert.equal(res.body.data.staticQris.total, 1000);
    assert.equal(res.body.data.receivePayment.total, 2000);
    assert.equal(res.body.data.pos.total, 3000);
  });

  it('Tunai tidak dihitung sebagai uang masuk di revenue, by-source, busy-hours, by-outlet, dan rekap (POS-03)', async () => {
    const owner = await merchantOwner();
    const recent = new Date(Date.now() - 6 * 60 * 60 * 1000).toISOString();
    await seedPayment(owner.merchantId, { amount: 5000, source: 'POS', method: 'QRIS', createdAtUtc: recent });
    await seedPayment(owner.merchantId, { amount: 16000, source: 'POS', method: 'CASH', createdAtUtc: recent });

    const revenue = await api(owner.token).get('/analytics/revenue');
    assert.equal(revenue.status, 200, JSON.stringify(revenue.body));
    assert.equal(revenue.body.data.last30DaysTotal, 5000);
    assert.equal(revenue.body.data.transactionCount, 1);
    assert.equal(revenue.body.data.daily.reduce((s, d) => s + d.total, 0), 5000);

    const bySource = await api(owner.token).get('/analytics/by-source');
    assert.deepEqual(bySource.body.data.pos, { total: 5000, count: 1 });

    const busy = await api(owner.token).get('/analytics/busy-hours');
    assert.equal(busy.body.data.hours.reduce((s, x) => s + x.count, 0), 1);

    const byOutlet = await api(owner.token).get('/analytics/by-outlet');
    assert.deepEqual(byOutlet.body.data.map((r) => [r.total, r.count]), [[5000, 1]]);

    const month = new Date(Date.parse(recent) + 7 * 60 * 60 * 1000).toISOString().slice(0, 7); // bulan WIB
    const csv = await api(owner.token).get(`/analytics/revenue/export?month=${month}&format=csv`);
    assert.equal(csv.status, 200);
    const [, ...rows] = csv.text.trim().split('\r\n');
    assert.equal(rows.length, 1, 'tunai tidak menjadi baris uang masuk');
    assert.match(rows[0], /;POS Kasir;1;5000;0;5000$/); // Transaksi, Uang Masuk, MDR, Dana Bersih
  });

  it('GET /analytics/revenue & busy-hours: filter dateFrom/dateTo + isi 0 untuk hari kosong', async () => {
    const owner = await merchantOwner();
    const today = new Date(Date.now() + 7 * 60 * 60 * 1000).toISOString().slice(0, 10); // tanggal WIB
    const tenDaysAgo = new Date(Date.now() + 7 * 60 * 60 * 1000 - 10 * 86_400_000).toISOString().slice(0, 10);
    // 10 hari lalu, 05:00 UTC = 12:00 WIB
    await seedPayment(owner.merchantId, { amount: 8000, createdAtUtc: `${tenDaysAgo}T05:00:00.000Z` });

    const single = await api(owner.token).get(`/analytics/revenue?dateFrom=${tenDaysAgo}&dateTo=${tenDaysAgo}`);
    assert.equal(single.status, 200, JSON.stringify(single.body));
    assert.equal(single.body.data.dateFrom, tenDaysAgo);
    assert.deepEqual(single.body.data.daily, [{ date: tenDaysAgo, total: 8000, count: 1 }]);

    const span = await api(owner.token).get(`/analytics/revenue?dateFrom=${tenDaysAgo}&dateTo=${today}`);
    assert.equal(span.body.data.daily.length, 11);
    assert.equal(span.body.data.daily[0].date, tenDaysAgo);
    assert.equal(span.body.data.daily.at(-1).date, today);
    assert.equal(span.body.data.daily.reduce((s, d) => s + d.total, 0), 8000);

    const defaultDaily = await api(owner.token).get('/analytics/revenue');
    assert.equal(defaultDaily.body.data.daily.length, 7);
    assert.equal(defaultDaily.body.data.dateTo, today);
    assert.equal(defaultDaily.body.data.daily.reduce((s, d) => s + d.total, 0), 0, 'di luar 7 hari bawaan');

    const busy = await api(owner.token).get(`/analytics/busy-hours?dateFrom=${tenDaysAgo}&dateTo=${tenDaysAgo}`);
    assert.equal(busy.status, 200, JSON.stringify(busy.body));
    assert.equal(busy.body.data.hours[12].count, 1);
    const busyDefault = await api(owner.token).get('/analytics/busy-hours');
    assert.equal(busyDefault.body.data.hours.reduce((s, x) => s + x.count, 0), 0);

    const bySource = await api(owner.token).get(`/analytics/by-source?dateFrom=${tenDaysAgo}&dateTo=${tenDaysAgo}`);
    assert.equal(bySource.body.data.pos.total, single.body.data.daily[0].total, 'daily konsisten dengan by-source');
  });

  it('Filter tanggal analytics: dateTo < dateFrom, > 6 bulan, atau masa depan → 422', async () => {
    const owner = await merchantOwner();
    const tomorrow = new Date(Date.now() + 7 * 60 * 60 * 1000 + 86_400_000).toISOString().slice(0, 10);
    for (const path of ['/analytics/revenue', '/analytics/busy-hours', '/analytics/by-source', '/analytics/by-outlet']) {
      assert.equal((await api(owner.token).get(`${path}?dateFrom=2026-06-10&dateTo=2026-06-01`)).status, 422, path);
      assert.equal((await api(owner.token).get(`${path}?dateFrom=2000-01-01`)).status, 422, path);
      assert.equal((await api(owner.token).get(`${path}?dateTo=${tomorrow}`)).status, 422, path);
    }
  });

  it('GET /analytics/by-source: format tanggal salah → 422', async () => {
    const owner = await merchantOwner();
    const res = await api(owner.token).get('/analytics/by-source?dateFrom=15-06-2026');
    assert.equal(res.status, 422);
  });

  it('GET /analytics/revenue/export: CSV & PDF', async () => {
    const owner = await merchantOwner();
    await seedPayment(owner.merchantId, { amount: 4200, source: 'POS', method: 'QRIS' });
    const now = new Date();
    const month = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;

    const csv = await api(owner.token).get(`/analytics/revenue/export?month=${month}&format=csv`);
    assert.equal(csv.status, 200);
    assert.match(csv.headers['content-type'], /text\/csv/);
    assert.match(csv.headers['content-disposition'], /rekap-uang-masuk_\d{4}-\d{2}_semua-outlet\.csv/);
    assert.match(csv.text, /^\uFEFF?Tanggal;Kode Outlet;Nama Outlet;Sumber;/);
    assert.match(csv.text, new RegExp(`;${owner.outletCode};[^;]+;POS Kasir;1;4200;0;4200\\r\\n`)); // angka murni, ramah Excel

    for (const [dataset, header] of [['order-kasir', 'Tanggal;'], ['produk', 'Kode Outlet;'], ['paket', 'Kode Outlet;']]) {
      const res = await api(owner.token).get(`/analytics/revenue/export?month=${month}&format=csv&dataset=${dataset}`);
      assert.equal(res.status, 200, dataset);
      assert.match(res.headers['content-disposition'], new RegExp(`rekap-${dataset}_`));
      assert.ok(res.text.replace('\uFEFF', '').startsWith(header), dataset);
    }
    assert.equal((await api(owner.token).get(`/analytics/revenue/export?month=${month}&format=csv&dataset=lain`)).status, 422);
    assert.equal((await api(owner.token).get('/analytics/revenue/export?month=2026-13')).status, 422);

    const pdf = await api(owner.token).get(`/analytics/revenue/export?month=${month}`);
    assert.equal(pdf.status, 200);
    assert.match(pdf.headers['content-type'], /application\/pdf/);
  });

  it('M9: agregasi analytics per outlet, filter outlet, dan penolakan outlet asing', async () => {
    const owner = await merchantOwner();
    const branchId = randomUUID();
    const branchCode = `B${randomUUID().replaceAll('-', '').slice(0, 9)}`;
    await query(
      `INSERT INTO outlets (id, merchant_id, code, name, status, is_primary)
       VALUES (:id, :merchantId, :code, :name, 'ACTIVE', 0)`,
      { id: branchId, merchantId: owner.merchantId, code: branchCode, name: `Cabang ${branchCode}` },
    );
    const recent = new Date(Date.now() - 60_000).toISOString();
    await seedPayment(owner.merchantId, { amount: 1200, outletId: owner.outletId, createdAtUtc: recent });
    await seedPayment(owner.merchantId, { amount: 2400, outletId: branchId, createdAtUtc: recent });

    const allOutlets = await api(owner.token).get('/analytics/by-outlet');
    assert.equal(allOutlets.status, 200, JSON.stringify(allOutlets.body));
    assert.deepEqual(
      allOutlets.body.data.map((item) => [item.outlet.id, item.total]).sort(([a], [b]) => a.localeCompare(b)),
      [[owner.outletId, 1200], [branchId, 2400]].sort(([a], [b]) => a.localeCompare(b)),
    );

    const filtered = await api(owner.token).get(`/analytics/revenue?outletId=${branchId}`);
    assert.equal(filtered.status, 200, JSON.stringify(filtered.body));
    assert.equal(filtered.body.data.last30DaysTotal, 2400);
    assert.equal((await api(owner.token).get(`/analytics/revenue?outletId=${randomUUID()}`)).status, 404);
  });

  it('GET /analytics/revenue: tanpa token → 401', async () => {
    const res = await api().get('/analytics/revenue');
    assert.equal(res.status, 401);
  });

  it('GET /analytics/revenue: merchant SUSPENDED → 403', async () => {
    const owner = await merchantOwner({ status: 'SUSPENDED' });
    const res = await api(owner.token).get('/analytics/revenue');
    assert.equal(res.status, 403);
  });
});
