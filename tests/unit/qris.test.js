import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildStaticEmv, crc16ccitt, tlv } from '../../src/utils/qris.js';

describe('qris.crc16ccitt (QR-01)', () => {
  it('vektor uji standar "123456789" = 29B1', () => assert.equal(crc16ccitt('123456789'), '29B1'));
  it('selalu 4 hex uppercase', () => assert.match(crc16ccitt('x'), /^[0-9A-F]{4}$/));
});

describe('qris.tlv', () => {
  it('menyusun tag+panjang+value', () => assert.equal(tlv('53', '360'), '5303360'));
  it('panjang di-zero-pad', () => assert.equal(tlv('00', '01'), '000201'));
});

describe('qris.buildStaticEmv (EMVCo)', () => {
  const emv = buildStaticEmv({ nmid: 'ID1234567890123', merchantName: 'TOKO BUDI', city: 'JAKARTA', mcc: '5812' });
  it('diawali versi 000201', () => assert.ok(emv.startsWith('000201')));
  it('memuat mata uang IDR (5303360)', () => assert.ok(emv.includes('5303360')));
  it('CRC di 4 char terakhir valid terhadap sisanya', () =>
    assert.equal(crc16ccitt(emv.slice(0, -4)), emv.slice(-4)));
  it('nama dipotong ≤25 char', () => {
    const long = buildStaticEmv({ nmid: 'X', mcc: '0000', merchantName: 'A'.repeat(40), city: 'B'.repeat(30) });
    assert.ok(long.includes(tlv('59', 'A'.repeat(25))));
    assert.ok(long.includes(tlv('60', 'B'.repeat(15))));
  });
});
