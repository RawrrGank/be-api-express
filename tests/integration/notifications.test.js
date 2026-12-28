// Uji integrasi M6 — Notifications (Oracle + Redis nyata).
// Cakupan: list/unreadOnly/pagination, mark-read + isolasi, read-all, 401, retry fire-and-forget (NOTIF-05),
// dan hook payment.succeeded → PAYMENT_RECEIVED (NOTIF-03).
import { randomInt, randomUUID } from 'node:crypto';

const h = await import('../helpers/integration.js');
const { api, cleanupUsers, closeInfra, createUser, initInfra, query } = h;

const { default: assert } = await import('node:assert/strict');
const { after, describe, it } = await import('node:test');
const notifService = await import('../../src/modules/notifications/notifications.service.js');
const { paymentEvents } = await import('../../src/lib/payment-events.js');

const infraReady = await initInfra('notifications.integration');
const createdUserIds = new Set();

/** Seed notifikasi dengan created_at eksplisit agar urutan DESC deterministik. */
const seedNotif = (userId, { type = 'PAYMENT_RECEIVED', title = 'T', body = null, read = false, createdAtUtc }) =>
  query(
    `INSERT INTO notifications (id, user_id, notif_type, title, body, is_read, created_at)
     VALUES (:id, :userId, :type, :title, :body, :read,
       ${createdAtUtc ? `TO_TIMESTAMP(:createdAt, 'YYYY-MM-DD"T"HH24:MI:SS.FF3"Z"')` : 'SYS_EXTRACT_UTC(SYSTIMESTAMP)'})`,
    { id: randomUUID(), userId, type, title, body, read: read ? 1 : 0, ...(createdAtUtc && { createdAt: new Date(createdAtUtc).toISOString() }) },
  ).then(() => undefined);

const countNotif = async (userId, type) => {
  const { rows } = await query(
    `SELECT COUNT(*) AS n FROM notifications WHERE user_id = :userId${type ? ' AND notif_type = :type' : ''}`,
    type ? { userId, type } : { userId },
  );
  return Number(rows[0].N);
};

describe('M6 Notifications (integrasi)', { skip: !infraReady && 'Oracle/Redis tidak tersedia' }, () => {
  after(async () => {
    await cleanupUsers(createdUserIds).catch((err) => console.error('cleanup notifications gagal:', err.message));
    await closeInfra();
  });

  it('GET /notifications: urutan terbaru dulu, bentuk sesuai kontrak (tanpa userId)', async () => {
    const owner = await createUser(createdUserIds);
    await seedNotif(owner.id, { title: 'lama', createdAtUtc: '2026-06-15T10:00:00.000Z' });
    await seedNotif(owner.id, { title: 'tengah', body: 'isi', createdAtUtc: '2026-06-15T11:00:00.000Z' });
    await seedNotif(owner.id, { title: 'baru', read: true, createdAtUtc: '2026-06-15T12:00:00.000Z' });

    const res = await api(owner.token).get('/notifications');
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.data.length, 3);
    assert.equal(res.body.data[0].title, 'baru', 'DESC created_at');
    assert.equal(res.body.meta.total, 3);

    const item = res.body.data[0];
    assert.deepEqual(Object.keys(item).sort(), ['body', 'createdAt', 'id', 'link', 'read', 'title', 'type'].sort());
    assert.ok(!('userId' in item), 'userId tidak boleh bocor ke klien (NotificationItem)');
    assert.equal(item.read, true);
  });

  it('GET /notifications?unreadOnly=true: hanya yang belum dibaca', async () => {
    const owner = await createUser(createdUserIds);
    await seedNotif(owner.id, { read: false });
    await seedNotif(owner.id, { read: false });
    await seedNotif(owner.id, { read: true });
    const res = await api(owner.token).get('/notifications?unreadOnly=true');
    assert.equal(res.status, 200);
    assert.equal(res.body.meta.total, 2);
    assert.ok(res.body.data.every((n) => n.read === false));
  });

  it('GET /notifications: pagination (size=1)', async () => {
    const owner = await createUser(createdUserIds);
    await seedNotif(owner.id, { createdAtUtc: '2026-06-15T10:00:00.000Z' });
    await seedNotif(owner.id, { createdAtUtc: '2026-06-15T11:00:00.000Z' });
    const res = await api(owner.token).get('/notifications?page=1&size=1');
    assert.equal(res.status, 200);
    assert.equal(res.body.data.length, 1);
    assert.equal(res.body.meta.total, 2);
    assert.equal(res.body.meta.totalPages, 2);
  });

  it('PATCH /notifications/:id/read: menandai dibaca & mengembalikan item', async () => {
    const owner = await createUser(createdUserIds);
    await seedNotif(owner.id, { read: false });
    const { id } = (await api(owner.token).get('/notifications')).body.data[0];
    const res = await api(owner.token).patch(`/notifications/${id}/read`);
    assert.equal(res.status, 200);
    assert.equal(res.body.data.read, true);
    assert.equal(res.body.data.id, id);
  });

  it('PATCH /notifications/:id/read: id tak dikenal → 404', async () => {
    const owner = await createUser(createdUserIds);
    const res = await api(owner.token).patch(`/notifications/${randomUUID()}/read`);
    assert.equal(res.status, 404);
  });

  it('PATCH /notifications/:id/read: notifikasi milik user lain → 404 (isolasi)', async () => {
    const a = await createUser(createdUserIds);
    const b = await createUser(createdUserIds);
    await seedNotif(b.id, { read: false });
    const bId = (await api(b.token).get('/notifications')).body.data[0].id;
    const res = await api(a.token).patch(`/notifications/${bId}/read`);
    assert.equal(res.status, 404);
  });

  it('POST /notifications/read-all: menandai semua & mengembalikan jumlah', async () => {
    const owner = await createUser(createdUserIds);
    await seedNotif(owner.id, { read: false });
    await seedNotif(owner.id, { read: false });
    await seedNotif(owner.id, { read: true });
    const res = await api(owner.token).post('/notifications/read-all');
    assert.equal(res.status, 200);
    assert.equal(res.body.data.updated, 2, 'hanya 2 yang sebelumnya unread');
    const after = await api(owner.token).get('/notifications?unreadOnly=true');
    assert.equal(after.body.meta.total, 0);
  });

  it('GET /notifications: tanpa token → 401', async () => {
    const res = await api().get('/notifications');
    assert.equal(res.status, 401);
  });

  it('sendNotification: fire-and-forget tak melempar walau userId invalid (NOTIF-05)', async () => {
    // userId tak ada di users → FK gagal → retry 3x lalu ditelan; pemanggil tak boleh ikut gagal.
    await assert.doesNotReject(() => notifService.sendNotification(randomUUID(), 'LOW_STOCK', 'x', 'y'));
  });

  it('hook payment.succeeded → PAYMENT_RECEIVED ke owner (NOTIF-03)', async () => {
    const owner = await createUser(createdUserIds);
    const merchantId = randomUUID();
    await query(
      `INSERT INTO merchants (id, owner_user_id, status, business_name, display_name_qris, mid, nmid, mcc,
         business_type_code, city_code, scale, activated_at)
       VALUES (:id, :owner, 'ACTIVE', 'Warung Budi', 'WARUNG BUDI', :mid, :nmid, '5812', 'FNB', 'JKT', 'MIKRO',
         SYS_EXTRACT_UTC(SYSTIMESTAMP))`,
      { id: merchantId, owner: owner.id, mid: `1${String(randomInt(1e13, 1e14))}`, nmid: `ID10${String(randomInt(1e10, 1e11))}` },
    );

    const paymentId = randomUUID();
    paymentEvents.emit('payment.succeeded', { paymentId, merchantId, orderId: null, source: 'STATIC_QRIS', amount: 25000 });

    // Listener async → polling singkat sampai baris muncul.
    let found = 0;
    for (let i = 0; i < 20 && found === 0; i++) {
      found = await countNotif(owner.id, 'PAYMENT_RECEIVED');
      if (found === 0) await new Promise((r) => setTimeout(r, 100));
    }
    assert.equal(found, 1, 'owner menerima notifikasi PAYMENT_RECEIVED');

    // Link harus menunjuk ke pembayaran yang sama persis dengan paymentId dari event.
    const res = await api(owner.token).get('/notifications');
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const notif = res.body.data.find((n) => n.type === 'PAYMENT_RECEIVED');
    assert.ok(notif, 'notifikasi PAYMENT_RECEIVED ada di GET /notifications');
    assert.equal(notif.link, `/payments/${paymentId}`);
    assert.match(notif.body, /Rp 25\.000 telah diterima$/, 'outlet tidak diketahui → tetap terkirim tanpa nama outlet');
  });
});
