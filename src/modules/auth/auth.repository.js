import oracledb from 'oracledb';
import { query } from '../../lib/oracle.js';

/**
 * Akses data identitas: USERS, SESSIONS, LOGIN_HISTORY (+ baca status MERCHANTS).
 * Repository hanya mengakses data; aturan bisnis ada di service. Tidak melempar AppError.
 *
 * Kasir disimpan di USERS (role CASHIER + username), sehingga login kasir (AUTH-08) cukup lewat repo ini.
 *
 * Waktu: semua kolom TIMESTAMP berisi UTC. Agar tidak tergantung zona waktu proses Node, waktu dihitung
 * di SQL (NOW_UTC) dan dibaca sebagai string ISO UTC (isoUtc), bukan objek Date hasil konversi driver.
 *
 * Setiap fungsi tulis menerima `conn` opsional agar bisa ikut transaksi (withTransaction).
 */

const NOW_UTC = 'SYS_EXTRACT_UTC(SYSTIMESTAMP)';
const isoUtc = (col) => `TO_CHAR(${col}, 'YYYY-MM-DD"T"HH24:MI:SS.FF3"Z"')`;

const exec = (conn, sql, binds = {}, opts = {}) => (conn ? conn.execute(sql, binds, opts) : query(sql, binds, opts));

const USER_COLUMNS = `
  u.id, u.role, u.name, u.email, u.phone, u.username, u.password_hash,
  u.is_verified, u.is_active, u.must_change_password,
  COALESCE(u.merchant_id, m.id) AS merchant_id,
  u.outlet_id, o.code AS outlet_code, o.name AS outlet_name, o.status AS outlet_status,
  ${isoUtc('u.last_login_at')} AS last_login_at,
  CASE WHEN u.locked_until > ${NOW_UTC}
       THEN CEIL((CAST(u.locked_until AS DATE) - CAST(${NOW_UTC} AS DATE)) * 86400)
       ELSE 0 END AS lock_remaining_sec`;

// OWNER belum tentu punya users.merchant_id; merchant miliknya dicari lewat merchants.owner_user_id.
const USER_FROM = `FROM users u
  LEFT JOIN merchants m ON u.merchant_id IS NULL AND m.owner_user_id = u.id
  LEFT JOIN outlets o ON o.id = u.outlet_id`;

const toUser = (row) =>
  row && {
    id: row.ID,
    role: row.ROLE,
    name: row.NAME,
    email: row.EMAIL,
    phone: row.PHONE,
    username: row.USERNAME,
    passwordHash: row.PASSWORD_HASH,
    isVerified: row.IS_VERIFIED === 1,
    isActive: row.IS_ACTIVE === 1,
    mustChangePassword: row.MUST_CHANGE_PASSWORD === 1,
    merchantId: row.MERCHANT_ID ?? null,
    outletId: row.OUTLET_ID ?? null,
    outletCode: row.OUTLET_CODE ?? null,
    outletName: row.OUTLET_NAME ?? null,
    outletStatus: row.OUTLET_STATUS ?? null,
    lastLoginAt: row.LAST_LOGIN_AT ?? null,
    lockRemainingSec: Number(row.LOCK_REMAINING_SEC ?? 0),
  };

const findUserWhere = async (where, binds) => {
  const { rows } = await query(`SELECT ${USER_COLUMNS} ${USER_FROM} WHERE ${where}`, binds);
  return toUser(rows[0]) ?? null;
};

// ---------------- Users ----------------

export const findUserById = (id) => findUserWhere('u.id = :id', { id });

export const findUserByEmail = (email) => findUserWhere('u.email = :email', { email });

export const findUserByPhone = (phone) => findUserWhere('u.phone = :phone', { phone });

/** Login non-kasir (OWNER & backoffice) memakai email atau nomor HP (AUTH-07). NASABAH punya endpoint sendiri. */
export const findLoginUserByIdentifier = (identifier) =>
  findUserWhere("(u.email = :identifier OR u.phone = :identifier) AND u.role NOT IN ('CASHIER', 'NASABAH')", {
    identifier,
  });

/** Login kasir memakai username global (AUTH-08). */
export const findCashierByUsername = (username) =>
  findUserWhere("u.username = :username AND u.role = 'CASHIER'", { username });

/** Login nasabah rekening simulasi wondr memakai username (SIM-04). */
export const findNasabahByUsername = (username) =>
  findUserWhere("u.username = :username AND u.role = 'NASABAH'", { username });

/** Kunci baris pengguna sampai transaksi selesai (serialisasi login kasir agar tetap 1 sesi, AUTH-08). */
export const lockUserRow = async (id, conn) => {
  await conn.execute('SELECT id FROM users WHERE id = :id FOR UPDATE', { id });
};

export const createUser = async ({ id, role, name, email, phone, passwordHash }, conn) => {
  await exec(
    conn,
    `INSERT INTO users (id, role, name, email, phone, password_hash)
     VALUES (:id, :role, :name, :email, :phone, :passwordHash)`,
    { id, role, name, email, phone, passwordHash },
    { autoCommit: !conn },
  );
};

/**
 * Registrasi ulang atas data yang belum terverifikasi (AUTH-01): nomor HP dilepas dari akun belum terverifikasi lain,
 * lalu akun belum terverifikasi dengan email ini diambil alih (nama/HP/password baru). Mengembalikan id akun yang
 * diambil alih, atau null bila tidak ada. Akun terverifikasi tidak pernah tersentuh.
 */
export const reclaimUnverified = async ({ email, phone, name, passwordHash }, conn) => {
  await exec(
    conn,
    `UPDATE users SET phone = NULL, updated_at = ${NOW_UTC}
     WHERE phone = :phone AND is_verified = 0 AND role = 'OWNER' AND (email IS NULL OR email <> :email)`,
    { phone, email },
  );
  const { rows } = await exec(
    conn,
    `SELECT id FROM users WHERE email = :email AND is_verified = 0 AND role = 'OWNER' FOR UPDATE`,
    { email },
  );
  if (!rows[0]) return null;
  await exec(
    conn,
    `UPDATE users SET name = :name, phone = :phone, password_hash = :passwordHash, updated_at = ${NOW_UTC} WHERE id = :id`,
    { id: rows[0].ID, name, phone, passwordHash },
  );
  return rows[0].ID;
};

export const markVerified = async (id, conn) => {
  await exec(conn, `UPDATE users SET is_verified = 1, updated_at = ${NOW_UTC} WHERE id = :id`, { id }, { autoCommit: !conn });
};

/**
 * Catat satu kegagalan login secara atomik (AUTH-06). Bila mencapai `maxAttempts`, akun dikunci `lockSec`
 * detik dan penghitung kembali 0. Mengembalikan true bila percobaan ini mengunci akun.
 */
export const recordFailedLogin = async (id, { maxAttempts, lockSec }) => {
  const { outBinds } = await query(
    `UPDATE users SET
       locked_until = CASE WHEN failed_login_count + 1 >= :maxAttempts
                           THEN ${NOW_UTC} + NUMTODSINTERVAL(:lockSec, 'SECOND') ELSE locked_until END,
       failed_login_count = CASE WHEN failed_login_count + 1 >= :maxAttempts THEN 0 ELSE failed_login_count + 1 END,
       updated_at = ${NOW_UTC}
     WHERE id = :id
     RETURNING failed_login_count INTO :count`,
    { id, maxAttempts, lockSec, count: { dir: oracledb.BIND_OUT, type: oracledb.NUMBER } },
  );
  return outBinds.count?.[0] === 0;
};

/** Login sukses: reset penghitung gagal + catat waktu login terakhir. */
export const markLoginSuccess = async (id, conn) => {
  await exec(
    conn,
    `UPDATE users SET failed_login_count = 0, locked_until = NULL, last_login_at = ${NOW_UTC}, updated_at = ${NOW_UTC}
     WHERE id = :id`,
    { id },
    { autoCommit: !conn },
  );
};

/** Ganti password; juga membuka kunci login. `mustChangePassword` = true bila direset oleh OWNER (CSH-02). */
export const updatePassword = async (id, { passwordHash, mustChangePassword = false }, conn) => {
  await exec(
    conn,
    `UPDATE users SET password_hash = :passwordHash, must_change_password = :mcp,
       failed_login_count = 0, locked_until = NULL, updated_at = ${NOW_UTC}
     WHERE id = :id`,
    { id, passwordHash, mcp: mustChangePassword ? 1 : 0 },
    { autoCommit: !conn },
  );
};

/** Buka kunci login lebih awal (AUTH-06: OWNER membuka kunci kasir). */
export const unlockUser = async (id, conn) => {
  await exec(
    conn,
    `UPDATE users SET failed_login_count = 0, locked_until = NULL, updated_at = ${NOW_UTC} WHERE id = :id`,
    { id },
    { autoCommit: !conn },
  );
};

// ---------------- Merchants (baca) ----------------

export const findMerchantFlags = async (merchantId, conn) => {
  const { rows } = await exec(conn, 'SELECT status, pos_active FROM merchants WHERE id = :id', { id: merchantId });
  return rows[0] ? { status: rows[0].STATUS, posActive: rows[0].POS_ACTIVE === 1 } : null;
};

export const findCashierLoginState = async (id, conn) => {
  const { rows } = await conn.execute(
    `SELECT u.merchant_id, u.outlet_id, u.is_active, o.code AS outlet_code,
            o.name AS outlet_name, o.status AS outlet_status
     FROM users u LEFT JOIN outlets o ON o.id = u.outlet_id
     WHERE u.id = :id AND u.role = 'CASHIER'`,
    { id },
  );
  return rows[0]
    ? {
        merchantId: rows[0].MERCHANT_ID,
        outletId: rows[0].OUTLET_ID ?? null,
        outletCode: rows[0].OUTLET_CODE ?? null,
        outletName: rows[0].OUTLET_NAME ?? null,
        outletStatus: rows[0].OUTLET_STATUS ?? null,
        isActive: rows[0].IS_ACTIVE === 1,
      }
    : null;
};

export const findCashierOutlet = async (outletId, merchantId, conn) => {
  const { rows } = await exec(
    conn,
    `SELECT id, code, name, status FROM outlets
     WHERE id = :outletId AND merchant_id = :merchantId`,
    { outletId, merchantId },
  );
  const row = rows[0];
  return row ? { id: row.ID, code: row.CODE, name: row.NAME, status: row.STATUS } : null;
};

export const findPrimaryOutlet = async (merchantId) => {
  const { rows } = await query(
    `SELECT id, code, name, status FROM outlets
     WHERE merchant_id = :merchantId AND is_primary = 1`,
    { merchantId },
  );
  const row = rows[0];
  return row ? { id: row.ID, code: row.CODE, name: row.NAME, status: row.STATUS } : null;
};

export const assignCashierOutletIfEmpty = async (userId, outletId, conn) => {
  const { rowsAffected } = await exec(
    conn,
    `UPDATE users SET outlet_id = :outletId, updated_at = ${NOW_UTC}
     WHERE id = :userId AND role = 'CASHIER' AND outlet_id IS NULL`,
    { userId, outletId },
  );
  return rowsAffected === 1;
};

// ---------------- Sessions ----------------

export const createSession = async ({ id, userId, refreshTokenHash, ttlSec, device, ip }, conn) => {
  await exec(
    conn,
    `INSERT INTO sessions (id, user_id, refresh_token_hash, device, ip, expires_at)
     VALUES (:id, :userId, :refreshTokenHash, :device, :ip, ${NOW_UTC} + NUMTODSINTERVAL(:ttlSec, 'SECOND'))`,
    { id, userId, refreshTokenHash, device, ip, ttlSec },
    { autoCommit: !conn },
  );
};

export const findSessionByTokenHash = async (refreshTokenHash) => {
  const { rows } = await query(
    `SELECT id, user_id,
            CASE WHEN revoked_at IS NULL THEN 0 ELSE 1 END AS revoked,
            CASE WHEN expires_at <= ${NOW_UTC} THEN 1 ELSE 0 END AS expired
     FROM sessions WHERE refresh_token_hash = :refreshTokenHash`,
    { refreshTokenHash },
  );
  const r = rows[0];
  return r ? { id: r.ID, userId: r.USER_ID, revoked: r.REVOKED === 1, expired: r.EXPIRED === 1 } : null;
};

/** Rotasi refresh token (compare-and-swap). false bila token lama sudah tidak berlaku (balapan/dicabut). */
export const rotateSessionToken = async (id, oldHash, newHash) => {
  const { rowsAffected } = await query(
    `UPDATE sessions SET refresh_token_hash = :newHash
     WHERE id = :id AND refresh_token_hash = :oldHash AND revoked_at IS NULL AND expires_at > ${NOW_UTC}`,
    { id, oldHash, newHash },
  );
  return rowsAffected === 1;
};

export const revokeSession = async (id, conn) => {
  const { rowsAffected } = await exec(
    conn,
    `UPDATE sessions SET revoked_at = ${NOW_UTC} WHERE id = :id AND revoked_at IS NULL`,
    { id },
    { autoCommit: !conn },
  );
  return rowsAffected === 1;
};

/** Cabut semua sesi aktif pengguna (opsional kecuali satu). Mengembalikan id sesi yang dicabut. */
export const revokeUserSessions = async (userId, { exceptSessionId = null } = {}, conn) => {
  const { outBinds } = await exec(
    conn,
    `UPDATE sessions SET revoked_at = ${NOW_UTC}
     WHERE user_id = :userId AND revoked_at IS NULL AND (:exceptId IS NULL OR id <> :exceptId)
     RETURNING id INTO :ids`,
    {
      userId,
      exceptId: { val: exceptSessionId, type: oracledb.STRING },
      ids: { dir: oracledb.BIND_OUT, type: oracledb.STRING, maxSize: 36 },
    },
    { autoCommit: !conn },
  );
  return outBinds.ids ?? [];
};

// ---------------- Login history ----------------

export const insertLoginHistory = async ({ id, userId, device, ip }, conn) => {
  await exec(
    conn,
    'INSERT INTO login_history (id, user_id, device, ip) VALUES (:id, :userId, :device, :ip)',
    { id, userId, device, ip },
    { autoCommit: !conn },
  );
};
