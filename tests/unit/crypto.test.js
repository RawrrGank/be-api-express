import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { describe, it } from 'node:test';
import { decrypt, encrypt, keyedHash } from '../../src/utils/crypto.js';

// Kunci uji di-generate runtime (bukan literal) agar tak terdeteksi scan rahasia.
const KEY = randomBytes(32);
const KEY2 = randomBytes(32);

describe('crypto AES-256-GCM (BC-32/35)', () => {
  it('roundtrip encrypt/decrypt', () => {
    const ct = encrypt('3201010101010001', KEY);
    assert.equal(decrypt(ct, KEY), '3201010101010001');
  });
  it('ciphertext berformat v1', () => assert.match(encrypt('x', KEY), /^v1:/));
  it('ciphertext berbeda tiap enkripsi (IV acak)', () => assert.notEqual(encrypt('x', KEY), encrypt('x', KEY)));
  it('decrypt dengan kunci salah gagal', () => assert.throws(() => decrypt(encrypt('rahasia', KEY), KEY2)));
  it('menolak kunci bukan 32 byte', () => assert.throws(() => encrypt('x', 'pendek')));
});

describe('crypto.keyedHash (dedup NIK, BC-35)', () => {
  it('deterministik', () => assert.equal(keyedHash('nik', 'kunci-a'), keyedHash('nik', 'kunci-a')));
  it('kunci berbeda → hash berbeda', () => assert.notEqual(keyedHash('nik', 'kunci-a'), keyedHash('nik', 'kunci-b')));
  it('panjang hex 64', () => assert.equal(keyedHash('nik', 'kunci-a').length, 64));
});
