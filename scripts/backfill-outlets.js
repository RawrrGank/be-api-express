// Backfill M9: buat outlet utama bagi merchant lama dan tautkan data historis tanpa mengubah QR tercetak.
//
// Pemakaian:
//   npm run outlet:backfill              # dry-run
//   npm run outlet:backfill -- --apply   # terapkan dalam satu transaksi
import { randomUUID } from 'node:crypto';
import { parseArgs } from 'node:util';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { closeOraclePool, initOraclePool, query, withTransaction } from '../src/lib/oracle.js';

const CANDIDATES_SQL = `
  SELECT m.id, m.merchant_code, m.business_name, m.display_name_qris, m.city_code AS merchant_city_code,
         m.mid, m.settlement_account_id, m.settlement_last_run_at,
         ap.id AS application_id, ap.business_address, ap.city_code AS application_city_code,
         ap.location_lat, ap.location_lng,
         (SELECT COUNT(*) FROM qris_static q WHERE q.merchant_id = m.id) AS static_qris_count,
         (SELECT MAX(q.nmid) FROM qris_static q WHERE q.merchant_id = m.id) AS static_nmid
    FROM merchants m
    LEFT JOIN applications ap ON ap.id = (
      SELECT MAX(a2.id) KEEP (DENSE_RANK LAST ORDER BY a2.decided_at)
        FROM applications a2
       WHERE a2.owner_user_id = m.owner_user_id AND a2.status = 'APPROVED'
    )
   WHERE m.status IN ('ACTIVE','SUSPENDED')
     AND NOT EXISTS (SELECT 1 FROM outlets o WHERE o.merchant_id = m.id)`;

const lockCandidatesSql = (merchantId) => `
  SELECT m.id
    FROM merchants m
   WHERE m.status IN ('ACTIVE','SUSPENDED')
     AND NOT EXISTS (SELECT 1 FROM outlets o WHERE o.merchant_id = m.id)
     ${merchantId ? 'AND m.id = :merchantId' : ''}
   FOR UPDATE`;

const bytes = (value) => Buffer.byteLength(value ?? '', 'utf8');

export const planOutletBackfill = (row) => {
  const issues = [];
  const merchantCode = row.MERCHANT_CODE;
  const outletName = row.BUSINESS_NAME;
  const nmid = row.STATIC_NMID;
  const cityCode = row.APPLICATION_CITY_CODE ?? row.MERCHANT_CITY_CODE ?? null;

  if (!merchantCode) issues.push('kode merchant kosong');
  if (!outletName) issues.push('nama usaha kosong');
  else if (bytes(outletName) > 40) issues.push('nama usaha melebihi batas 40 byte untuk nama outlet');
  if (Number(row.STATIC_QRIS_COUNT) !== 1) issues.push('harus memiliki tepat satu QRIS statis lama');
  if (!nmid) issues.push('NMID QRIS statis lama kosong');
  if (!row.APPLICATION_ID) issues.push('pengajuan APPROVED tidak ditemukan');

  return {
    merchantId: row.ID,
    merchantLabel: `${outletName ?? '(tanpa nama)'} (${merchantCode ?? row.ID})`,
    outletId: randomUUID(),
    code: merchantCode ? `${merchantCode}-01` : null,
    name: outletName,
    displayNameQris: row.DISPLAY_NAME_QRIS,
    address: row.BUSINESS_ADDRESS ?? null,
    cityCode,
    latitude: row.LOCATION_LAT ?? null,
    longitude: row.LOCATION_LNG ?? null,
    nmid,
    mid: row.MID,
    settlementAccountId: row.SETTLEMENT_ACCOUNT_ID ?? null,
    settlementLastRunAt: row.SETTLEMENT_LAST_RUN_AT ?? null,
    issues,
  };
};

const applyCandidate = async (conn, candidate) => {
  await conn.execute(
    `INSERT INTO outlets
       (id, merchant_id, code, name, display_name_qris, address, city_code, latitude, longitude, nmid,
        settlement_account_id, status, is_primary, settlement_last_run_at)
     VALUES
       (:id, :merchantId, :code, :name, :displayNameQris, :address, :cityCode, :latitude, :longitude, :nmid,
        :settlementAccountId, 'ACTIVE', 1, :settlementLastRunAt)`,
    {
      id: candidate.outletId,
      merchantId: candidate.merchantId,
      code: candidate.code,
      name: candidate.name,
      displayNameQris: candidate.displayNameQris,
      address: candidate.address,
      cityCode: candidate.cityCode,
      latitude: candidate.latitude,
      longitude: candidate.longitude,
      nmid: candidate.nmid,
      settlementAccountId: candidate.settlementAccountId,
      settlementLastRunAt: candidate.settlementLastRunAt,
    },
  );

  const binds = { outletId: candidate.outletId, merchantId: candidate.merchantId };
  // Katalog per outlet (PRD-11): kategori & produk legacy ikut ditautkan ke outlet utama.
  for (const table of ['qris_static', 'payments', 'orders', 'settlements', 'stock_history', 'categories', 'products']) {
    await conn.execute(`UPDATE ${table} SET outlet_id = :outletId WHERE merchant_id = :merchantId AND outlet_id IS NULL`, binds);
  }
  await conn.execute(
    `UPDATE users SET outlet_id = :outletId
      WHERE merchant_id = :merchantId AND role = 'CASHIER' AND outlet_id IS NULL`,
    binds,
  );
  // Stok per outlet: stok lama (products.stock_current, deprecated) masuk ke outlet utama.
  await conn.execute(
    `INSERT INTO outlet_product_stock (id, merchant_id, outlet_id, product_id, stock_current)
     SELECT LOWER(REGEXP_REPLACE(RAWTOHEX(SYS_GUID()), '^(.{8})(.{4})(.{4})(.{4})(.{12})$', '\\1-\\2-\\3-\\4-\\5')),
            p.merchant_id, :outletId, p.id, p.stock_current
       FROM products p
      WHERE p.merchant_id = :merchantId AND p.unlimited_stock = 0 AND p.stock_current > 0
        AND NOT EXISTS (SELECT 1 FROM outlet_product_stock s WHERE s.outlet_id = :outletId AND s.product_id = p.id)`,
    binds,
  );
};

const summarize = (candidates, apply, log) => {
  for (const candidate of candidates) {
    const state = candidate.issues.length ? `BLOKIR — ${candidate.issues.join('; ')}` : apply ? 'SIAP DITERAPKAN' : 'SIAP';
    log(`  - ${candidate.merchantLabel}: outlet ${candidate.code ?? '(kode belum tersedia)'} — ${state}`);
  }
  if (!candidates.length) log('Tidak ada merchant lama yang perlu di-backfill.');
  else if (!apply) log('\nDry-run: tidak ada data yang diubah. Tambahkan --apply untuk menerapkan.');
};

const collectCandidates = async (execute, merchantId) => {
  const sql = `${CANDIDATES_SQL}${merchantId ? ' AND m.id = :merchantId' : ''} ORDER BY m.created_at, m.id`;
  const binds = merchantId ? { merchantId } : {};
  const { rows } = await execute(sql, binds);
  return rows.map(planOutletBackfill);
};

export const backfillOutlets = async ({ apply = false, log = console.log, merchantId } = {}) => {
  let candidates;
  if (apply) {
    candidates = await withTransaction(async (conn) => {
      const binds = merchantId ? { merchantId } : {};
      await conn.execute(lockCandidatesSql(merchantId), binds);
      const plans = await collectCandidates((sql, sqlBinds) => conn.execute(sql, sqlBinds), merchantId);
      const blocked = plans.filter((item) => item.issues.length);
      if (blocked.length) {
        summarize(plans, true, log);
        throw new Error(`Backfill dibatalkan: ${blocked.length} merchant perlu diperiksa sebelum diterapkan.`);
      }
      for (const candidate of plans) await applyCandidate(conn, candidate);
      return plans;
    });
  } else {
    candidates = await collectCandidates((sql, binds) => query(sql, binds), merchantId);
  }
  summarize(candidates, apply, log);
  if (apply && candidates.length) log(`\n${candidates.length} outlet utama berhasil dibuat dan data historis ditautkan.`);
  return { candidates: candidates.length, blocked: candidates.filter((item) => item.issues.length).length, applied: apply };
};

const main = async () => {
  const { values } = parseArgs({ options: { apply: { type: 'boolean', default: false } } });
  await initOraclePool();
  try {
    await backfillOutlets({ apply: values.apply });
  } finally {
    await closeOraclePool();
  }
};

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error('Backfill outlet gagal:', err.message);
    process.exitCode = 1;
  });
}
