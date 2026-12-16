// Uji unit PRD 3.14 — aturan murni settlement, template email, payload Brevo, skema rekening simulasi,
// dan parser migrasi (blok PL/SQL). Tanpa Oracle/Redis.
import { randomBytes } from 'node:crypto';

process.env.NODE_ENV = 'test';
process.env.ENCRYPTION_KEY ||= randomBytes(32).toString('hex');
process.env.HASH_KEY ||= randomBytes(32).toString('hex');
process.env.MAIL_FROM_EMAIL = 'noreply@wondr.test';
process.env.MAIL_FROM_NAME = 'wondr Merchant';

const { default: assert } = await import('node:assert/strict');
const { describe, it } = await import('node:test');
const { formatWindows, isSettlementDue, latestWindowAt, nextWindowAt, parseWindows, summarizePayments } = await import(
  '../../src/modules/settlement/settlement.constants.js'
);
const { buildSettlementEmail } = await import('../../src/modules/settlement/settlement.mail.js');
const { runSettlementBody, listMySettlementsQuery } = await import('../../src/modules/settlement/settlement.schema.js');
const wondrSchema = await import('../../src/modules/wondr/wondr.schema.js');
const { generateAccountNumber } = await import('../../src/modules/wondr/wondr.service.js');
const { maskHolderName } = await import('../../src/modules/wondr/wondr.mapper.js');
const { buildBrevoPayload, sendMail, takeMails } = await import('../../src/lib/mailer.js');
const { accountNoHash, nikHash } = await import('../../src/utils/sensitive.js');
const { parseMigration } = await import('../../scripts/migrate.js');

describe('settlement.summarizePayments (STL-02, QR-08)', () => {
  it('bruto = Σ nominal, MDR = Σ MDR, bersih = bruto − MDR', () => {
    const t = summarizePayments([
      { amount: 25_000, mdrAmount: 0 },
      { amount: 750_000, mdrAmount: 2_250 },
      { amount: 48_000, mdrAmount: 0 },
    ]);
    assert.deepEqual(t, { count: 3, gross: 823_000, mdr: 2_250, net: 820_750 });
  });

  it('MDR null (tarif tidak ada) dihitung 0; daftar kosong → semua 0', () => {
    assert.deepEqual(summarizePayments([{ amount: 10_000, mdrAmount: null }]), { count: 1, gross: 10_000, mdr: 0, net: 10_000 });
    assert.deepEqual(summarizePayments([]), { count: 0, gross: 0, mdr: 0, net: 0 });
  });
});

describe('settlement — jadwal 5x sehari WIB (STL-01)', () => {
  const windows = parseWindows('08:00,11:00,14:00,17:00,20:00');
  // 12:30 WIB 15 Des = 05:30Z
  const noon = new Date('2026-12-15T05:30:00Z');

  it('parseWindows: menit WIB urut & unik; format salah → galat; formatWindows kebalikannya', () => {
    assert.deepEqual(windows, [480, 660, 840, 1020, 1200]);
    assert.deepEqual(parseWindows('20:00, 08:00,08:00'), [480, 1200]);
    assert.throws(() => parseWindows('25:00'));
    assert.throws(() => parseWindows('8'));
    assert.deepEqual(formatWindows(windows), ['08:00', '11:00', '14:00', '17:00', '20:00']);
  });

  it('latestWindowAt / nextWindowAt di siang hari: 11:00 & 14:00 WIB hari yang sama', () => {
    assert.equal(latestWindowAt(noon, windows).toISOString(), '2026-12-15T04:00:00.000Z');
    assert.equal(nextWindowAt(noon, windows).toISOString(), '2026-12-15T07:00:00.000Z');
  });

  it('pagi sebelum 08:00 WIB → jadwal terakhir 20:00 WIB kemarin; malam setelah 20:00 → berikutnya 08:00 besok', () => {
    const early = new Date('2026-12-15T00:30:00Z'); // 07:30 WIB
    assert.equal(latestWindowAt(early, windows).toISOString(), '2026-12-14T13:00:00.000Z');
    assert.equal(nextWindowAt(early, windows).toISOString(), '2026-12-15T01:00:00.000Z');
    const late = new Date('2026-12-15T14:00:00Z'); // 21:00 WIB
    assert.equal(nextWindowAt(late, windows).toISOString(), '2026-12-16T01:00:00.000Z');
  });

  it('tepat di jam jadwal → jadwal itu dianggap sudah lewat', () => {
    const at = new Date('2026-12-15T04:00:00Z'); // 11:00 WIB
    assert.equal(latestWindowAt(at, windows).toISOString(), at.toISOString());
    assert.equal(nextWindowAt(at, windows).toISOString(), '2026-12-15T07:00:00.000Z');
  });

  it('isSettlementDue: jangkar sebelum jadwal terakhir → jatuh tempo; sesudahnya (mis. run manual) → belum', () => {
    assert.equal(isSettlementDue({ lastRunAt: '2026-12-15T03:59:59Z', now: noon, windows }), true);
    assert.equal(isSettlementDue({ lastRunAt: '2026-12-15T04:00:00Z', now: noon, windows }), false);
    assert.equal(isSettlementDue({ lastRunAt: '2026-12-15T05:00:00Z', now: noon, windows }), false);
  });

  it('tanpa run → pakai waktu aktif; tanpa jangkar sama sekali → jatuh tempo', () => {
    assert.equal(isSettlementDue({ lastRunAt: null, activatedAt: '2026-12-15T02:00:00Z', now: noon, windows }), true);
    assert.equal(isSettlementDue({ lastRunAt: null, activatedAt: '2026-12-15T05:00:00Z', now: noon, windows }), false);
    assert.equal(isSettlementDue({ now: noon, windows }), true);
  });
});

describe('settlement.buildSettlementEmail (NOTIF-06)', () => {
  const data = {
    ownerName: 'Budi <Santoso>',
    businessName: 'Warung Budi',
    accountNumber: '1234567890',
    accountHolderName: 'Budi Santoso',
    periodStart: '2026-12-10T00:00:00.000Z',
    periodEnd: '2026-12-15T00:00:00.000Z',
    settledAt: '2026-12-15T00:00:00.000Z',
    count: 3,
    gross: 823_000,
    mdr: 2_250,
    net: 820_750,
  };

  it('memuat periode, jumlah, bruto, MDR, bersih, rekening TERMASKING (BC-46)', () => {
    const { subject, text, html } = buildSettlementEmail(data);
    assert.match(subject, /Rp820\.750/);
    assert.match(text, /3 transaksi QRIS/);
    assert.match(text, /Rp823\.000/);
    assert.match(text, /Rp2\.250/);
    assert.match(text, /1234\*\*7890/);
    assert.ok(!text.includes('1234567890') && !html.includes('1234567890'), 'nomor rekening utuh tidak boleh muncul');
    assert.match(text, /WIB/);
  });

  it('nilai dari data di-escape di HTML', () => {
    const { html } = buildSettlementEmail(data);
    assert.ok(html.includes('Budi &lt;Santoso&gt;'));
    assert.ok(!html.includes('<Santoso>'));
  });
});

describe('mailer Brevo', () => {
  it('payload API Brevo: sender dari env, penerima bernama, teks & HTML', () => {
    const payload = buildBrevoPayload({ to: 'a@b.id', toName: 'Budi', subject: 'S', text: 'T', html: '<p>H</p>' });
    assert.deepEqual(payload, {
      sender: { name: 'wondr Merchant', email: 'noreply@wondr.test' },
      to: [{ email: 'a@b.id', name: 'Budi' }],
      subject: 'S',
      textContent: 'T',
      htmlContent: '<p>H</p>',
    });
    assert.deepEqual(buildBrevoPayload({ to: 'a@b.id', subject: 'S', text: 'T' }).to, [{ email: 'a@b.id' }]);
  });

  it('NODE_ENV=test: email masuk outbox, tidak memanggil Brevo', async () => {
    await sendMail({ to: 'outbox@test.local', subject: 'Halo', text: 'isi', html: '<b>isi</b>' });
    const [mail] = takeMails('outbox@test.local');
    assert.equal(mail.subject, 'Halo');
    assert.equal(mail.html, '<b>isi</b>');
  });
});

describe('rekening simulasi — skema & util (SIM-01/03, BC-46)', () => {
  it('generateAccountNumber: 10 digit, digit pertama bukan 0', () => {
    for (let i = 0; i < 50; i += 1) assert.match(generateAccountNumber(), /^[1-9][0-9]{9}$/);
  });

  it('hash rekening deterministik & terpisah domain dari hash NIK', () => {
    assert.equal(accountNoHash('1234567890'), accountNoHash('1234567890'));
    assert.notEqual(accountNoHash('1234567890'), nikHash('1234567890'));
  });

  it('createSimAccountBody: username dinormalisasi huruf kecil, saldo awal default 0', () => {
    const r = wondrSchema.createSimAccountBody.safeParse({
      name: 'Budi',
      username: 'Budi.Santoso',
      password: 'rahasia123',
      nik: '3201234567890001', address: 'Jl. Merdeka 1',
    });
    assert.equal(r.success, true);
    assert.equal(r.data.username, 'budi.santoso');
    assert.equal(r.data.initialBalance, 0);
  });

  it('createSimAccountBody menolak: nomor ≠ 10 digit, saldo negatif/desimal, password lemah, field asing', () => {
    const base = { name: 'Budi', username: 'budi', password: 'rahasia123', nik: '3201234567890001', address: 'Jl. Merdeka 1' };
    const bad = [
      { name: 'Budi', username: 'budi', password: 'rahasia123' }, // tanpa data KTP (SIM-01)
      { ...base, nik: '123' },
      { ...base, nik: '320123456789000A' },
      { ...base, address: '  ' },
      { ...base, accountNumber: '12345' },
      { ...base, initialBalance: -1 },
      { ...base, initialBalance: 10.5 },
      { ...base, password: 'pendek' },
      { ...base, username: 'a b' },
      { ...base, role: 'SUPER_ADMIN' },
    ];
    for (const body of bad) assert.equal(wondrSchema.createSimAccountBody.safeParse(body).success, false, JSON.stringify(body));
  });

  it('updateSimAccountBody hanya mengubah status rekening; profil dikelola di endpoint nasabah', () => {
    assert.equal(wondrSchema.updateSimAccountBody.safeParse({}).success, false);
    assert.equal(wondrSchema.updateSimAccountBody.safeParse({ status: 'CLOSED' }).success, false);
    assert.equal(wondrSchema.updateSimAccountBody.safeParse({ status: 'INACTIVE' }).success, true);
    assert.equal(wondrSchema.updateSimAccountBody.safeParse({ status: 'ACTIVE', nik: '3201234567890001' }).success, false);
  });

  it('runSettlementBody: merchantId opsional UUID; listMySettlementsQuery menolak dateTo < dateFrom', () => {
    assert.equal(runSettlementBody.safeParse({}).success, true);
    assert.equal(runSettlementBody.safeParse({ merchantId: 'bukan-uuid' }).success, false);
    assert.equal(listMySettlementsQuery.safeParse({ dateFrom: '2026-12-10', dateTo: '2026-12-01' }).success, false);
  });
});

describe('cek rekening pra-registrasi (ONB-13)', () => {
  it('maskHolderName: 2 huruf awal per kata, sisanya *', () => {
    assert.equal(maskHolderName('Rina Lestari'), 'RI** LE*****');
    assert.equal(maskHolderName('  budi   a '), 'BU** A*');
  });
  it('checkBankAccountBody & phone di createSimAccountBody memakai aturan HP 08…', () => {
    assert.equal(wondrSchema.checkBankAccountBody.safeParse({ accountNumber: '1234567890', phone: '081234567890' }).success, true);
    assert.equal(wondrSchema.checkBankAccountBody.safeParse({ accountNumber: '1234567890', phone: '6281234567890' }).success, false);
    assert.equal(wondrSchema.checkBankAccountBody.safeParse({ accountNumber: '1234567890' }).success, false);
    const base = { name: 'Budi', username: 'budi', password: 'rahasia123', nik: '3201234567890001', address: 'Jl. Merdeka 1' };
    assert.equal(wondrSchema.createSimAccountBody.safeParse({ ...base, phone: '081234567890' }).success, true);
    assert.equal(wondrSchema.createSimAccountBody.safeParse({ ...base, phone: '12' }).success, false);
    assert.equal(wondrSchema.nasabahUpdateBody.safeParse({ phone: '081234567890' }).success, true);
    assert.equal(wondrSchema.nasabahUpdateBody.safeParse({ phone: '12' }).success, false);
    assert.equal(wondrSchema.updateSimAccountBody.safeParse({ status: 'ACTIVE', phone: '081234567890' }).success, false);
  });
});

describe('scripts/migrate.parseMigration (blok PL/SQL)', () => {
  it('file lama tanpa "/": dipecah per ";" seperti sebelumnya, komentar dibuang', () => {
    const { up, down } = parseMigration('-- migrate:up\n-- komentar\nCREATE TABLE a (x NUMBER);\nCREATE INDEX i ON a (x);\n-- migrate:down\nDROP TABLE a;\n');
    assert.deepEqual(up, ['CREATE TABLE a (x NUMBER)', 'CREATE INDEX i ON a (x)']);
    assert.deepEqual(down, ['DROP TABLE a']);
  });

  it('blok BEGIN…END; ditutup "/" dieksekusi utuh; statement biasa setelahnya tetap dipecah', () => {
    const sql = `-- migrate:up
BEGIN
  FOR c IN (SELECT 1 FROM dual) LOOP
    NULL;
  END LOOP;
END;
/
ALTER TABLE t ADD (y NUMBER);
CREATE INDEX j ON t (y);
-- migrate:down
DROP INDEX j;
`;
    const { up } = parseMigration(sql);
    assert.equal(up.length, 3);
    assert.match(up[0], /^BEGIN[\s\S]*END;$/);
    assert.deepEqual(up.slice(1), ['ALTER TABLE t ADD (y NUMBER)', 'CREATE INDEX j ON t (y)']);
  });
});
