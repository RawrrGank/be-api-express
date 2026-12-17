// Uji integrasi M2 — Onboarding & Verifikasi (Oracle + Redis nyata; storage lokal sementara).
import { api, app, cleanupUsers, closeInfra, createSimAccount, createUser, env, initInfra, PDF, PNG, query, randomNik, runId, uniq } from '../helpers/integration.js';

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import jwt from 'jsonwebtoken';
import request from 'supertest';

const { crc16ccitt } = await import('../../src/utils/qris.js');
const onboardingService = await import('../../src/modules/onboarding/onboarding.service.js');

const infraReady = await initInfra('onboarding.integration');
const createdUserIds = new Set();

const BASE_DOCS = ['KTP', 'SELFIE_KTP', 'STORE_FRONT', 'PRODUCT_PHOTO'];

const fullApplication = (overrides = {}) => ({
  owner: { name: 'Budi Santoso', nik: randomNik(), address: 'Jl. Merdeka 1, Jakarta' },
  business: {
    businessName: `Warung Budi ${uniq()}`,
    displayNameQris: 'WARUNG BUDI',
    businessType: 'FNB',
    city: 'JKT',
    address: 'Jl. Sudirman 2, Jakarta',
    location: { lat: -6.2, lng: 106.816 },
    monthlyTurnover: '5JT_TO_50JT',
    npwp: null,
    nib: null,
  },
  bankAccount: { accountNumber: '1234567890', accountHolderName: 'BUDI SANTOSO' },
  ...overrides,
});

const upload = (token, type, body = PNG, filename = `${type}.png`) =>
  api(token).post('/onboarding/application/documents').field('type', type).attach('file', body, filename);

/** Masking rekening 10 digit (BC-32): 4 depan + ** + 4 belakang. */
const maskOf = (n) => `${n.slice(0, 4)}**${n.slice(-4)}`;

/** Ganti nomor rekening contoh dengan rekening simulasi wondr baru yang terdaftar (ONB-12). */
const withSimAccount = async (data) => {
  const sim = await createSimAccount(createdUserIds, { holderName: data.bankAccount.accountHolderName });
  return { ...data, bankAccount: { ...data.bankAccount, accountNumber: sim.accountNumber } };
};

/** Owner dengan pengajuan lengkap (data + 4 berkas). */
const ownerWithCompleteDraft = async (template = fullApplication()) => {
  const data = await withSimAccount(template);
  const owner = await createUser(createdUserIds);
  const put = await api(owner.token).put('/onboarding/application').send(data);
  assert.equal(put.status, 200, JSON.stringify(put.body));
  for (const type of BASE_DOCS) assert.equal((await upload(owner.token, type)).status, 201);
  return { ...owner, nik: data.owner.nik, applicationId: put.body.data.id, accountNumber: data.bankAccount.accountNumber };
};

const submit = (token) =>
  api(token).post('/onboarding/application/submit').send({ agreeTerms: true, agreeDataPrivacy: true });

const submittedOwner = async () => {
  const owner = await ownerWithCompleteDraft();
  const res = await submit(owner.token);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return owner;
};

const reviewAll = async (verifier, applicationId, status = 'VALID') => {
  const detail = await api(verifier.token).get(`/backoffice/applications/${applicationId}`);
  for (const doc of detail.body.data.documents) {
    const res = await api(verifier.token)
      .patch(`/backoffice/applications/${applicationId}/documents/${doc.id}/review`)
      .send({ reviewStatus: status, ...(status === 'INVALID' && { note: 'Buram' }) });
    assert.equal(res.status, 200, JSON.stringify(res.body));
  }
};

const claimedApplication = async (verifier) => {
  const owner = await submittedOwner();
  const claim = await api(verifier.token).post(`/backoffice/applications/${owner.applicationId}/claim`);
  assert.equal(claim.status, 200, JSON.stringify(claim.body));
  return owner;
};

describe('M2 Onboarding & Verifikasi (integrasi)', { skip: !infraReady && 'Oracle/Redis tidak tersedia' }, () => {
  let verifier;
  let verifier2;

  before(async () => {
    verifier = await createUser(createdUserIds, { role: 'VERIFIER' });
    verifier2 = await createUser(createdUserIds, { role: 'VERIFIER' });
  });

  after(async () => {
    await cleanupUsers(createdUserIds).catch((err) => console.error('cleanup gagal:', err.message));
    await closeInfra();
  });

  describe('draft pengajuan (ONB-01/02/09)', () => {
    it('belum ada pengajuan → 404 APPLICATION_NOT_FOUND', async () => {
      const owner = await createUser(createdUserIds);
      const res = await api(owner.token).get('/onboarding/application');
      assert.equal(res.status, 404);
      assert.equal(res.body.error.code, 'APPLICATION_NOT_FOUND');
    });

    it('simpan per langkah → DRAFT, NIK & rekening termasking, linimasa DRAFT', async () => {
      const owner = await createUser(createdUserIds);
      const nik = randomNik();
      const res = await api(owner.token).put('/onboarding/application').send({ owner: { name: 'Budi Santoso', nik } });
      assert.equal(res.status, 200);
      const app1 = res.body.data;
      assert.equal(app1.status, 'DRAFT');
      assert.equal(app1.owner.nik, `${nik.slice(0, 4)}********${nik.slice(-4)}`);
      assert.match(app1.draftExpiresAt, /\+07:00$/);
      assert.deepEqual(app1.statusHistory.map((h) => h.status), ['DRAFT']);
      assert.equal(app1.applicationNumber, null);

      const sim = await createSimAccount(createdUserIds);
      const step2 = await api(owner.token)
        .put('/onboarding/application')
        .send({ bankAccount: { accountNumber: sim.accountNumber } });
      assert.equal(step2.status, 200, JSON.stringify(step2.body));
      assert.equal(step2.body.data.id, app1.id, 'draft yang sama dilanjutkan');
      assert.equal(step2.body.data.owner.name, 'Budi Santoso');
      assert.equal(step2.body.data.bankAccount.accountNumber, maskOf(sim.accountNumber));

      const [row] = (await query('SELECT owner_nik_enc FROM applications WHERE id = :id', { id: app1.id })).rows;
      assert.ok(!row.OWNER_NIK_ENC.includes(nik), 'NIK tersimpan terenkripsi (BC-35)');
    });

    it('validasi format per field → 422 dengan details notasi titik', async () => {
      const owner = await createUser(createdUserIds);
      const res = await api(owner.token)
        .put('/onboarding/application')
        .send({ owner: { nik: '123' }, business: { displayNameQris: 'Warung <b>', businessType: 'TIDAK_ADA' } });
      assert.equal(res.status, 422);
      const fields = res.body.error.details.map((d) => d.field).sort();
      assert.deepEqual(fields, ['business.displayNameQris', 'owner.nik']);
    });

    it('jenis usaha / kota tak dikenal di master → 422', async () => {
      const owner = await createUser(createdUserIds);
      const res = await api(owner.token)
        .put('/onboarding/application')
        .send({ business: { businessType: 'TIDAK_ADA', city: 'XXX' } });
      assert.equal(res.status, 422);
      assert.deepEqual(res.body.error.details.map((d) => d.field).sort(), ['business.businessType', 'business.city']);
    });

    it('ringkasan kelengkapan: kosong → missing; lengkap → complete', async () => {
      const owner = await createUser(createdUserIds);
      await api(owner.token).put('/onboarding/application').send({ owner: { name: 'Budi Santoso' } });
      const before = await api(owner.token).get('/onboarding/application/summary');
      assert.equal(before.status, 200);
      assert.equal(before.body.data.complete, false);
      assert.ok(before.body.data.missing.some((m) => m.section === 'documents' && m.field === 'KTP'));

      await api(owner.token).put('/onboarding/application').send(await withSimAccount(fullApplication()));
      for (const type of BASE_DOCS) await upload(owner.token, type);
      const after = await api(owner.token).get('/onboarding/application/summary');
      assert.deepEqual(after.body.data, { complete: true, missing: [] });
    });

    it('rekening dengan data KTP → nama, NIK, alamat & nama pemilik rekening terisi otomatis (tanpa input manual)', async () => {
      const nik = randomNik();
      const sim = await createSimAccount(createdUserIds, { holderName: 'Rina Lestari', nik, address: 'Jl. Kenanga 3, Bandung' });
      const owner = await createUser(createdUserIds);
      const res = await api(owner.token)
        .put('/onboarding/application')
        .send({ owner: { name: 'Nama Lain', nik: randomNik() }, bankAccount: { accountNumber: sim.accountNumber } });
      assert.equal(res.status, 200, JSON.stringify(res.body));
      const { owner: o, bankAccount } = res.body.data;
      assert.equal(o.name, 'Rina Lestari', 'data bank menimpa isian manual');
      assert.equal(o.nik, `${nik.slice(0, 4)}********${nik.slice(-4)}`);
      assert.equal(o.address, 'Jl. Kenanga 3, Bandung');
      assert.equal(bankAccount.accountHolderName, 'Rina Lestari');

      const summary = await api(owner.token).get('/onboarding/application/summary');
      const fields = summary.body.data.missing.map((m) => `${m.section}.${m.field}`);
      for (const f of ['owner.name', 'owner.nik', 'owner.address', 'bankAccount.accountHolderName']) {
        assert.ok(!fields.includes(f), `${f} tidak lagi kurang`);
      }

      // NIK diubah manual sesudahnya → tidak cocok dengan rekening (BC-03).
      await api(owner.token).put('/onboarding/application').send({ owner: { nik: randomNik() } });
      const mismatch = await api(owner.token).get('/onboarding/application/summary');
      assert.ok(mismatch.body.data.missing.some((m) => m.section === 'owner' && m.field === 'nik' && /NIK pemilik tidak sama/.test(m.message)));
    });

    it('NIK rekening yang masih punya pengajuan berjalan → 409 ACTIVE_APPLICATION_EXISTS saat simpan nomor (BC-08)', async () => {
      const first = await submittedOwner();
      const sim = await createSimAccount(createdUserIds, { nik: first.nik });
      const other = await createUser(createdUserIds);
      const res = await api(other.token).put('/onboarding/application').send({ bankAccount: { accountNumber: sim.accountNumber } });
      assert.equal(res.status, 409);
      assert.equal(res.body.error.code, 'ACTIVE_APPLICATION_EXISTS');
    });

    it('peran lain ditolak: VERIFIER → 403 di onboarding, OWNER → 403 di backoffice', async () => {
      assert.equal((await api(verifier.token).get('/onboarding/application')).status, 403);
      const owner = await createUser(createdUserIds);
      assert.equal((await api(owner.token).get('/backoffice/applications')).status, 403);
      assert.equal((await api().get('/onboarding/application')).status, 401);
    });
  });

  describe('berkas (ONB-03/11, BC-32)', () => {
    it('unggah PNG → 201 + Location; signed URL bisa dibuka & kedaluwarsa dijaga', async () => {
      const owner = await createUser(createdUserIds);
      const res = await upload(owner.token, 'KTP');
      assert.equal(res.status, 201, JSON.stringify(res.body));
      const doc = res.body.data;
      assert.equal(doc.type, 'KTP');
      assert.equal(doc.contentType, 'image/png');
      assert.equal(doc.reviewStatus, 'PENDING');
      assert.equal(res.headers.location, `${env.apiPrefix}/onboarding/application/documents/${doc.id}/signed-url`);

      const signed = await api(owner.token).get(`/onboarding/application/documents/${doc.id}/signed-url`);
      assert.equal(signed.status, 200);
      const url = new URL(signed.body.data.url);
      assert.match(signed.body.data.expiresAt, /\+07:00$/);
      const file = await request(app).get(url.pathname + url.search);
      assert.equal(file.status, 200);
      assert.equal(file.headers['content-type'], 'image/png');
      assert.ok(Buffer.compare(file.body, PNG) === 0);

      url.searchParams.set('sig', '0'.repeat(64));
      assert.equal((await request(app).get(url.pathname + url.search)).status, 403);
    });

    it('PDF diterima; berkas palsu → 415 UNSUPPORTED_FILE_TYPE', async () => {
      const owner = await createUser(createdUserIds);
      assert.equal((await upload(owner.token, 'NIB', PDF, 'nib.pdf')).status, 201);
      const fake = await upload(owner.token, 'KTP', Buffer.from('bukan gambar'), 'ktp.jpg');
      assert.equal(fake.status, 415);
      assert.equal(fake.body.error.code, 'UNSUPPORTED_FILE_TYPE');
    });

    it('> 5 MB → 413 FILE_TOO_LARGE', async () => {
      const owner = await createUser(createdUserIds);
      const big = Buffer.concat([PNG, Buffer.alloc(5 * 1024 * 1024)]);
      const res = await upload(owner.token, 'KTP', big);
      assert.equal(res.status, 413);
      assert.equal(res.body.error.code, 'FILE_TOO_LARGE');
    });

    it('bukan multipart → 415; tanpa jenis/berkas → 422', async () => {
      const owner = await createUser(createdUserIds);
      const json = await api(owner.token).post('/onboarding/application/documents').send({ type: 'KTP' });
      assert.equal(json.status, 415);
      assert.equal(json.body.error.code, 'UNSUPPORTED_MEDIA_TYPE');

      const noType = await api(owner.token).post('/onboarding/application/documents').attach('file', PNG, 'a.png');
      assert.equal(noType.status, 422);
      assert.equal(noType.body.error.details[0].field, 'type');

      const noFile = await api(owner.token).post('/onboarding/application/documents').field('type', 'KTP');
      assert.equal(noFile.status, 422);
      assert.equal(noFile.body.error.details[0].field, 'file');
    });

    it('unggah ulang jenis sama menggantikan; hapus saat DRAFT → 204', async () => {
      const owner = await createUser(createdUserIds);
      const first = (await upload(owner.token, 'KTP')).body.data;
      const second = (await upload(owner.token, 'KTP')).body.data;
      const docs = (await api(owner.token).get('/onboarding/application')).body.data.documents;
      assert.deepEqual(docs.map((d) => d.id), [second.id]);
      assert.equal((await api(owner.token).get(`/onboarding/application/documents/${first.id}/signed-url`)).status, 404);

      assert.equal((await api(owner.token).delete(`/onboarding/application/documents/${second.id}`)).status, 204);
      assert.equal((await api(owner.token).delete(`/onboarding/application/documents/${second.id}`)).status, 404);
    });

    it('berkas owner lain → 404 (isolasi data)', async () => {
      const a = await createUser(createdUserIds);
      const b = await createUser(createdUserIds);
      const doc = (await upload(a.token, 'KTP')).body.data;
      assert.equal((await api(b.token).get(`/onboarding/application/documents/${doc.id}/signed-url`)).status, 404);
      assert.equal((await api(b.token).delete(`/onboarding/application/documents/${doc.id}`)).status, 404);
    });
  });

  describe('submit (ONB-04, BC-07/08/11)', () => {
    it('tanpa persetujuan → 422; belum lengkap → 409 APPLICATION_INCOMPLETE dengan details', async () => {
      const owner = await createUser(createdUserIds);
      await api(owner.token).put('/onboarding/application').send({ owner: { name: 'Budi Santoso' } });
      const noConsent = await api(owner.token)
        .post('/onboarding/application/submit')
        .send({ agreeTerms: true, agreeDataPrivacy: false });
      assert.equal(noConsent.status, 422);
      assert.equal(noConsent.body.error.details[0].field, 'agreeDataPrivacy');

      const incomplete = await submit(owner.token);
      assert.equal(incomplete.status, 409);
      assert.equal(incomplete.body.error.code, 'APPLICATION_INCOMPLETE');
      assert.ok(incomplete.body.error.details.some((d) => d.field === 'owner.nik'));
    });

    it('lengkap → SUBMITTED + nomor REG-YYYYMMDD-NNNN + persetujuan tercatat; data terkunci', async () => {
      const owner = await ownerWithCompleteDraft();
      const res = await api(owner.token)
        .post('/onboarding/application/submit')
        .send({ agreeTerms: true, agreeDataPrivacy: true, termsVersion: 'v2', privacyVersion: 'v3' });
      assert.equal(res.status, 200, JSON.stringify(res.body));
      const data = res.body.data;
      assert.equal(data.status, 'SUBMITTED');
      assert.match(data.applicationNumber, /^REG-\d{8}-\d{4}$/);
      assert.equal(data.draftExpiresAt, null);
      assert.deepEqual(
        { ...data.consents, agreedAt: undefined },
        { agreeTerms: true, agreeDataPrivacy: true, termsVersion: 'v2', privacyVersion: 'v3', agreedAt: undefined },
      );
      assert.equal(data.statusHistory.at(-1).status, 'SUBMITTED');
      assert.match(data.statusHistory.at(-1).note, /1–2 hari kerja/);

      const edit = await api(owner.token).put('/onboarding/application').send({ owner: { address: 'Baru' } });
      assert.equal(edit.status, 409);
      assert.equal(edit.body.error.code, 'INVALID_STATUS_TRANSITION');
      const up = await upload(owner.token, 'KTP');
      assert.equal(up.status, 409);
      assert.equal(up.body.error.code, 'DOCUMENT_NOT_REVISABLE');
      const docId = data.documents[0].id;
      assert.equal((await api(owner.token).delete(`/onboarding/application/documents/${docId}`)).status, 409);
      assert.equal((await submit(owner.token)).status, 409, 'submit ganda ditolak');
    });

    it('NIK yang masih punya pengajuan berjalan → 409 ACTIVE_APPLICATION_EXISTS (BC-08)', async () => {
      const first = await submittedOwner();
      const other = await createUser(createdUserIds);
      const res = await api(other.token).put('/onboarding/application').send({ owner: { nik: first.nik } });
      assert.equal(res.status, 409);
      assert.equal(res.body.error.code, 'ACTIVE_APPLICATION_EXISTS');
    });
  });

  describe('verifikator: antrean, klaim, review (BC-09)', () => {
    it('daftar tanpa DRAFT, filter status & tanggal WIB, meta paginasi', async () => {
      const owner = await submittedOwner();
      await createUser(createdUserIds).then((o) => api(o.token).put('/onboarding/application').send({}));

      const res = await api(verifier.token).get('/backoffice/applications?status=SUBMITTED&size=100');
      assert.equal(res.status, 200);
      assert.ok(res.body.data.some((a) => a.id === owner.applicationId));
      assert.ok(res.body.data.every((a) => a.status === 'SUBMITTED'));
      assert.deepEqual(Object.keys(res.body.meta).sort(), ['page', 'perPage', 'total', 'totalPages']);

      const drafts = await api(verifier.token).get('/backoffice/applications?status=DRAFT');
      assert.deepEqual(drafts.body.data, []);

      const future = await api(verifier.token).get('/backoffice/applications?dateFrom=2099-01-01');
      assert.deepEqual(future.body.data, []);
      const bad = await api(verifier.token).get('/backoffice/applications?dateFrom=2026-12-08&dateTo=2026-12-01');
      assert.equal(bad.status, 422);
    });

    it('detail DRAFT tidak terlihat verifikator → 404', async () => {
      const owner = await createUser(createdUserIds);
      const draft = await api(owner.token).put('/onboarding/application').send({});
      assert.equal((await api(verifier.token).get(`/backoffice/applications/${draft.body.data.id}`)).status, 404);
    });

    it('keputusan sebelum klaim → 409; klaim → IN_REVIEW; verifikator lain → 403 APPLICATION_LOCKED_BY_OTHER', async () => {
      const owner = await submittedOwner();
      const id = owner.applicationId;
      const early = await api(verifier.token).post(`/backoffice/applications/${id}/decision`).send({ decision: 'APPROVE' });
      assert.equal(early.status, 409);
      assert.equal(early.body.error.code, 'INVALID_STATUS_TRANSITION');

      const claim = await api(verifier.token).post(`/backoffice/applications/${id}/claim`);
      assert.equal(claim.body.data.status, 'IN_REVIEW');
      assert.equal(claim.body.data.statusHistory.at(-1).actor, 'VERIFIER');
      assert.equal((await api(verifier.token).post(`/backoffice/applications/${id}/claim`)).status, 200, 'idempoten');

      const other = await api(verifier2.token).post(`/backoffice/applications/${id}/claim`);
      assert.equal(other.status, 403);
      assert.equal(other.body.error.code, 'APPLICATION_LOCKED_BY_OTHER');
      const doc = claim.body.data.documents[0];
      const review = await api(verifier2.token)
        .patch(`/backoffice/applications/${id}/documents/${doc.id}/review`)
        .send({ reviewStatus: 'VALID' });
      assert.equal(review.body.error.code, 'APPLICATION_LOCKED_BY_OTHER');

      const owned = await api(owner.token).get('/onboarding/application');
      assert.equal(owned.body.data.status, 'IN_REVIEW');
    });

    it('verifikator bisa membuka berkas lewat signed URL', async () => {
      const owner = await submittedOwner();
      const detail = await api(verifier.token).get(`/backoffice/applications/${owner.applicationId}`);
      const doc = detail.body.data.documents[0];
      const res = await api(verifier.token).get(`/backoffice/applications/${owner.applicationId}/documents/${doc.id}/signed-url`);
      assert.equal(res.status, 200);
      const url = new URL(res.body.data.url);
      assert.equal((await request(app).get(url.pathname + url.search)).status, 200);
    });

    it('APPROVE ditolak bila berkas belum ditinjau / INVALID → 409 DOCUMENTS_NOT_REVIEWED', async () => {
      const owner = await claimedApplication(verifier);
      const id = owner.applicationId;
      const pending = await api(verifier.token).post(`/backoffice/applications/${id}/decision`).send({ decision: 'APPROVE' });
      assert.equal(pending.body.error.code, 'DOCUMENTS_NOT_REVIEWED');

      const noNote = await api(verifier.token)
        .patch(`/backoffice/applications/${id}/documents/${randomUUID()}/review`)
        .send({ reviewStatus: 'INVALID' });
      assert.equal(noNote.status, 422);

      await reviewAll(verifier, id, 'INVALID');
      const invalid = await api(verifier.token).post(`/backoffice/applications/${id}/decision`).send({ decision: 'APPROVE' });
      assert.equal(invalid.body.error.code, 'DOCUMENTS_NOT_REVIEWED');
    });
  });

  describe('revisi (ONB-06, BC-07)', () => {
    it('hanya field/berkas yang ditandai bisa diubah; kirim ulang → SUBMITTED dengan nomor yang sama', async () => {
      const owner = await claimedApplication(verifier);
      const id = owner.applicationId;
      const decision = await api(verifier.token)
        .post(`/backoffice/applications/${id}/decision`)
        .send({ decision: 'REQUEST_REVISION', revisionFields: ['business.displayNameQris', 'documents.KTP'], note: 'Foto KTP buram' });
      assert.equal(decision.status, 200, JSON.stringify(decision.body));
      const data = decision.body.data;
      assert.equal(data.status, 'NEED_REVISION');
      assert.deepEqual(data.revisionFields, ['business.displayNameQris', 'documents.KTP']);
      const days = (new Date(data.revisionDeadline) - Date.now()) / 86_400_000;
      assert.ok(days > 13.9 && days <= 14, 'batas revisi 14 hari');

      const forbidden = await api(owner.token).put('/onboarding/application').send({ owner: { address: 'Baru' } });
      assert.equal(forbidden.status, 422);
      assert.equal(forbidden.body.error.details[0].field, 'owner.address');
      assert.equal(forbidden.body.error.details[0].code, 'NOT_ALLOWED');

      const allowed = await api(owner.token).put('/onboarding/application').send({ business: { displayNameQris: 'WARUNG BUDI 2' } });
      assert.equal(allowed.status, 200);
      assert.equal((await upload(owner.token, 'STORE_FRONT')).body.error.code, 'DOCUMENT_NOT_REVISABLE');
      assert.equal((await upload(owner.token, 'KTP')).status, 201);

      const resubmit = await submit(owner.token);
      assert.equal(resubmit.status, 200);
      assert.equal(resubmit.body.data.status, 'SUBMITTED');
      assert.equal(resubmit.body.data.applicationNumber, data.applicationNumber);
      assert.deepEqual(resubmit.body.data.revisionFields, []);
      assert.deepEqual(resubmit.body.data.statusHistory.map((h) => h.status), [
        'DRAFT', 'SUBMITTED', 'IN_REVIEW', 'NEED_REVISION', 'SUBMITTED',
      ]);
    });

    it('revisi lewat batas → REJECTED otomatis oleh SYSTEM', async () => {
      const owner = await claimedApplication(verifier);
      const id = owner.applicationId;
      await api(verifier.token)
        .post(`/backoffice/applications/${id}/decision`)
        .send({ decision: 'REQUEST_REVISION', revisionFields: ['documents.KTP'] });
      await query(
        `UPDATE applications SET revision_deadline = SYS_EXTRACT_UTC(SYSTIMESTAMP) - INTERVAL '1' MINUTE WHERE id = :id`,
        { id },
      );
      const res = await api(owner.token).get('/onboarding/application');
      assert.equal(res.body.data.status, 'REJECTED');
      const last = res.body.data.statusHistory.at(-1);
      assert.deepEqual([last.actor, last.note], ['SYSTEM', 'Batas waktu revisi terlewati']);
      assert.equal((await submit(owner.token)).status, 409);
    });
  });

  describe('keputusan akhir', () => {
    it('APPROVE (QR-01): merchant ACTIVE + kode/MID/NMID + QRIS statis valid, owner tertaut', async () => {
      const owner = await claimedApplication(verifier);
      const id = owner.applicationId;
      await reviewAll(verifier, id);
      const res = await api(verifier.token).post(`/backoffice/applications/${id}/decision`).send({ decision: 'APPROVE' });
      assert.equal(res.status, 200, JSON.stringify(res.body));
      assert.equal(res.body.data.status, 'APPROVED');
      assert.ok(res.body.data.decidedAt);

      const merchant = await api(owner.token).get('/merchant');
      assert.equal(merchant.status, 200);
      const m = merchant.body.data;
      assert.equal(m.status, 'ACTIVE');
      assert.match(m.merchantCode, /^[a-z0-9]{4}$/);
      assert.match(m.nmid, /^ID\d{13}$/);
      assert.equal(m.mcc, '5812');
      assert.equal(m.bankAccountMasked, maskOf(owner.accountNumber));
      assert.equal(m.city, 'DKI Jakarta');
      assert.equal(m.posActive, false);
      assert.match(m.activatedAt, /\+07:00$/);

      const [qris] = (await query('SELECT qr_string, nmid, city, outlet_id FROM qris_static WHERE merchant_id = :id', { id: m.id })).rows;
      const qr = qris.QR_STRING;
      assert.equal(qris.NMID, m.nmid);
      assert.ok(qr.includes('5204581253033605802ID5911WARUNG BUDI6007JAKARTA'));
      assert.equal(qr.slice(-4), crc16ccitt(qr.slice(0, -4)), 'CRC16 valid');

      // M9: outlet utama dibuat bersama merchant & QRIS tertaut ke outlet itu (OUT-01).
      const [outlet] = (
        await query('SELECT id, code, nmid, status, is_primary, settlement_account_id FROM outlets WHERE merchant_id = :id', {
          id: m.id,
        })
      ).rows;
      assert.equal(outlet.CODE, `${m.merchantCode}-01`);
      assert.equal(outlet.NMID, m.nmid);
      assert.equal(outlet.STATUS, 'ACTIVE');
      assert.equal(outlet.IS_PRIMARY, 1);
      assert.ok(outlet.SETTLEMENT_ACCOUNT_ID, 'rekening pencairan outlet terisi');
      assert.equal(qris.OUTLET_ID, outlet.ID, 'qris_static tertaut ke outlet utama');

      const [user] = (await query('SELECT merchant_id FROM users WHERE id = :id', { id: owner.id })).rows;
      assert.equal(user.MERCHANT_ID, m.id);
      const refreshed = await api().post('/auth/refresh').send({ refreshToken: owner.refreshToken });
      assert.equal(jwt.decode(refreshed.body.data.accessToken).merchantId, m.id, 'token baru membawa merchantId');

      const again = await api(verifier.token).post(`/backoffice/applications/${id}/decision`).send({ decision: 'APPROVE' });
      assert.equal(again.body.error.code, 'INVALID_STATUS_TRANSITION');
      assert.equal((await api(owner.token).put('/onboarding/application').send({})).status, 409);
    });

    it('APPROVE atomik: gagal di tengah → rollback penuh (tanpa merchant/QRIS parsial)', async (t) => {
      const city = `TF${runId.slice(0, 4)}`.toUpperCase();
      try {
        await query(`INSERT INTO ref_cities (code, name, qris_label) VALUES (:city, 'Kota Gagal', 'TFAIL')`, { city });
        await query(`CREATE OR REPLACE TRIGGER trg_test_fail_qris BEFORE INSERT ON qris_static FOR EACH ROW
          WHEN (NEW.city = 'TFAIL') BEGIN RAISE_APPLICATION_ERROR(-20999, 'simulasi gagal QRIS'); END;`);
      } catch (err) {
        await query('DELETE FROM ref_cities WHERE code = :city', { city }).catch(() => {});
        t.skip(`tidak bisa membuat trigger uji: ${err.message}`);
        return;
      }
      try {
        const data = fullApplication();
        data.business.city = city;
        const owner = await ownerWithCompleteDraft(data);
        await submit(owner.token);
        await api(verifier.token).post(`/backoffice/applications/${owner.applicationId}/claim`);
        await reviewAll(verifier, owner.applicationId);

        t.mock.method(console, 'error', () => {});
        const res = await api(verifier.token)
          .post(`/backoffice/applications/${owner.applicationId}/decision`)
          .send({ decision: 'APPROVE' });
        assert.equal(res.status, 500);

        const [state] = (
          await query(
            `SELECT a.status, (SELECT COUNT(*) FROM merchants m WHERE m.owner_user_id = a.owner_user_id) AS merchants,
                    (SELECT COUNT(*) FROM outlets o WHERE o.merchant_id IN (SELECT id FROM merchants WHERE owner_user_id = a.owner_user_id)) AS outlets,
                    (SELECT merchant_id FROM users u WHERE u.id = a.owner_user_id) AS user_merchant,
                    (SELECT COUNT(*) FROM application_status_history h WHERE h.application_id = a.id AND h.status = 'APPROVED') AS approved
             FROM applications a WHERE a.id = :id`,
            { id: owner.applicationId },
          )
        ).rows;
        assert.deepEqual(
          { status: state.STATUS, merchants: state.MERCHANTS, outlets: state.OUTLETS, user: state.USER_MERCHANT, approved: state.APPROVED },
          { status: 'IN_REVIEW', merchants: 0, outlets: 0, user: null, approved: 0 },
        );
      } finally {
        await query('DROP TRIGGER trg_test_fail_qris');
        await query(
          `DELETE FROM application_documents WHERE application_id IN (SELECT id FROM applications WHERE city_code = :city)`,
          { city },
        );
        await query(
          `DELETE FROM application_status_history WHERE application_id IN (SELECT id FROM applications WHERE city_code = :city)`,
          { city },
        );
        await query('DELETE FROM applications WHERE city_code = :city', { city });
        await query('DELETE FROM ref_cities WHERE code = :city', { city });
      }
    });

    it('REJECT wajib alasan; alasan tampil di linimasa; ajukan ulang baru boleh 30 hari kemudian', async () => {
      const owner = await claimedApplication(verifier);
      const id = owner.applicationId;
      const noReason = await api(verifier.token).post(`/backoffice/applications/${id}/decision`).send({ decision: 'REJECT' });
      assert.equal(noReason.status, 422);

      const res = await api(verifier.token)
        .post(`/backoffice/applications/${id}/decision`)
        .send({ decision: 'REJECT', rejectionReason: 'Data usaha tidak sesuai' });
      assert.equal(res.body.data.status, 'REJECTED');
      assert.equal(res.body.data.statusHistory.at(-1).note, 'Data usaha tidak sesuai');

      const retry = await api(owner.token).put('/onboarding/application').send({});
      assert.equal(retry.status, 409);
      assert.match(retry.body.error.message, /30|mulai/);
      const sameNik = await createUser(createdUserIds);
      const dedup = await api(sameNik.token).put('/onboarding/application').send({ owner: { nik: owner.nik } });
      assert.equal(dedup.body.error.code, 'ACTIVE_APPLICATION_EXISTS', 'NIK ditolak < 30 hari tetap terblokir');

      await query(`UPDATE applications SET decided_at = decided_at - INTERVAL '31' DAY WHERE id = :id`, { id });
      const fresh = await api(owner.token).put('/onboarding/application').send({});
      assert.equal(fresh.status, 200);
      assert.notEqual(fresh.body.data.id, id, 'draft baru dibuat');
      assert.equal(fresh.body.data.status, 'DRAFT');
    });
  });

  describe('pemeliharaan: draft kedaluwarsa (ONB-01)', () => {
    it('draft > 30 hari dihapus beserta berkas', async () => {
      const owner = await createUser(createdUserIds);
      const doc = (await upload(owner.token, 'KTP')).body.data;
      const app1 = (await api(owner.token).get('/onboarding/application')).body.data;
      await query(
        `UPDATE applications SET draft_expires_at = SYS_EXTRACT_UTC(SYSTIMESTAMP) - INTERVAL '1' MINUTE WHERE id = :id`,
        { id: app1.id },
      );
      assert.ok((await onboardingService.purgeExpiredDrafts()) >= 1);
      assert.equal((await api(owner.token).get('/onboarding/application')).status, 404);
      const [{ N }] = (await query('SELECT COUNT(*) AS n FROM application_documents WHERE id = :id', { id: doc.id })).rows;
      assert.equal(N, 0);
    });
  });

  describe('merchant (WEB-05, BC-04)', () => {
    const approvedOwner = async () => {
      const owner = await claimedApplication(verifier);
      await reviewAll(verifier, owner.applicationId);
      await api(verifier.token).post(`/backoffice/applications/${owner.applicationId}/decision`).send({ decision: 'APPROVE' });
      const merchant = (await api(owner.token).get('/merchant')).body.data;
      return { ...owner, merchantId: merchant.id };
    };

    it('GET /merchant sebelum disetujui → 404', async () => {
      const owner = await createUser(createdUserIds);
      assert.equal((await api(owner.token).get('/merchant')).status, 404);
      assert.equal((await api(verifier.token).get('/merchant')).status, 403);
    });

    it('suspend → SUSPENDED + sesi kasir dicabut; ulang → 409; aktifkan lagi → ACTIVE', async () => {
      const owner = await approvedOwner();
      const cashierId = randomUUID();
      const username = `${runId.slice(0, 4)}.c${uniq()}`.slice(0, 50);
      const { hashPassword } = await import('../../src/utils/password.js');
      await query(
        `INSERT INTO users (id, merchant_id, role, name, username, password_hash, is_verified)
         VALUES (:id, :merchantId, 'CASHIER', 'Andi', :username, :hash, 1)`,
        { id: cashierId, merchantId: owner.merchantId, username, hash: await hashPassword('kasir12345') },
      );
      createdUserIds.add(cashierId);
      await query('UPDATE merchants SET pos_active = 1 WHERE id = :id', { id: owner.merchantId });
      const cashier = await api().post('/auth/cashier/login').send({ username, password: 'kasir12345' });
      assert.equal(cashier.status, 200);

      const res = await api(verifier.token)
        .patch(`/backoffice/merchants/${owner.merchantId}/status`)
        .send({ status: 'SUSPENDED', reason: 'Indikasi fraud' });
      assert.equal(res.status, 200, JSON.stringify(res.body));
      assert.equal(res.body.data.status, 'SUSPENDED');

      assert.equal((await api(cashier.body.data.tokens.accessToken).get('/auth/me')).status, 401);
      const relogin = await api().post('/auth/cashier/login').send({ username, password: 'kasir12345' });
      assert.equal(relogin.body.error.code, 'MERCHANT_SUSPENDED');
      assert.equal((await api(owner.token).get('/merchant')).body.data.status, 'SUSPENDED');

      const again = await api(verifier.token).patch(`/backoffice/merchants/${owner.merchantId}/status`).send({ status: 'SUSPENDED' });
      assert.equal(again.status, 409);

      const reactivate = await api(verifier.token).patch(`/backoffice/merchants/${owner.merchantId}/status`).send({ status: 'ACTIVE' });
      assert.equal(reactivate.body.data.status, 'ACTIVE');
      const [{ N }] = (
        await query('SELECT COUNT(*) AS n FROM merchant_status_history WHERE merchant_id = :id', { id: owner.merchantId })
      ).rows;
      assert.equal(N, 3, 'ACTIVE (approve) + SUSPENDED + ACTIVE tercatat (BC-33)');
    });

    it('daftar merchant backoffice dengan filter status; merchant tak ada → 404', async () => {
      const owner = await approvedOwner();
      const res = await api(verifier.token).get('/backoffice/merchants?status=ACTIVE&size=100');
      assert.equal(res.status, 200);
      const item = res.body.data.find((m) => m.id === owner.merchantId);
      assert.deepEqual(Object.keys(item).sort(), ['businessName', 'createdAt', 'id', 'merchantCode', 'posActive', 'status']);
      assert.ok(res.body.data.every((m) => m.status === 'ACTIVE'));

      const missing = await api(verifier.token).patch(`/backoffice/merchants/${randomUUID()}/status`).send({ status: 'SUSPENDED' });
      assert.equal(missing.status, 404);
    });
  });
});
