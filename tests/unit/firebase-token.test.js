// Uji unit Firebase custom token (POS-20). Kunci RSA dibuat saat uji berjalan; tidak ada kunci yang di-commit.
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { afterEach, describe, it } from 'node:test';
import jwt from 'jsonwebtoken';

process.env.NODE_ENV = 'test';
const { env } = await import('../../src/config/env.js');
const { createNoteToken, isFirebaseConfigured, parseServiceAccount } = await import('../../src/lib/firebase-token.js');

const { publicKey, privateKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});
const EMAIL = 'uji@contoh.iam.gserviceaccount.com';
const b64 = (value) => Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)).toString('base64');
const valid = b64({ client_email: EMAIL, private_key: privateKey });

describe('Firebase custom token (unit)', () => {
  afterEach(() => {
    env.firebase.serviceAccountB64 = undefined;
  });

  it('tanda tangan valid & isi token sesuai format Firebase', () => {
    env.firebase.serviceAccountB64 = valid;
    const before = Date.now();
    const { token, expiresAt } = createNoteToken({ userId: 'user-1', outletId: 'outlet-1' });
    const after = Date.now();

    const { header, payload } = jwt.verify(token, publicKey, { algorithms: ['RS256'], complete: true });
    assert.deepEqual(header, { alg: 'RS256', typ: 'JWT' });
    assert.ok(expiresAt >= before + 300_000 && expiresAt <= after + 300_000, 'expiresAt = sekarang + 5 menit, milidetik');
    const iat = Math.floor((expiresAt - 300_000) / 1000);
    assert.deepEqual(payload, {
      iss: EMAIL,
      sub: EMAIL,
      aud: 'https://identitytoolkit.googleapis.com/google.identity.identitytoolkit.v1.IdentityToolkit',
      iat,
      exp: iat + 300,
      uid: 'user-1',
      claims: { noteOutletId: 'outlet-1', noteAccessUntil: expiresAt },
    });
  });

  it('kredensial kosong/rusak → null, tidak melempar & tidak mencetak isinya', (t) => {
    const logs = ['log', 'info', 'warn', 'error'].map((m) => t.mock.method(console, m, () => {}));
    const broken = {
      kosong: undefined,
      'bukan base64': '%%%bukan-base64%%%',
      'JSON rusak': b64('{"client_email": rahasia'),
      'JSON null': b64('null'),
      'tanpa private_key': b64({ client_email: EMAIL }),
      'tanpa client_email': b64({ private_key: privateKey }),
      'private_key rusak': b64({ client_email: EMAIL, private_key: 'bukan PEM' }),
    };
    for (const [label, value] of Object.entries(broken)) {
      assert.equal(parseServiceAccount(value), null, label);
      env.firebase.serviceAccountB64 = value;
      assert.equal(isFirebaseConfigured(), false, label);
    }
    for (const log of logs) assert.equal(log.mock.callCount(), 0);
  });
});
