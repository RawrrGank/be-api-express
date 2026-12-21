// Uji unit analytics — resolusi rentang tanggal (BC-38 batas hari WIB, BC-39 maks 6 bulan) dan skema query.
// Tanpa Oracle/Redis.
import { randomBytes } from 'node:crypto';

process.env.NODE_ENV = 'test';
process.env.ENCRYPTION_KEY ||= randomBytes(32).toString('hex');
process.env.HASH_KEY ||= randomBytes(32).toString('hex');

const { default: assert } = await import('node:assert/strict');
const { describe, it } = await import('node:test');
const { DEFAULT_RANGE_DAYS, earliestFilterDateWib, resolveRange } = await import('../../src/modules/analytics/analytics.service.js');
const { revenueQuery } = await import('../../src/modules/analytics/analytics.schema.js');

// 17 Des 2026 18:00 UTC = 18 Des 2026 01:00 WIB → "hari ini" WIB = 2026-12-18
const NOW = new Date('2026-12-17T18:00:00.000Z');

const fieldOf = (fn) => {
  try {
    fn();
  } catch (err) {
    return err.details?.[0]?.field ?? 'thrown';
  }
  return null;
};

describe('analytics resolveRange', () => {
  it('bawaan: N hari kalender WIB berakhir hari ini (termasuk hari ini)', () => {
    const r = resolveRange({}, 7, NOW);
    assert.equal(r.dateTo, '2026-12-18');
    assert.equal(r.dateFrom, '2026-12-12');
    assert.equal(r.fromIso, '2026-12-11T17:00:00.000Z');
    assert.equal(r.toIso, '2026-12-18T17:00:00.000Z');
  });

  it('rentang bawaan per endpoint: 7 hari (revenue daily, busy-hours), 30 hari (by-source, by-outlet)', () => {
    assert.deepEqual(DEFAULT_RANGE_DAYS, { revenueDaily: 7, busyHours: 7, bySource: 30, byOutlet: 30 });
    assert.equal(resolveRange({}, DEFAULT_RANGE_DAYS.bySource, NOW).dateFrom, '2026-11-19');
  });

  it('eksplisit: inklusif dengan batas hari WIB', () => {
    const r = resolveRange({ dateFrom: '2026-11-01', dateTo: '2026-11-30' }, 7, NOW);
    assert.equal(r.fromIso, '2026-10-31T17:00:00.000Z');
    assert.equal(r.toIso, '2026-11-30T17:00:00.000Z');
  });

  it('hanya dateTo: dateFrom = dateTo − (N−1)', () => {
    assert.equal(resolveRange({ dateTo: '2026-12-10' }, 7, NOW).dateFrom, '2026-12-04');
  });

  it('menolak dateTo masa depan, dateFrom > dateTo, dan lebih dari 6 bulan ke belakang', () => {
    assert.equal(fieldOf(() => resolveRange({ dateTo: '2026-12-19' }, 7, NOW)), 'dateTo');
    assert.equal(fieldOf(() => resolveRange({ dateFrom: '2026-12-18', dateTo: '2026-12-17' }, 7, NOW)), 'dateTo');
    assert.equal(fieldOf(() => resolveRange({ dateFrom: '2026-12-18' }, 7, NOW)), null, 'hari ini saja boleh');
    assert.equal(fieldOf(() => resolveRange({ dateFrom: '2026-06-18' }, 7, NOW)), null, 'tepat 6 bulan (tanggal WIB) boleh');
    assert.equal(fieldOf(() => resolveRange({ dateFrom: '2026-06-17' }, 7, NOW)), 'dateFrom');
  });
});

describe('analytics earliestFilterDateWib (BC-39)', () => {
  it('mundur 6 bulan kalender dari tanggal WIB', () => {
    assert.equal(earliestFilterDateWib('2026-12-21'), '2026-06-21');
    assert.equal(earliestFilterDateWib('2026-03-15'), '2025-09-15', 'lintas tahun');
  });

  it('akhir bulan dipotong, tidak meluap ke bulan berikutnya', () => {
    assert.equal(earliestFilterDateWib('2026-08-31'), '2026-02-28');
    assert.equal(earliestFilterDateWib('2028-08-31'), '2028-02-29', 'tahun kabisat');
    assert.equal(earliestFilterDateWib('2026-12-31'), '2026-06-30');
  });

  it('bulan tertua di pemilih web (bulan berjalan − 5) selalu lolos di akhir bulan', () => {
    const now = new Date('2026-08-31T05:00:00.000Z'); // 31 Agu 12:00 WIB
    assert.doesNotThrow(() => resolveRange({ dateFrom: '2026-03-01', dateTo: '2026-03-31' }, 7, now));
  });
});

describe('analytics schema', () => {
  it('revenueQuery menerima dateFrom/dateTo/outletId dan menolak urutan terbalik', () => {
    assert.ok(revenueQuery.safeParse({ dateFrom: '2026-12-01', dateTo: '2026-12-15' }).success);
    assert.ok(!revenueQuery.safeParse({ dateFrom: '2026-12-15', dateTo: '2026-12-01' }).success);
    assert.ok(!revenueQuery.safeParse({ dateFrom: '15-12-2026' }).success);
  });
});
