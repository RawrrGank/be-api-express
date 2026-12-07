import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  addDays,
  earliestFilterDate,
  jakartaEndOfDay,
  jakartaStartOfDay,
  toJakartaIso,
  withinDaysWib,
} from '../../src/utils/datetime.js';

describe('datetime WIB (BC-38)', () => {
  // 2026-12-07T02:00:00Z = 09:00 WIB 7 Des → awal hari WIB = 00:00 WIB 7 Des = 2026-12-06T17:00:00Z
  it('jakartaStartOfDay memulai 00:00 WIB', () =>
    assert.equal(jakartaStartOfDay('2026-12-07T02:00:00Z').toISOString(), '2026-12-06T17:00:00.000Z'));
  it('jakartaEndOfDay = awal hari berikutnya', () =>
    assert.equal(jakartaEndOfDay('2026-12-07T02:00:00Z').toISOString(), '2026-12-07T17:00:00.000Z'));
  it('toJakartaIso memakai offset +07:00', () =>
    assert.equal(toJakartaIso('2026-12-06T17:00:00Z'), '2026-12-07T00:00:00+07:00'));
});

describe('datetime.earliestFilterDate (BC-39, 6 bulan)', () => {
  it('mundur 6 bulan', () =>
    assert.equal(earliestFilterDate('2026-12-07T00:00:00Z').toISOString(), '2026-06-07T00:00:00.000Z'));
});

describe('datetime.withinDaysWib (refund 7 hari, POS-10)', () => {
  const from = '2026-12-01T03:00:00Z'; // 10:00 WIB 1 Des; cutoff = akhir hari 8 Des WIB = 2026-12-08T17:00:00Z
  it('menerima tepat sebelum cutoff', () =>
    assert.equal(withinDaysWib(from, '2026-12-08T16:59:00Z', 7), true));
  it('menolak pada/sesudah cutoff', () =>
    assert.equal(withinDaysWib(from, '2026-12-08T17:00:00Z', 7), false));
  it('addDays menambah hari kalender', () =>
    assert.equal(addDays('2026-12-01T00:00:00Z', 7).toISOString(), '2026-12-08T00:00:00.000Z'));
});
