process.env.NODE_ENV = 'test';
process.env.JWT_ACCESS_SECRET ||= 'test-secret-xyz';

import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { describe, it } from 'node:test';

const sig = await import('../../src/utils/snap-signature.js');
const { buildDynamicEmv, buildStaticEmv, crc16ccitt, parseTlv } = await import('../../src/utils/qris.js');
const { buildStaticQrisPdf } = await import('../../src/utils/qris-pdf.js');
const c = await import('../../src/modules/payments/payments.constants.js');
const { toPayment, toPaymentListItem } = await import('../../src/modules/payments/payments.mapper.js');
const { parseNotification } = await import('../../src/modules/webhook/webhook.service.js');

const MERCHANT = { nmid: 'ID1012345678901', merchantName: 'WARUNG BUDI', city: 'JAKARTA', mcc: '5812' };

describe('QRIS dinamis EMVCo (QR-03)', () => {
  const qr = buildDynamicEmv({ ...MERCHANT, amount: 25000, partnerReferenceNo: '26120814300012345678' });
  const tags = parseTlv(qr);

  it('tag 01 = 12 (dinamis), tag 54 = nominal, tag 62.01 = partnerReferenceNo', () => {
    assert.equal(tags['01'], '12');
    assert.equal(tags['54'], '25000');
    assert.deepEqual(parseTlv(tags['62']), { '01': '26120814300012345678' });
  });
  it('tag urut naik & CRC16 valid', () => {
    // Urutan dibaca dari payload (Object.keys mengurutkan ulang key numerik seperti "26").
    const order = [];
    for (let i = 0; i < qr.length; i += 4 + Number(qr.slice(i + 2, i + 4))) order.push(qr.slice(i, i + 2));
    assert.deepEqual(order, ['00', '01', '26', '52', '53', '54', '58', '59', '60', '62', '63']);
    assert.equal(qr.slice(-4), crc16ccitt(qr.slice(0, -4)));
  });
  it('QRIS statis tetap tanpa tag 54/62 dan tag 01 = 11', () => {
    const t = parseTlv(buildStaticEmv(MERCHANT));
    assert.equal(t['01'], '11');
    assert.equal(t['54'], undefined);
    assert.equal(t['62'], undefined);
  });
  it('menolak nominal tidak valid / referensi > 25', () => {
    assert.throws(() => buildDynamicEmv({ ...MERCHANT, amount: 0, partnerReferenceNo: 'X' }));
    assert.throws(() => buildDynamicEmv({ ...MERCHANT, amount: 10.5, partnerReferenceNo: 'X' }));
    assert.throws(() => buildDynamicEmv({ ...MERCHANT, amount: 1, partnerReferenceNo: 'X'.repeat(26) }));
  });
});

describe('tanda tangan SNAP (QR-05)', () => {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  const timestamp = '2026-12-08T10:00:00+07:00';

  it('SHA256withRSA atas clientId|X-TIMESTAMP', () => {
    const signature = sig.signTokenRequest({ clientKey: 'SIM01', timestamp, privateKey });
    assert.equal(sig.verifyTokenSignature({ clientKey: 'SIM01', timestamp, signature, publicKey }), true);
    assert.equal(sig.verifyTokenSignature({ clientKey: 'SIM02', timestamp, signature, publicKey }), false);
    assert.equal(sig.verifyTokenSignature({ clientKey: 'SIM01', timestamp, signature: 'sampah', publicKey }), false);
  });

  it('HMAC-SHA512 atas METHOD:path:token:hex(sha256(minified body)):timestamp', () => {
    const parts = { method: 'POST', path: '/snap/v1.0/qr-mpm-payment-notify', accessToken: 'tok', body: { a: 1, b: 'x' }, timestamp };
    assert.equal(
      sig.notifyStringToSign(parts),
      `POST:/snap/v1.0/qr-mpm-payment-notify:tok:${sig.sha256Hex('{"a":1,"b":"x"}')}:${timestamp}`,
    );
    const signature = sig.signNotify({ secret: 's3cret', ...parts });
    assert.equal(sig.verifyNotifySignature({ secret: 's3cret', signature, ...parts }), true);
    assert.equal(sig.verifyNotifySignature({ secret: 'lain', signature, ...parts }), false);
    assert.equal(sig.verifyNotifySignature({ secret: 's3cret', signature, ...parts, body: { a: 2, b: 'x' } }), false);
    assert.equal(sig.verifyNotifySignature({ secret: undefined, signature, ...parts }), false);
  });

  it('X-TIMESTAMP dalam toleransi', () => {
    const now = Date.parse(timestamp);
    assert.equal(sig.isTimestampFresh(timestamp, 300, now + 299_000), true);
    assert.equal(sig.isTimestampFresh(timestamp, 300, now + 301_000), false);
    assert.equal(sig.isTimestampFresh('bukan-waktu', 300, now), false);
  });
});

describe('MDR (QR-08, BC-15)', () => {
  const mikro = { thresholdAmount: 500000, belowRate: 0, aboveRate: 0.3 };
  const kecil = { thresholdAmount: 100000, belowRate: 0, aboveRate: 0.7 };
  it('mikro: 0% sampai Rp500.000, 0,3% di atasnya untuk seluruh nominal', () => {
    assert.deepEqual(c.computeMdr(500000, mikro), { ratePercent: 0, mdrAmount: 0, netAmount: 500000 });
    assert.deepEqual(c.computeMdr(600000, mikro), { ratePercent: 0.3, mdrAmount: 1800, netAmount: 598200 });
  });
  it('kecil/menengah: 0,7% di atas Rp100.000, dibulatkan setengah ke atas', () => {
    assert.deepEqual(c.computeMdr(100001, kecil), { ratePercent: 0.7, mdrAmount: 700, netAmount: 99301 });
    assert.equal(c.computeMdr(150050, kecil).mdrAmount, 1050); // 1050.35 → 1050
    assert.equal(c.computeMdr(150072, kecil).mdrAmount, 1051); // 1050.504 → 1051
  });
});

describe('aturan pembayaran', () => {
  it('partnerReferenceNo 20 digit, muat di tag 62 (≤25)', () => {
    const ref = c.generatePartnerReferenceNo(new Date('2026-12-08T03:04:05Z'));
    assert.match(ref, /^261208100405\d{8}$/);
  });
  it('wibDate memakai batas hari WIB (BC-38)', () => {
    assert.equal(c.wibDate('2026-12-08T16:59:59Z'), '2026-12-08');
    assert.equal(c.wibDate('2026-12-08T17:00:00Z'), '2026-12-09');
  });
  it('paidWithinValidity (QR-03)', () => {
    const validity = '2026-12-08T10:15:00+07:00';
    assert.equal(c.paidWithinValidity('2026-12-08T10:14:59+07:00', validity), true);
    assert.equal(c.paidWithinValidity('2026-12-08T10:15:01+07:00', validity), false);
  });
});

describe('validasi body notifikasi (QR-05)', () => {
  const base = {
    originalReferenceNo: 'REF1',
    originalPartnerReferenceNo: 'P1',
    latestTransactionStatus: '00',
    amount: { value: '10000.00', currency: 'IDR' },
  };
  const code = (body) => parseNotification(body).error?.body.responseCode;

  it('valid → nominal rupiah bulat', () => {
    assert.equal(parseNotification(base).value.amount, 10000);
    assert.equal(parseNotification({ ...base, amount: { value: '10000.50', currency: 'IDR' } }).value.amount, 10001);
  });
  it('field wajib hilang → 4005202; format salah → 4005201', () => {
    assert.equal(code({ ...base, originalReferenceNo: undefined }), '4005202');
    assert.equal(code({ ...base, amount: { value: '10.000', currency: 'IDR' } }), '4005201');
    assert.equal(code({ ...base, amount: { value: '100.00', currency: 'USD' } }), '4005201');
    assert.equal(code({ ...base, latestTransactionStatus: 'OK' }), '4005201');
  });
  it('QRIS statis wajib additionalInfo.nmid', () => {
    assert.equal(code({ ...base, originalPartnerReferenceNo: '' }), '4005202');
    assert.equal(parseNotification({ ...base, originalPartnerReferenceNo: '', additionalInfo: { nmid: 'ID1' } }).value.isStatic, true);
  });
});

describe('PDF QRIS siap cetak (QR-12)', () => {
  it('menghasilkan PDF valid berisi nama merchant & NMID', () => {
    const pdf = buildStaticQrisPdf({ qrString: buildStaticEmv(MERCHANT), merchantName: 'WARUNG (BUDI)', nmid: MERCHANT.nmid, city: 'JAKARTA' });
    const text = pdf.toString('latin1');
    assert.ok(text.startsWith('%PDF-1.4'));
    assert.ok(text.trimEnd().endsWith('%%EOF'));
    assert.ok(text.includes('WARUNG \\(BUDI\\)'), 'kurung di-escape');
    assert.ok(text.includes(`NMID: ${MERCHANT.nmid}`));
    const startxref = Number(text.match(/startxref\n(\d+)/)[1]);
    assert.equal(text.slice(startxref, startxref + 4), 'xref', 'offset xref benar');
  });
});

describe('pembayaran perlu ditinjau (K1)', () => {
  it('sebab diturunkan dari kalimat yang tersimpan, termasuk data lama', () => {
    for (const [notes, expected] of [
      ['Nominal callback berbeda dengan tagihan (QR-13)', 'AMOUNT_MISMATCH'],
      ['Nominal inquiry berbeda dengan tagihan (QR-13)', 'AMOUNT_MISMATCH'],
      ['Pembayaran kedua untuk QR sekali pakai (BC-16)', 'DOUBLE_PAYMENT'],
      ['Callback setelah masa berlaku QR (QR-03)', 'LATE'],
      ['Dibayar setelah masa berlaku QR (QR-03)', 'LATE'],
      ['Callback untuk transaksi CANCELLED (QR-14)', 'LATE'],
      [null, null],
    ]) assert.equal(c.reviewReasonOf(notes), expected, notes);
  });
  it('catatan dikirim di detail, kecuali NEEDS_REVIEW yang isinya sebab (S23)', () => {
    assert.equal(toPayment({ status: 'SUCCESS', notes: 'Meja 3' }).note, 'Meja 3');
    assert.equal(toPayment({ status: 'SUCCESS' }).note, null);
    assert.equal(toPayment({ status: 'NEEDS_REVIEW', notes: 'Dibayar setelah masa berlaku QR (QR-03)' }).note, null);
  });
  it('sebab & pembayaran asal hanya dikirim untuk NEEDS_REVIEW', () => {
    const row = { id: 'p1', amount: 9000, notes: 'Nominal callback berbeda dengan tagihan (QR-13)', relatedPaymentId: 'p0' };
    for (const map of [toPayment, toPaymentListItem]) {
      const review = map({ ...row, status: 'NEEDS_REVIEW' });
      assert.deepEqual([review.relatedPaymentId, review.reviewReason], ['p0', 'AMOUNT_MISMATCH']);
      const paid = map({ ...row, status: 'SUCCESS' });
      assert.deepEqual([paid.relatedPaymentId, paid.reviewReason], [null, null]);
    }
  });
});
