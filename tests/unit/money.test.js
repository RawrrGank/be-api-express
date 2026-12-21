import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { isValidRupiah, parseSnapAmount, percentOfRupiah, roundRupiah } from '../../src/utils/money.js';

describe('money.roundRupiah (setengah ke atas, BC-15)', () => {
  it('membulatkan ke bawah di bawah 0,5', () => assert.equal(roundRupiah(10.4), 10));
  it('membulatkan ke atas tepat 0,5', () => assert.equal(roundRupiah(10.5), 11));
  it('membulatkan ke atas di atas 0,5', () => assert.equal(roundRupiah(10.6), 11));
  it('bilangan bulat tetap', () => assert.equal(roundRupiah(100), 100));
  it('menolak nilai bukan angka berhingga', () => assert.throws(() => roundRupiah(Infinity)));
});

describe('money.percentOfRupiah (MDR)', () => {
  it('0,7% dari 10.000 = 70', () => assert.equal(percentOfRupiah(10000, 0.7), 70));
  it('0,3% dari 600.000 = 1.800', () => assert.equal(percentOfRupiah(600000, 0.3), 1800));
  it('tepat setengah rupiah dibulatkan ke atas tanpa galat floating point (0,7% × 164.500 = 1.151,5 → 1.152)', () =>
    assert.equal(percentOfRupiah(164500, 0.7), 1152));
});

describe('money.isValidRupiah (BC-37)', () => {
  it('menerima 1', () => assert.equal(isValidRupiah(1), true));
  it('menolak 0', () => assert.equal(isValidRupiah(0), false));
  it('menerima batas maksimum', () => assert.equal(isValidRupiah(10_000_000), true));
  it('menolak di atas maksimum', () => assert.equal(isValidRupiah(10_000_001), false));
  it('menolak pecahan', () => assert.equal(isValidRupiah(1.5), false));
});

describe('money.parseSnapAmount (QR-05)', () => {
  it('parse "10000.00" → 10000', () => assert.equal(parseSnapAmount('10000.00'), 10000));
  it('membulatkan "10000.50" → 10001', () => assert.equal(parseSnapAmount('10000.50'), 10001));
  it('menolak format tidak valid', () => assert.throws(() => parseSnapAmount('abc')));
});
