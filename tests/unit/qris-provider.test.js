process.env.NODE_ENV = 'test';
process.env.QRIS_PROVIDER_BASE_URL = 'http://provider.test';
process.env.QRIS_WEBHOOK_SECRET = 'secret';
process.env.SNAP_CLIENT_ID = 'SIM01';

import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';

const { CPM_PAYMENT_PATH, CPM_QUERY_PATH, cpmPayment, cpmQuery, ProviderError } = await import('../../src/lib/qris-provider.js');
const { hmacSha512, sha256Hex } = await import('../../src/utils/snap-signature.js');

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

let lastReq;
const stubFetch = (body) => {
  globalThis.fetch = async (url, opts) => {
    lastReq = { url, opts };
    return { ok: true, status: 200, json: async () => body };
  };
};
/** Tanda tangan yang diharapkan atas body yang BENAR-BENAR dikirim. */
const expectedSignature = (path) =>
  hmacSha512('secret', `POST:${path}::${sha256Hex(lastReq.opts.body)}:${lastReq.opts.headers['X-TIMESTAMP']}`);

describe('qris-provider CPM (QR-16)', () => {
  it('cpm-payment: path, body (qrContent + amount), header & tanda tangan SNAP benar', async () => {
    stubFetch({
      responseCode: '2006000',
      latestTransactionStatus: '00',
      referenceNo: 'REF1',
      paidTime: '2026-12-23T03:00:00.000Z',
      additionalInfo: { issuerName: 'Bank Uji', issuerRrn: '999' },
    });
    const r = await cpmPayment({ partnerReferenceNo: 'P1', qrContent: 'QR-PELANGGAN', amount: 15000, merchantId: 'ID10X' });

    assert.equal(lastReq.url, `http://provider.test${CPM_PAYMENT_PATH}`);
    const body = JSON.parse(lastReq.opts.body);
    assert.equal(body.partnerReferenceNo, 'P1');
    assert.equal(body.qrContent, 'QR-PELANGGAN');
    assert.deepEqual(body.amount, { value: '15000.00', currency: 'IDR' });
    assert.equal(body.merchantId, 'ID10X');
    assert.equal(lastReq.opts.headers['X-PARTNER-ID'], 'SIM01');
    assert.equal(lastReq.opts.headers['X-SIGNATURE'], expectedSignature(CPM_PAYMENT_PATH));

    assert.deepEqual(
      { status: r.status, referenceNo: r.referenceNo, issuerName: r.issuerName, issuerRrn: r.issuerRrn },
      { status: '00', referenceNo: 'REF1', issuerName: 'Bank Uji', issuerRrn: '999' },
    );
  });

  it('cpm-payment memetakan status 06 (gagal) & 03 (pending)', async () => {
    stubFetch({ responseCode: '2006000', latestTransactionStatus: '06' });
    assert.equal((await cpmPayment({ partnerReferenceNo: 'P2', qrContent: 'Q', amount: 1000 })).status, '06');
    stubFetch({ responseCode: '2006000', latestTransactionStatus: '03' });
    assert.equal((await cpmPayment({ partnerReferenceNo: 'P3', qrContent: 'Q', amount: 1000 })).status, '03');
  });

  it('cpm-query: path qr-cpm-query, serviceCode 60', async () => {
    stubFetch({ responseCode: '2006000', latestTransactionStatus: '00', referenceNo: 'REF9' });
    const r = await cpmQuery({ partnerReferenceNo: 'P1', referenceNo: 'REF9' });
    assert.equal(lastReq.url, `http://provider.test${CPM_QUERY_PATH}`);
    assert.equal(JSON.parse(lastReq.opts.body).serviceCode, '60');
    assert.equal(r.status, '00');
  });

  it('timeout penyedia → ProviderError TIMEOUT', async () => {
    globalThis.fetch = async () => {
      throw Object.assign(new Error('aborted'), { name: 'TimeoutError' });
    };
    await assert.rejects(cpmPayment({ partnerReferenceNo: 'P1', qrContent: 'Q', amount: 1000 }), (err) => err instanceof ProviderError && err.kind === 'TIMEOUT');
  });

  it('query: "Transaction Not Found" SNAP → NOT_FOUND; 404 tanpa body SNAP / 404 lain → UPSTREAM', async () => {
    const kindOf = async (body) => {
      globalThis.fetch = async () => ({ ok: false, status: 404, json: async () => body });
      return cpmQuery({ partnerReferenceNo: 'P1' }).then(() => null, (err) => err.kind);
    };
    assert.equal(await kindOf({ responseCode: '4046001' }), 'NOT_FOUND');
    assert.equal(await kindOf({ responseCode: '4046000' }), 'NOT_FOUND'); // wondr-qris-simulator
    assert.equal(await kindOf({ responseCode: '4046008' }), 'UPSTREAM'); // Invalid Merchant
    assert.equal(await kindOf(null), 'UPSTREAM');
  });

  it('responseCode non-200 → ProviderError UPSTREAM', async () => {
    globalThis.fetch = async () => ({ ok: false, status: 500, json: async () => ({ responseCode: '5006000' }) });
    await assert.rejects(cpmPayment({ partnerReferenceNo: 'P1', qrContent: 'Q', amount: 1000 }), (err) => err instanceof ProviderError && err.kind === 'UPSTREAM');
  });
});
