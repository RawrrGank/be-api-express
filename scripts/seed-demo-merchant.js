// Seeder akun merchant siap uji (setara hasil alur M1 → M2 lengkap) untuk mencoba fitur merchant & QRIS.
//
// Membuat dalam SATU transaksi:
//   - akun OWNER terverifikasi (bisa langsung login)
//   - pengajuan APPROVED + linimasa DRAFT → SUBMITTED → IN_REVIEW → APPROVED (NIK & rekening terenkripsi)
//   - merchant ACTIVE + kode merchant / MID / NMID + QRIS statis (QR-01) + riwayat status
//   - rekening simulasi wondr + akun NASABAH sebagai rekening pencairan merchant (PRD 3.14, ONB-12)
//   - opsional: modul POS aktif + akun kasir (--with-cashier), contoh mutasi pembayaran (--with-payments)
//
// Pemakaian:
//   npm run seed:merchant
//   npm run seed:merchant -- --email budi@contoh.id --password rahasia123 --with-cashier --with-payments
//
// Aman dijalankan ulang: bila email sudah terdaftar, data yang ada hanya ditampilkan (tidak ditimpa).
import { randomInt, randomUUID } from 'node:crypto';
import { parseArgs } from 'node:util';
import { closeOraclePool, initOraclePool, query, withTransaction } from '../src/lib/oracle.js';
import * as authRepo from '../src/modules/auth/auth.repository.js';
import { generateMerchantIdentifiers } from '../src/modules/backoffice/backoffice.service.js';
import * as merchantRepo from '../src/modules/merchant/merchant.repository.js';
import {
  DISPLAY_NAME_QRIS_REGEX,
  REVIEW_ETA_NOTE,
  SYSTEM_ACTOR,
  TURNOVER_BRACKETS,
} from '../src/modules/onboarding/onboarding.constants.js';
import * as appRepo from '../src/modules/onboarding/onboarding.repository.js';
import * as wondrRepo from '../src/modules/wondr/wondr.repository.js';
import { computeMdr, wibDate } from '../src/modules/payments/payments.constants.js';
import * as paymentsRepo from '../src/modules/payments/payments.repository.js';
import { toJakartaIso } from '../src/utils/datetime.js';
import { hashPassword } from '../src/utils/password.js';
import { buildStaticEmv } from '../src/utils/qris.js';
import { accountNoHash, encryptField, maskDigits, nikHash } from '../src/utils/sensitive.js';

const { values: args } = parseArgs({
  options: {
    email: { type: 'string', default: 'demo.merchant@wondr.id' },
    password: { type: 'string', default: 'rahasia123' },
    name: { type: 'string', default: 'Budi Santoso' },
    phone: { type: 'string' },
    business: { type: 'string', default: 'Warung Budi' },
    display: { type: 'string', default: 'WARUNG BUDI' },
    type: { type: 'string', default: 'FNB' },
    city: { type: 'string', default: 'JKT' },
    turnover: { type: 'string', default: '5JT_TO_50JT' },
    'with-cashier': { type: 'boolean', default: false },
    'cashier-password': { type: 'string', default: 'kasir12345' },
    'with-payments': { type: 'boolean', default: false },
    'nasabah-password': { type: 'string', default: 'nasabah123' },
  },
});

const fail = (msg) => {
  console.error(`Seeder gagal: ${msg}`);
  process.exit(1);
};

const PASSWORD_RULE = /^(?=.*[A-Za-z])(?=.*[0-9]).{8,128}$/;
const email = args.email.trim().toLowerCase();
const phone = args.phone ?? `0812${String(randomInt(1e7, 1e8))}`;
if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) fail('--email tidak valid');
if (!PASSWORD_RULE.test(args.password)) fail('--password minimal 8 karakter, berisi huruf dan angka');
if (!/^08[0-9]{8,13}$/.test(phone)) fail('--phone harus diawali 08 (10–15 digit)');
if (!DISPLAY_NAME_QRIS_REGEX.test(args.display)) fail('--display maks 25 karakter: huruf, angka, spasi, titik, koma, tanda hubung');
if (!TURNOVER_BRACKETS[args.turnover]) fail(`--turnover harus salah satu dari: ${Object.keys(TURNOVER_BRACKETS).join(', ')}`);
if (args['with-cashier'] && !PASSWORD_RULE.test(args['cashier-password'])) fail('--cashier-password tidak memenuhi aturan password');
if (!PASSWORD_RULE.test(args['nasabah-password'])) fail('--nasabah-password tidak memenuhi aturan password');

const randomDigits = (n) => Array.from({ length: n }, () => randomInt(10)).join('');

const printSummary = (s) => {
  const rows = [
    ['Login OWNER (email)', s.email],
    ['Password', s.password ?? '(tidak diubah — pakai password saat dibuat)'],
    ['Merchant', `${s.businessName} (${s.status})`],
    ['Kode merchant', s.merchantCode],
    ['MID', s.mid],
    ['NMID', s.nmid],
    ['Modul POS', s.posActive ? 'aktif' : 'tidak aktif'],
  ];
  if (s.cashierUsername) rows.push(['Login kasir (username)', s.cashierUsername], ['Password kasir', s.cashierPassword ?? '(tidak diubah)']);
  if (s.nasabahUsername) {
    rows.push(
      ['Rekening wondr (simulasi)', s.accountNumber],
      ['Login nasabah (username)', s.nasabahUsername],
      ['Password nasabah', s.nasabahPassword],
    );
  }
  if (s.applicationNumber) rows.push(['No. pengajuan', s.applicationNumber]);
  const width = Math.max(...rows.map(([k]) => k.length));
  console.log('');
  for (const [k, v] of rows) console.log(`  ${k.padEnd(width)}  ${v}`);
  console.log('');
  console.log('  Coba: POST /auth/login → GET /merchant, GET /qris/static, GET /qris/static/pdf, POST /qris/dynamic');
  console.log('');
};

await initOraclePool();
try {
  // Idempoten: akun sudah ada → tampilkan saja.
  const existing = await authRepo.findUserByEmail(email);
  if (existing) {
    const merchant = await merchantRepo.findMerchantByOwner(existing.id);
    if (!merchant) fail(`email ${email} sudah dipakai akun tanpa merchant; pakai --email lain`);
    const { rows } = await query("SELECT username FROM users WHERE merchant_id = :m AND role = 'CASHIER' ORDER BY created_at FETCH FIRST 1 ROWS ONLY", {
      m: merchant.id,
    });
    console.log(`Akun ${email} sudah ada; data tidak diubah.`);
    printSummary({ email, ...merchant, cashierUsername: rows[0]?.USERNAME });
    process.exit(0);
  }
  if (await authRepo.findUserByPhone(phone)) fail(`nomor HP ${phone} sudah terdaftar; pakai --phone lain`);

  const [businessType, city] = await Promise.all([appRepo.findBusinessType(args.type), appRepo.findCity(args.city)]);
  if (!businessType) fail(`--type ${args.type} tidak ada di master data (ref_business_types)`);
  if (!city) fail(`--city ${args.city} tidak ada di master data (ref_cities)`);

  const ownerId = randomUUID();
  const applicationId = randomUUID();
  const merchantId = randomUUID();
  const nik = `3171${randomDigits(12)}`;
  const accountNumber = `${randomInt(1, 10)}${randomDigits(9)}`;
  const simAccountId = randomUUID();
  const nasabahId = randomUUID();
  const passwordHash = await hashPassword(args.password);
  const nasabahHash = await hashPassword(args['nasabah-password']);
  const cashierHash = args['with-cashier'] ? await hashPassword(args['cashier-password']) : null;

  const summary = await withTransaction(async (conn) => {
    // 1. Akun OWNER terverifikasi (AUTH-01/02).
    await authRepo.createUser({ id: ownerId, role: 'OWNER', name: args.name, email, phone, passwordHash }, conn);
    await authRepo.markVerified(ownerId, conn);

    // 2. Pengajuan lengkap → APPROVED (ONB-01..06), dicatat sebagai data demo.
    await appRepo.insertDraft({ id: applicationId, ownerUserId: ownerId }, conn);
    await appRepo.updateApplicationData(
      applicationId,
      {
        owner_name: args.name,
        owner_nik_enc: encryptField(nik),
        owner_nik_hash: nikHash(nik),
        owner_address: 'Jl. Merdeka No. 1, Jakarta Pusat',
        business_name: args.business,
        display_name_qris: args.display,
        business_type_code: businessType.code,
        city_code: city.code,
        business_address: 'Jl. Sudirman No. 2, Jakarta Pusat',
        location_lat: -6.2088,
        location_lng: 106.8456,
        monthly_turnover: args.turnover,
        bank_account_enc: encryptField(accountNumber),
        account_holder_name: args.name,
      },
      conn,
    );
    const prefix = `REG-${toJakartaIso(new Date()).slice(0, 10).replaceAll('-', '')}-`;
    const applicationNumber = await appRepo.nextApplicationNumber(prefix, conn);
    const consentsJson = JSON.stringify({
      agreeTerms: true,
      agreeDataPrivacy: true,
      termsVersion: 'v1',
      privacyVersion: 'v1',
      agreedAt: new Date().toISOString(),
    });
    await appRepo.markSubmitted(applicationId, { applicationNumber, consentsJson }, conn);
    await appRepo.markDecided(applicationId, 'APPROVED', conn);
    const history = [
      ['DRAFT', null, ownerId],
      ['SUBMITTED', REVIEW_ETA_NOTE, ownerId],
      ['IN_REVIEW', null, SYSTEM_ACTOR],
      ['APPROVED', 'Data demo dibuat oleh seeder', SYSTEM_ACTOR],
    ];
    for (const [status, note, actor] of history) {
      await appRepo.insertStatusHistory({ id: randomUUID(), applicationId, status, note, actor }, conn);
    }

    // 3. QR-01: merchant ACTIVE + kode/MID/NMID + QRIS statis, tautkan ke OWNER.
    let ids = generateMerchantIdentifiers();
    while (await merchantRepo.identifierTaken(ids, conn)) ids = generateMerchantIdentifiers();

    // 3a. Rekening simulasi wondr pemilik (SIM-01) sebagai rekening pencairan (ONB-12). Password langsung aktif.
    const nasabahUsername = `nsb.${ids.merchantCode}`;
    await wondrRepo.insertNasabahUser({ id: nasabahId, name: args.name, username: nasabahUsername, passwordHash: nasabahHash }, conn);
    await conn.execute('UPDATE users SET must_change_password = 0 WHERE id = :id', { id: nasabahId });
    await wondrRepo.insertAccount(
      {
        id: simAccountId,
        userId: nasabahId,
        accountNoEnc: encryptField(accountNumber),
        accountNoHash: accountNoHash(accountNumber),
        holderName: args.name,
        phone, // HP OWNER = HP terdaftar di rekening (ONB-13)
        nikEnc: encryptField(nik), // data KTP nasabah = data pemilik pengajuan (SIM-01)
        nikHash: nikHash(nik),
        address: 'Jl. Merdeka No. 1, Jakarta Pusat',
        balance: 0,
        createdBy: SYSTEM_ACTOR,
      },
      conn,
    );
    await merchantRepo.insertMerchant(
      {
        id: merchantId,
        ownerUserId: ownerId,
        businessName: args.business,
        displayNameQris: args.display,
        ...ids,
        mcc: businessType.mcc,
        businessTypeCode: businessType.code,
        cityCode: city.code,
        bankAccountEnc: encryptField(accountNumber),
        accountHolderName: args.name,
        scale: TURNOVER_BRACKETS[args.turnover],
        settlementAccountId: simAccountId,
      },
      conn,
    );
    await merchantRepo.insertMerchantStatusHistory(
      { id: randomUUID(), merchantId, status: 'ACTIVE', reason: 'Data demo dibuat oleh seeder', actor: SYSTEM_ACTOR },
      conn,
    );
    await merchantRepo.linkUserToMerchant(ownerId, merchantId, conn);
    await merchantRepo.insertStaticQris(
      {
        id: randomUUID(),
        merchantId,
        qrString: buildStaticEmv({ nmid: ids.nmid, merchantName: args.display, city: city.qrisLabel, mcc: businessType.mcc }),
        nmid: ids.nmid,
        mid: ids.mid,
        mcc: businessType.mcc,
        city: city.qrisLabel,
      },
      conn,
    );

    // 4. Opsional: modul POS + akun kasir (format username kodemerchant.nama, AUTH-05).
    let cashierUsername = null;
    if (args['with-cashier']) {
      cashierUsername = `${ids.merchantCode}.kasir`;
      await conn.execute(`UPDATE merchants SET pos_active = 1 WHERE id = :id`, { id: merchantId });
      await conn.execute(
        `INSERT INTO users (id, merchant_id, role, name, username, password_hash, is_verified, must_change_password)
         VALUES (:id, :merchantId, 'CASHIER', 'Kasir Demo', :username, :hash, 1, 0)`,
        { id: randomUUID(), merchantId, username: cashierUsername, hash: cashierHash },
      );
    }

    // 5. Opsional: contoh mutasi SUCCESS (QRIS statis & Terima Pembayaran), MDR sesuai tarif berlaku.
    let paymentCount = 0;
    if (args['with-payments']) {
      const tariff = await paymentsRepo.findMdrTariff(TURNOVER_BRACKETS[args.turnover], wibDate(), conn);
      const samples = [
        ['STATIC_QRIS', 25000, 'Bank Demo'],
        ['TERIMA_PEMBAYARAN', 48000, 'E-Wallet Demo'],
        ['STATIC_QRIS', 750000, 'Bank Demo'],
      ];
      for (const [source, amount, issuerName] of samples) {
        const mdr = tariff ? computeMdr(amount, tariff) : null;
        await paymentsRepo.insertPayment(
          {
            id: randomUUID(),
            merchantId,
            source,
            method: 'QRIS',
            amount,
            status: 'SUCCESS',
            referenceNo: `DEMO${randomDigits(12)}`,
            issuerName,
            mdrRate: mdr?.ratePercent,
            mdrAmount: mdr?.mdrAmount,
            netAmount: mdr?.netAmount,
            notes: 'Data demo dibuat oleh seeder',
            paidAtIso: new Date().toISOString(),
          },
          conn,
        );
        paymentCount += 1;
      }
    }

    return { ...ids, applicationNumber, cashierUsername, paymentCount, nasabahUsername };
  });

  console.log(`Merchant demo dibuat (NIK ${maskDigits(nik)}, rekening ${maskDigits(accountNumber)}).`);
  if (summary.paymentCount) console.log(`${summary.paymentCount} contoh pembayaran SUCCESS ditambahkan ke mutasi.`);
  printSummary({
    email,
    password: args.password,
    businessName: args.business,
    status: 'ACTIVE',
    merchantCode: summary.merchantCode,
    mid: summary.mid,
    nmid: summary.nmid,
    posActive: args['with-cashier'],
    cashierUsername: summary.cashierUsername,
    cashierPassword: args['with-cashier'] ? args['cashier-password'] : null,
    applicationNumber: summary.applicationNumber,
    accountNumber,
    nasabahUsername: summary.nasabahUsername,
    nasabahPassword: args['nasabah-password'],
  });
} catch (err) {
  console.error('Seeder gagal:', err.message);
  process.exitCode = 1;
} finally {
  await closeOraclePool();
}
