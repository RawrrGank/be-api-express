import { query } from '../../lib/oracle.js';
import { exec, isoUtc, NOW_UTC, utcParam } from '../../utils/sql.js';

/**
 * Akses data OUTLETS & OUTLET_CHANGE_HISTORY (M9 multi-outlet). Tanpa aturan bisnis & tanpa AppError.
 */

const OUTLET_COLUMNS = `
  o.id, o.merchant_id, o.code, o.name, o.display_name_qris, o.address, o.city_code,
  c.name AS city_name, c.qris_label AS city_qris_label, o.latitude, o.longitude, o.nmid,
  o.status, o.is_primary, o.settlement_account_id, o.version,
  sa.account_no_enc AS sa_enc, sa.holder_name AS sa_holder, sa.status AS sa_status,
  (SELECT COUNT(*) FROM users u WHERE u.outlet_id = o.id AND u.role = 'CASHIER') AS cashier_count,
  ${isoUtc('o.created_at')} AS created_at, ${isoUtc('o.updated_at')} AS updated_at`;

const OUTLET_FROM = `FROM outlets o
  LEFT JOIN ref_cities c ON c.code = o.city_code
  LEFT JOIN sim_accounts sa ON sa.id = o.settlement_account_id`;

const toOutletRow = (r) =>
  r && {
    id: r.ID,
    merchantId: r.MERCHANT_ID,
    code: r.CODE,
    name: r.NAME,
    displayNameQris: r.DISPLAY_NAME_QRIS,
    address: r.ADDRESS,
    cityCode: r.CITY_CODE,
    cityName: r.CITY_NAME ?? null,
    cityQrisLabel: r.CITY_QRIS_LABEL ?? null,
    latitude: r.LATITUDE == null ? null : Number(r.LATITUDE),
    longitude: r.LONGITUDE == null ? null : Number(r.LONGITUDE),
    nmid: r.NMID,
    status: r.STATUS,
    isPrimary: r.IS_PRIMARY === 1,
    settlementAccountId: r.SETTLEMENT_ACCOUNT_ID ?? null,
    settlementAccountEnc: r.SA_ENC ?? null,
    settlementAccountHolder: r.SA_HOLDER ?? null,
    settlementAccountStatus: r.SA_STATUS ?? null,
    cashierCount: Number(r.CASHIER_COUNT),
    version: Number(r.VERSION),
    createdAt: r.CREATED_AT,
    updatedAt: r.UPDATED_AT,
  };

/** Daftar outlet merchant (OUT-02), outlet utama dulu. Tanpa paginasi (maks 10). */
export const listByMerchant = async (merchantId, status) => {
  const where = ['o.merchant_id = :merchantId'];
  const binds = { merchantId };
  if (status) {
    where.push('o.status = :status');
    binds.status = status;
  }
  const { rows } = await query(
    `SELECT ${OUTLET_COLUMNS} ${OUTLET_FROM} WHERE ${where.join(' AND ')}
     ORDER BY o.is_primary DESC, o.created_at`,
    binds,
  );
  return rows.map(toOutletRow);
};

/** Detail outlet milik merchant + QRIS statis (OUT-02). null bila bukan milik merchant. */
export const findByIdForMerchant = async (outletId, merchantId) => {
  const { rows } = await query(
    `SELECT ${OUTLET_COLUMNS}, q.qr_string AS qr_string ${OUTLET_FROM}
       LEFT JOIN qris_static q ON q.outlet_id = o.id
     WHERE o.id = :outletId AND o.merchant_id = :merchantId`,
    { outletId, merchantId },
  );
  const r = rows[0];
  return r ? { ...toOutletRow(r), qrString: r.QR_STRING ?? null } : null;
};

/** Kasir yang ditempatkan di outlet (aktif & nonaktif). */
export const listCashiers = async (outletId) => {
  const { rows } = await query(
    `SELECT id, name, username, is_active, ${isoUtc('last_login_at')} AS last_login_at
     FROM users WHERE outlet_id = :outletId AND role = 'CASHIER' ORDER BY name`,
    { outletId },
  );
  return rows.map((r) => ({
    id: r.ID,
    name: r.NAME,
    username: r.USERNAME,
    active: r.IS_ACTIVE === 1,
    lastLoginAt: r.LAST_LOGIN_AT ?? null,
  }));
};

/** Riwayat perubahan outlet, terbaru dulu (OUT-08), berpaginasi. */
export const listHistory = async (outletId, { offset, limit }) => {
  const [{ rows }, count] = await Promise.all([
    query(
      `SELECT h.id, h.change_type, h.before_json, h.after_json, u.name AS actor_name,
              ${isoUtc('h.otp_verified_at')} AS otp_verified_at, ${isoUtc('h.created_at')} AS created_at
       FROM outlet_change_history h LEFT JOIN users u ON u.id = h.actor
       WHERE h.outlet_id = :outletId
       ORDER BY h.created_at DESC, h.id OFFSET :offset ROWS FETCH NEXT :limit ROWS ONLY`,
      { outletId, offset, limit },
    ),
    query('SELECT COUNT(*) AS n FROM outlet_change_history WHERE outlet_id = :outletId', { outletId }),
  ]);
  return {
    items: rows.map((r) => ({
      id: r.ID,
      changeType: r.CHANGE_TYPE,
      beforeJson: r.BEFORE_JSON ?? null,
      afterJson: r.AFTER_JSON ?? null,
      actorName: r.ACTOR_NAME ?? null,
      otpVerifiedAt: r.OTP_VERIFIED_AT ?? null,
      createdAt: r.CREATED_AT,
    })),
    total: count.rows[0].N,
  };
};

/** NIK OWNER (hash) dari pengajuan yang disetujui, untuk menyaring rekening yang boleh dipilih (OUT-05). */
export const findOwnerNikHash = async (merchantId) => {
  const { rows } = await query(
    `SELECT owner_nik_hash FROM applications
     WHERE owner_user_id = (SELECT owner_user_id FROM merchants WHERE id = :merchantId)
       AND status = 'APPROVED' AND owner_nik_hash IS NOT NULL
     FETCH FIRST 1 ROW ONLY`,
    { merchantId },
  );
  return rows[0]?.OWNER_NIK_HASH ?? null;
};

/** NIK efektif rekening: identitas nasabah (M9) dulu, kolom lama sim_accounts sebagai cadangan. */
const ACCOUNT_NIK = 'COALESCE(np.nik_hash, a.nik_hash)';

/**
 * Rekening `a` milik nasabah yang sama dengan rekening yang sudah terpasang di merchant `:merchantId`
 * (outlet mana pun atau kolom lama merchants). Dipakai untuk rekening simulasi lama yang belum punya NIK.
 */
const SAME_NASABAH_AS_MERCHANT = `a.user_id IN (
  SELECT la.user_id FROM sim_accounts la
  WHERE la.id IN (SELECT o3.settlement_account_id FROM outlets o3 WHERE o3.merchant_id = :merchantId)
     OR la.id = (SELECT m3.settlement_account_id FROM merchants m3 WHERE m3.id = :merchantId))`;

/**
 * Rekening simulasi ACTIVE milik OWNER, tak dipakai merchant lain (OUT-05, BC-45). Boleh sudah dipakai outlet lain
 * di merchant yang sama. Milik OWNER = NIK sama (BC-03), atau rekening lama tanpa NIK milik nasabah yang rekeningnya
 * sudah terpasang di merchant ini. Saldo tidak diambil.
 */
export const listEligibleAccounts = async (merchantId, nikHash) => {
  const { rows } = await query(
    `SELECT a.id, a.account_no_enc, a.holder_name, a.status
     FROM sim_accounts a JOIN users u ON u.id = a.user_id
     LEFT JOIN nasabah_profiles np ON np.user_id = a.user_id
     WHERE a.status = 'ACTIVE' AND u.is_active = 1
       AND (${ACCOUNT_NIK} = :nikHash OR (${ACCOUNT_NIK} IS NULL AND ${SAME_NASABAH_AS_MERCHANT}))
       AND NOT EXISTS (SELECT 1 FROM outlets o2 WHERE o2.settlement_account_id = a.id AND o2.merchant_id <> :merchantId)
       AND NOT EXISTS (SELECT 1 FROM merchants m2 WHERE m2.settlement_account_id = a.id AND m2.id <> :merchantId)
     ORDER BY a.created_at`,
    { merchantId, nikHash },
  );
  return rows.map((r) => ({ id: r.ID, accountNoEnc: r.ACCOUNT_NO_ENC, holderName: r.HOLDER_NAME, status: r.STATUS }));
};

/** Outlet merchant ini yang sudah memakai rekening tertentu (usedByOutlets, OUT-05). */
export const listOutletAccountRefs = async (merchantId) => {
  const { rows } = await query(
    `SELECT id, code, name, settlement_account_id FROM outlets
     WHERE merchant_id = :merchantId AND settlement_account_id IS NOT NULL`,
    { merchantId },
  );
  return rows.map((r) => ({ id: r.ID, code: r.CODE, name: r.NAME, accountId: r.SETTLEMENT_ACCOUNT_ID }));
};

// ---------------- Perubahan outlet (OUT-07) ----------------

export const countOutlets = async (merchantId, conn) => {
  const { rows } = await exec(conn, 'SELECT COUNT(*) AS n FROM outlets WHERE merchant_id = :m', { m: merchantId });
  return Number(rows[0].N);
};

export const countActiveOutlets = async (merchantId, conn) => {
  const { rows } = await exec(conn, `SELECT COUNT(*) AS n FROM outlets WHERE merchant_id = :m AND status = 'ACTIVE'`, {
    m: merchantId,
  });
  return Number(rows[0].N);
};

/** Nama outlet dipakai merchant ini (tanpa beda huruf besar-kecil), kecuali outlet yang sedang diubah. */
export const nameExists = async (merchantId, name, excludeOutletId, conn) => {
  const { rows } = await exec(
    conn,
    'SELECT COUNT(*) AS n FROM outlets WHERE merchant_id = :m AND UPPER(name) = UPPER(:name) AND id <> :ex',
    { m: merchantId, name, ex: excludeOutletId ?? '-' },
  );
  return rows[0].N > 0;
};

/** Metadata merchant untuk membangun QRIS outlet baru (CREATE). */
export const findMerchantMeta = async (merchantId, conn) => {
  const { rows } = await exec(conn, 'SELECT merchant_code, mid, mcc FROM merchants WHERE id = :m', { m: merchantId });
  const r = rows[0];
  return r ? { merchantCode: r.MERCHANT_CODE, mid: r.MID, mcc: r.MCC } : null;
};

export const cityQrisLabel = async (cityCode, conn) => {
  const { rows } = await exec(conn, 'SELECT qris_label FROM ref_cities WHERE code = :code', { code: cityCode });
  return rows[0]?.QRIS_LABEL ?? null;
};

/** Nomor urut outlet tertinggi milik merchant (dari sufiks kode `<kode>-NN`). */
export const maxOutletSuffix = async (merchantId, conn) => {
  const { rows } = await exec(
    conn,
    `SELECT MAX(TO_NUMBER(SUBSTR(code, INSTR(code, '-') + 1))) AS maxn FROM outlets WHERE merchant_id = :m`,
    { m: merchantId },
  );
  return Number(rows[0].MAXN ?? 0);
};

/** Kunci baris outlet milik merchant untuk diubah (OUT-07). Mengembalikan nilai kini + rekening (enc) untuk history. */
export const lockOutlet = async (outletId, merchantId, conn) => {
  const { rows } = await exec(
    conn,
    `SELECT o.id, o.version, o.status, o.name, o.nmid, o.display_name_qris, o.city_code, o.latitude, o.longitude,
            o.settlement_account_id, sa.account_no_enc AS sa_enc
     FROM outlets o LEFT JOIN sim_accounts sa ON sa.id = o.settlement_account_id
     WHERE o.id = :outletId AND o.merchant_id = :merchantId FOR UPDATE OF o.version`,
    { outletId, merchantId },
  );
  const r = rows[0];
  return r
    ? {
        id: r.ID,
        version: Number(r.VERSION),
        status: r.STATUS,
        name: r.NAME,
        nmid: r.NMID,
        displayNameQris: r.DISPLAY_NAME_QRIS,
        cityCode: r.CITY_CODE,
        latitude: r.LATITUDE == null ? null : Number(r.LATITUDE),
        longitude: r.LONGITUDE == null ? null : Number(r.LONGITUDE),
        settlementAccountId: r.SETTLEMENT_ACCOUNT_ID ?? null,
        settlementAccountEnc: r.SA_ENC ?? null,
      }
    : null;
};

const OUTLET_UPDATE_COLS = {
  name: 'name',
  displayNameQris: 'display_name_qris',
  address: 'address',
  cityCode: 'city_code',
  latitude: 'latitude',
  longitude: 'longitude',
  status: 'status',
  settlementAccountId: 'settlement_account_id',
};

/** Ubah field outlet + naikkan version (deteksi konflik). Hanya field yang diberikan yang disentuh. */
export const updateOutlet = async (outletId, fields, conn) => {
  const sets = ['version = version + 1', `updated_at = ${NOW_UTC}`];
  const binds = { id: outletId };
  for (const [key, col] of Object.entries(OUTLET_UPDATE_COLS)) {
    if (fields[key] !== undefined) {
      sets.push(`${col} = :${key}`);
      binds[key] = fields[key];
    }
  }
  await exec(conn, `UPDATE outlets SET ${sets.join(', ')} WHERE id = :id`, binds);
};

export const updateOutletQrString = async (outletId, qrString, conn) => {
  await exec(conn, `UPDATE qris_static SET qr_string = :qr WHERE outlet_id = :id`, { id: outletId, qr: qrString });
};

export const insertOutletHistory = async (
  { id, outletId, changeType, beforeJson = null, afterJson = null, actor, otpVerifiedAt },
  conn,
) => {
  await exec(
    conn,
    `INSERT INTO outlet_change_history (id, outlet_id, change_type, before_json, after_json, actor, otp_verified_at)
     VALUES (:id, :outletId, :changeType, :beforeJson, :afterJson, :actor, ${utcParam('otpVerifiedAt')})`,
    { id, outletId, changeType, beforeJson, afterJson, actor, otpVerifiedAt },
  );
};

/**
 * Rekening untuk validasi pilihan (CREATE/CHANGE_ACCOUNT). usedByOther = dipakai merchant/outlet lain;
 * sameNasabah = milik nasabah yang rekeningnya sudah terpasang di merchant ini.
 */
export const findAccountForValidation = async (merchantId, accountId, conn) => {
  const { rows } = await exec(
    conn,
    `SELECT a.id, a.account_no_enc AS enc, ${ACCOUNT_NIK} AS nik_hash, a.status, u.is_active AS user_active,
            (SELECT COUNT(*) FROM outlets o WHERE o.settlement_account_id = a.id AND o.merchant_id <> :merchantId) +
            (SELECT COUNT(*) FROM merchants mm WHERE mm.settlement_account_id = a.id AND mm.id <> :merchantId) AS used_by_other,
            CASE WHEN ${SAME_NASABAH_AS_MERCHANT} THEN 1 ELSE 0 END AS same_nasabah
     FROM sim_accounts a JOIN users u ON u.id = a.user_id
     LEFT JOIN nasabah_profiles np ON np.user_id = a.user_id
     WHERE a.id = :accountId`,
    { merchantId, accountId },
  );
  const r = rows[0];
  return r
    ? {
        id: r.ID,
        enc: r.ENC,
        nikHash: r.NIK_HASH ?? null,
        status: r.STATUS,
        userActive: r.USER_ACTIVE === 1,
        usedByOther: Number(r.USED_BY_OTHER) > 0,
        sameNasabah: Number(r.SAME_NASABAH) === 1,
      }
    : null;
};

/** Ada pembayaran/order PENDING di outlet? (OUT-06, mencegah nonaktif saat transaksi berjalan). */
export const hasPendingTransactions = async (outletId, conn) => {
  const { rows } = await exec(
    conn,
    `SELECT (SELECT COUNT(*) FROM payments WHERE outlet_id = :id AND status = 'PENDING') +
            (SELECT COUNT(*) FROM orders WHERE outlet_id = :id AND status = 'PENDING') AS n FROM dual`,
    { id: outletId },
  );
  return Number(rows[0].N) > 0;
};

/** Sisip outlet. version/created_at/updated_at memakai default kolom. isPrimary diterima boolean/0/1. */
export const insertOutlet = async (
  {
    id,
    merchantId,
    code,
    name,
    displayNameQris = null,
    address = null,
    cityCode = null,
    latitude = null,
    longitude = null,
    nmid = null,
    settlementAccountId = null,
    status = 'ACTIVE',
    isPrimary = 0,
  },
  conn,
) => {
  await exec(
    conn,
    `INSERT INTO outlets
       (id, merchant_id, code, name, display_name_qris, address, city_code, latitude, longitude, nmid,
        settlement_account_id, status, is_primary)
     VALUES (:id, :merchantId, :code, :name, :displayNameQris, :address, :cityCode, :latitude, :longitude, :nmid,
        :settlementAccountId, :status, :isPrimary)`,
    {
      id,
      merchantId,
      code,
      name,
      displayNameQris,
      address,
      cityCode,
      latitude,
      longitude,
      nmid,
      settlementAccountId,
      status,
      isPrimary: isPrimary ? 1 : 0,
    },
  );
};
