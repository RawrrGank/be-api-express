// Kontrak bentuk respons (Panduan API Response, langkah 6). Tanpa DB/Redis:
// memakai createApp() untuk jalur yang berhenti sebelum repository, plus app mini untuk helper.
process.env.NODE_ENV = 'test';
process.env.JWT_ACCESS_SECRET = 'test-secret-xyz';

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import express from 'express';
import request from 'supertest';
import { z } from 'zod';

const { createApp } = await import('../../src/app.js');
const { requestId } = await import('../../src/middlewares/request-id.js');
const { authenticate } = await import('../../src/middlewares/auth.js');
const { validate } = await import('../../src/middlewares/validate.js');
const { errorHandler } = await import('../../src/middlewares/error-handler.js');
const { notFound } = await import('../../src/middlewares/not-found.js');
const { AppError } = await import('../../src/utils/app-error.js');
const { ErrorCode } = await import('../../src/constants/error-codes.js');
const { ok, created, noContent, paged } = await import('../../src/utils/response.js');

const app = createApp();

const mini = express();
mini.use(requestId);
mini.use(express.json());
mini.get('/one', (req, res) => ok(res, { id: 'a1', phone: null }));
mini.get('/list-empty', (req, res) => paged(res, [], { page: 1, size: 20, total: 0 }));
mini.get('/list', (req, res) => paged(res, [{ id: 1 }, { id: 2 }], { page: 2, size: 2, total: 5 }));
mini.post('/things', (req, res) => created(res, { id: 't1' }, '/api/v1/things/t1'));
mini.delete('/things/t1', (req, res) => noContent(res));
mini.get('/private', authenticate, (req, res) => ok(res, {}));
mini.get('/missing', () => {
  throw AppError.notFound();
});
mini.get('/limited', () => {
  throw AppError.tooManyRequests(42);
});
mini.get('/boom', () => {
  throw new Error('ORA-00942: table or view "SECRET_TABLE" does not exist at /srv/app/repo.js:10');
});
mini.post(
  '/validate',
  validate({
    query: z.object({ page: z.coerce.number().int().min(1) }),
    body: z.object({
      email: z.email(),
      password: z.string().min(8),
      items: z.array(z.object({ quantity: z.number().int().min(1) })),
    }),
  }),
  (req, res) => ok(res, req.validated),
);
mini.use(notFound);
mini.use(errorHandler);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** Bentuk galat standar + requestId body === header X-Request-Id. */
const assertErrorShape = (res, status, code) => {
  assert.equal(res.status, status);
  assert.match(res.headers['content-type'], /application\/json/);
  assert.deepEqual(Object.keys(res.body), ['error']);
  assert.equal(res.body.error.code, code);
  assert.equal(typeof res.body.error.message, 'string');
  assert.ok(res.headers['x-request-id']);
  assert.equal(res.body.error.requestId, res.headers['x-request-id']);
};

describe('respons sukses', () => {
  it('satu data: 200 { data } tanpa success/message, field null tetap ada', async () => {
    const res = await request(mini).get('/one');
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, { data: { id: 'a1', phone: null } });
    assert.match(res.headers['x-request-id'], UUID);
  });

  it('list kosong: 200 dengan data [] dan meta', async () => {
    const res = await request(mini).get('/list-empty');
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, { data: [], meta: { page: 1, perPage: 20, total: 0, totalPages: 0 } });
  });

  it('list: meta { page, perPage, total, totalPages }', async () => {
    const res = await request(mini).get('/list');
    assert.deepEqual(res.body.meta, { page: 2, perPage: 2, total: 5, totalPages: 3 });
    assert.equal(res.body.data.length, 2);
  });

  it('created: 201 + header Location', async () => {
    const res = await request(mini).post('/things');
    assert.equal(res.status, 201);
    assert.equal(res.headers.location, '/api/v1/things/t1');
    assert.deepEqual(res.body, { data: { id: 't1' } });
  });

  it('noContent: 204 tanpa body', async () => {
    const res = await request(mini).delete('/things/t1');
    assert.equal(res.status, 204);
    assert.equal(res.text, '');
  });
});

describe('respons galat', () => {
  it('validasi gagal: 422, SEMUA field (query + body) di details dengan notasi titik', async () => {
    const res = await request(mini)
      .post('/validate?page=0')
      .send({ email: 'bukan-email', password: 'rahasia', items: [{ quantity: 0 }] });
    assertErrorShape(res, 422, ErrorCode.VALIDATION_ERROR);
    const byField = Object.fromEntries(res.body.error.details.map((d) => [d.field, d.code]));
    assert.deepEqual(byField, {
      page: 'TOO_SMALL',
      email: 'INVALID_FORMAT',
      password: 'TOO_SHORT',
      'items.0.quantity': 'TOO_SMALL',
    });
    assert.ok(!JSON.stringify(res.body).includes('rahasia'), 'nilai input sensitif tidak boleh dikirim balik');
  });

  it('field wajib kosong: code REQUIRED', async () => {
    const res = await request(mini).post('/validate?page=1').send({ email: 'a@b.co', items: [] });
    assertErrorShape(res, 422, ErrorCode.VALIDATION_ERROR);
    assert.deepEqual(res.body.error.details.map((d) => [d.field, d.code]), [['password', 'REQUIRED']]);
  });

  it('JSON rusak: 400 MALFORMED_REQUEST', async () => {
    const res = await request(mini).post('/validate').set('Content-Type', 'application/json').send('{"email":');
    assertErrorShape(res, 400, ErrorCode.MALFORMED_REQUEST);
  });

  it('tanpa token: 401 UNAUTHENTICATED + WWW-Authenticate', async () => {
    const res = await request(mini).get('/private');
    assertErrorShape(res, 401, ErrorCode.UNAUTHENTICATED);
    assert.equal(res.headers['www-authenticate'], 'Bearer');
  });

  it('data tidak ada: 404 NOT_FOUND tanpa details', async () => {
    const res = await request(mini).get('/missing');
    assertErrorShape(res, 404, ErrorCode.NOT_FOUND);
    assert.equal('details' in res.body.error, false);
  });

  it('route tidak ada (app asli): 404 JSON, bukan HTML', async () => {
    const res = await request(app).get('/api/v1/tidak-ada');
    assertErrorShape(res, 404, ErrorCode.NOT_FOUND);
  });

  it('validasi di app asli (register): 422 VALIDATION_ERROR', async () => {
    const res = await request(app).post('/api/v1/auth/register').send({ email: 'x' });
    assertErrorShape(res, 422, ErrorCode.VALIDATION_ERROR);
    const fields = res.body.error.details.map((d) => d.field).sort();
    assert.deepEqual(fields, ['email', 'name', 'password', 'phone']);
  });

  it('rate limit: 429 RATE_LIMITED + Retry-After', async () => {
    const res = await request(mini).get('/limited');
    assertErrorShape(res, 429, ErrorCode.RATE_LIMITED);
    assert.equal(res.headers['retry-after'], '42');
  });

  it('exception tak terduga: 500 generik, pesan asli tidak bocor', async (t) => {
    t.mock.method(console, 'error', () => {});
    const res = await request(mini).get('/boom');
    assertErrorShape(res, 500, ErrorCode.INTERNAL_ERROR);
    const body = JSON.stringify(res.body);
    for (const leak of ['ORA-00942', 'SECRET_TABLE', '/srv/app']) assert.ok(!body.includes(leak), leak);
  });
});

describe('X-Request-Id', () => {
  it('memakai ID klien yang aman dan mengembalikannya di header & body', async () => {
    const res = await request(mini).get('/missing').set('X-Request-Id', 'gw-123.abc:9');
    assert.equal(res.headers['x-request-id'], 'gw-123.abc:9');
    assert.equal(res.body.error.requestId, 'gw-123.abc:9');
  });

  it('mengganti ID klien yang berisi karakter tidak aman dengan UUID baru', async () => {
    const res = await request(mini).get('/one').set('X-Request-Id', 'abc<script>');
    assert.match(res.headers['x-request-id'], UUID);
  });

  it('mengganti ID klien yang terlalu panjang', async () => {
    const res = await request(mini).get('/one').set('X-Request-Id', 'a'.repeat(101));
    assert.match(res.headers['x-request-id'], UUID);
  });
});
