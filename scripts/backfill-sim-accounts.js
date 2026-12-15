// Backfill rekening simulasi wondr untuk merchant yang dibuat SEBELUM PRD 3.14 (belum punya settlement_account_id).
//
// Untuk setiap merchant tanpa rekening pencairan simulasi:
//   - nomor rekening merchant (bank_account_enc) sudah terdaftar di sim_accounts, aktif, & belum dipakai → ditautkan;
//   - belum terdaftar → dibuat akun NASABAH + rekening simulasi (nama = account_holder_name), lalu ditautkan.
//     Password acak dicetak SEKALI di output (wajib diganti saat login pertama).
// Tanpa rekening pencairan, settlement merchant tersebut tercatat FAILED (STL-03).
//
// Pemakaian:
//   npm run sim:backfill              # dry-run: hanya menampilkan rencana
//   npm run sim:backfill -- --apply   # jalankan
import { randomBytes, randomUUID } from 'node:crypto';
import { parseArgs } from 'node:util';
import { closeOraclePool, initOraclePool, query, withTransaction } from '../src/lib/oracle.js';
import * as wondrRepo from '../src/modules/wondr/wondr.repository.js';
import { hashPassword } from '../src/utils/password.js';
import { accountNoHash, decryptField, maskDigits } from '../src/utils/sensitive.js';

const { values: args } = parseArgs({ options: { apply: { type: 'boolean', default: false } } });

const randomPassword = () => `${randomBytes(4).toString('hex')}A1`;

await initOraclePool();
try {
  const { rows } = await query(
    `SELECT m.id, m.merchant_code, m.business_name, m.bank_account_enc, m.account_holder_name, u.phone AS owner_phone
     FROM merchants m LEFT JOIN users u ON u.id = m.owner_user_id
     WHERE m.settlement_account_id IS NULL ORDER BY m.created_at`,
  );
  if (!rows.length) {
    console.log('Semua merchant sudah punya rekening pencairan simulasi. Tidak ada yang dikerjakan.');
  } else {
    console.log(`${rows.length} merchant tanpa rekening pencairan simulasi${args.apply ? '' : ' (dry-run; tambah --apply)'}:\n`);
  }

  for (const m of rows) {
    const label = `${m.BUSINESS_NAME} (${m.MERCHANT_CODE ?? m.ID})`;
    if (!m.BANK_ACCOUNT_ENC || !m.ACCOUNT_HOLDER_NAME) {
      console.log(`  - ${label}: LEWATI — data rekening merchant kosong`);
      continue;
    }
    const accountNumber = decryptField(m.BANK_ACCOUNT_ENC);
    const existing = await wondrRepo.findAccountByHash(accountNoHash(accountNumber));
    if (existing && (existing.merchantId || existing.status !== 'ACTIVE')) {
      console.log(`  - ${label}: LEWATI — rekening ${maskDigits(accountNumber)} sudah dipakai merchant lain / nonaktif`);
      continue;
    }
    if (!args.apply) {
      console.log(`  - ${label}: ${existing ? 'tautkan ke' : 'buat'} rekening ${maskDigits(accountNumber)} a.n. ${m.ACCOUNT_HOLDER_NAME}`);
      continue;
    }

    const password = existing ? null : randomPassword();
    const username = existing?.username ?? `nsb.${(m.MERCHANT_CODE ?? m.ID.slice(0, 8)).toLowerCase()}`;
    await withTransaction(async (conn) => {
      let accountId = existing?.id;
      if (!accountId) {
        const userId = randomUUID();
        accountId = randomUUID();
        await wondrRepo.insertNasabahUser(
          { id: userId, name: m.ACCOUNT_HOLDER_NAME, username, passwordHash: await hashPassword(password) },
          conn,
        );
        await wondrRepo.insertAccount(
          {
            id: accountId,
            userId,
            accountNoEnc: m.BANK_ACCOUNT_ENC,
            accountNoHash: accountNoHash(accountNumber),
            holderName: m.ACCOUNT_HOLDER_NAME,
            phone: m.OWNER_PHONE ?? null, // HP OWNER sebagai HP terdaftar di rekening (ONB-13)
            balance: 0,
            createdBy: 'SYSTEM',
          },
          conn,
        );
      }
      await conn.execute('UPDATE merchants SET settlement_account_id = :accountId WHERE id = :id', {
        accountId,
        id: m.ID,
      });
    });
    console.log(
      `  - ${label}: ${existing ? 'DITAUTKAN' : 'DIBUAT'} rekening ${maskDigits(accountNumber)} — login nasabah ${username}` +
        (password ? ` / password awal ${password}` : ''),
    );
  }
} catch (err) {
  console.error('Backfill gagal:', err.message);
  process.exitCode = 1;
} finally {
  await closeOraclePool();
}
