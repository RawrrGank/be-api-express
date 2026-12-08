process.env.NODE_ENV = 'test';
process.env.JWT_ACCESS_SECRET ||= 'test-secret-xyz';

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

const c = await import('../../src/modules/onboarding/onboarding.constants.js');
const { computeSummary } = await import('../../src/modules/onboarding/onboarding.service.js');
const { generateMerchantIdentifiers } = await import('../../src/modules/backoffice/backoffice.service.js');
const { decisionBody, documentReviewBody, listApplicationsQuery } = await import(
  '../../src/modules/backoffice/backoffice.schema.js'
);
const { upsertApplicationBody, submitApplicationBody } = await import('../../src/modules/onboarding/onboarding.schema.js');
const { maskDigits } = await import('../../src/utils/sensitive.js');
const { crc16ccitt } = await import('../../src/utils/qris.js');

describe('state machine pengajuan (BC-06)', () => {
  const allowed = [
    ['DRAFT', 'SUBMITTED'],
    ['SUBMITTED', 'IN_REVIEW'],
    ['IN_REVIEW', 'APPROVED'],
    ['IN_REVIEW', 'NEED_REVISION'],
    ['IN_REVIEW', 'REJECTED'],
    ['NEED_REVISION', 'SUBMITTED'],
    ['NEED_REVISION', 'REJECTED'],
  ];
  for (const [from, to] of allowed) {
    it(`mengizinkan ${from} → ${to}`, () => assert.equal(c.canTransition(from, to), true));
  }
  const denied = [
    ['DRAFT', 'APPROVED'],
    ['DRAFT', 'IN_REVIEW'],
    ['SUBMITTED', 'APPROVED'],
    ['APPROVED', 'REJECTED'],
    ['REJECTED', 'SUBMITTED'],
    ['APPROVED', 'SUBMITTED'],
    ['IN_REVIEW', 'SUBMITTED'],
  ];
  for (const [from, to] of denied) {
    it(`menolak ${from} → ${to}`, () => assert.equal(c.canTransition(from, to), false));
  }
});

describe('sniffDocumentType (ONB-03, magic bytes)', () => {
  it('mengenali JPG, PNG, PDF', () => {
    assert.equal(c.sniffDocumentType(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0])).contentType, 'image/jpeg');
    assert.equal(c.sniffDocumentType(Buffer.from('89504e470d0a1a0a', 'hex')).contentType, 'image/png');
    assert.equal(c.sniffDocumentType(Buffer.from('%PDF-1.7\n')).contentType, 'application/pdf');
  });
  it('menolak berkas lain walau namanya .jpg', () => {
    assert.equal(c.sniffDocumentType(Buffer.from('MZ\x90\x00 executable')), null);
    assert.equal(c.sniffDocumentType(Buffer.from('<svg></svg>')), null);
    assert.equal(c.sniffDocumentType(Buffer.alloc(0)), null);
  });
});

describe('berkas wajib & ringkasan (ONB-03/09, BC-03)', () => {
  const complete = {
    ownerName: 'Budi Santoso',
    ownerNikEnc: 'x',
    ownerAddress: 'Jl. A',
    businessName: 'Warung Budi',
    displayNameQris: 'WARUNG BUDI',
    businessTypeCode: 'FNB',
    cityCode: 'JKT',
    businessAddress: 'Jl. B',
    locationLat: -6.2,
    locationLng: 106.8,
    monthlyTurnover: 'UP_TO_5JT',
    npwp: null,
    nib: null,
    bankAccountEnc: 'y',
    accountHolderName: 'budi  santoso',
  };
  const docs = (types, reviewStatus = 'PENDING') => types.map((type) => ({ type, reviewStatus }));
  const baseDocs = ['KTP', 'SELFIE_KTP', 'STORE_FRONT', 'PRODUCT_PHOTO'];

  it('NPWP/NIB hanya wajib bila nomornya diisi', () => {
    assert.deepEqual(c.requiredDocumentTypes({ npwp: null, nib: null }), baseDocs);
    assert.deepEqual(c.requiredDocumentTypes({ npwp: '123456789012345', nib: '1234567890123' }), [...baseDocs, 'NPWP', 'NIB']);
  });
  it('lengkap → complete true (nama rekening dicocokkan tanpa beda kapital/spasi)', () => {
    assert.deepEqual(computeSummary(complete, docs(baseDocs)), { complete: true, missing: [] });
  });
  it('kosong → semua field & berkas wajib tercantum', () => {
    const { complete: ok, missing } = computeSummary({}, []);
    assert.equal(ok, false);
    assert.ok(missing.some((m) => m.section === 'business' && m.field === 'displayNameQris'));
    assert.ok(missing.some((m) => m.section === 'documents' && m.field === 'KTP'));
    assert.ok(!missing.some((m) => m.field === 'npwp'));
  });
  it('nama rekening beda dengan KTP → tidak lengkap (BC-03)', () => {
    const { missing } = computeSummary({ ...complete, accountHolderName: 'Orang Lain' }, docs(baseDocs));
    assert.deepEqual(missing.map((m) => m.field), ['accountHolderName']);
  });
  it('berkas INVALID harus diunggah ulang', () => {
    const { missing } = computeSummary(complete, [...docs(baseDocs.slice(1)), ...docs(['KTP'], 'INVALID')]);
    assert.deepEqual(missing.map((m) => m.field), ['KTP']);
  });
});

describe('identitas merchant (BC-10)', () => {
  it('kode 4 huruf kecil/angka, MID numerik, NMID ID+13 digit', () => {
    for (let i = 0; i < 50; i += 1) {
      const ids = generateMerchantIdentifiers();
      assert.match(ids.merchantCode, /^[a-z0-9]{4}$/);
      assert.match(ids.mid, /^[0-9]{15}$/);
      assert.match(ids.nmid, /^ID[0-9]{13}$/);
    }
  });
});

describe('masking (BC-32)', () => {
  it('NIK & rekening', () => {
    assert.equal(maskDigits('3201123456780001'), '3201********0001');
    assert.equal(maskDigits('1234567890'), '1234**7890');
    assert.equal(maskDigits('1234'), '****');
    assert.equal(maskDigits(null), null);
  });
});

describe('skema onboarding (ONB-02, BC-11)', () => {
  it('validasi format per field', () => {
    const r = upsertApplicationBody.safeParse({
      owner: { nik: '12345' },
      business: { displayNameQris: 'Warung <script>', npwp: '123', nib: '123', monthlyTurnover: 'BANYAK' },
      bankAccount: { accountNumber: '12-34' },
    });
    const fields = r.error.issues.map((i) => i.path.join('.')).sort();
    assert.deepEqual(fields, [
      'bankAccount.accountNumber',
      'business.displayNameQris',
      'business.monthlyTurnover',
      'business.nib',
      'business.npwp',
      'owner.nik',
    ]);
  });
  it('nama tampilan QRIS maksimal 25 karakter', () => {
    assert.equal(upsertApplicationBody.safeParse({ business: { displayNameQris: 'A'.repeat(25) } }).success, true);
    assert.equal(upsertApplicationBody.safeParse({ business: { displayNameQris: 'A'.repeat(26) } }).success, false);
  });
  it('menolak bagian tak dikenal di akar', () => {
    assert.equal(upsertApplicationBody.safeParse({ status: 'APPROVED' }).success, false);
  });
  it('dua persetujuan wajib true', () => {
    assert.equal(submitApplicationBody.safeParse({ agreeTerms: true, agreeDataPrivacy: true }).success, true);
    const r = submitApplicationBody.safeParse({ agreeTerms: true, agreeDataPrivacy: false });
    assert.deepEqual(r.error.issues.map((i) => i.path[0]), ['agreeDataPrivacy']);
  });
});

describe('skema backoffice', () => {
  it('REJECT wajib rejectionReason; REQUEST_REVISION wajib revisionFields', () => {
    assert.equal(decisionBody.safeParse({ decision: 'REJECT' }).error.issues[0].path[0], 'rejectionReason');
    assert.equal(decisionBody.safeParse({ decision: 'REQUEST_REVISION' }).error.issues[0].path[0], 'revisionFields');
    assert.equal(decisionBody.safeParse({ decision: 'APPROVE' }).data.revisionDeadlineDays, 14);
  });
  it('revisionFields hanya path yang dikenal', () => {
    const ok = decisionBody.safeParse({ decision: 'REQUEST_REVISION', revisionFields: ['owner.nik', 'documents.KTP'] });
    assert.equal(ok.success, true);
    const bad = decisionBody.safeParse({ decision: 'REQUEST_REVISION', revisionFields: ['status'] });
    assert.equal(bad.success, false);
  });
  it('review INVALID wajib catatan', () => {
    assert.equal(documentReviewBody.safeParse({ reviewStatus: 'INVALID' }).success, false);
    assert.equal(documentReviewBody.safeParse({ reviewStatus: 'VALID' }).success, true);
  });
  it('dateTo tidak boleh sebelum dateFrom', () => {
    assert.equal(listApplicationsQuery.safeParse({ dateFrom: '2026-12-08', dateTo: '2026-12-01' }).success, false);
    const q = listApplicationsQuery.parse({ dateFrom: '2026-12-01' });
    assert.deepEqual([q.page, q.size], [1, 20]);
  });
});

describe('QRIS statis CRC', () => {
  it('crc16 terhitung atas payload termasuk "6304"', () => {
    const payload = '000201010211';
    assert.match(crc16ccitt(`${payload}6304`), /^[0-9A-F]{4}$/);
  });
});
