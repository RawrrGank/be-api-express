import oracledb from 'oracledb';
import { query } from '../../lib/oracle.js';
import { exec, isoUtc, NOW_UTC, utcParam } from '../../utils/sql.js';

/**
 * Akses data rekening simulasi wondr (PRD 3.14): SIM_ACCOUNTS, SIM_ACCOUNT_MUTATIONS (append-only, BC-45),
 * dan akun NASABAH di USERS. Tanpa aturan bisnis & tanpa AppError.
 */

const ACCOUNT_COLUMNS = `
  a.id, a.user_id, a.account_no_enc, a.holder_name, a.phone, a.nik_enc, a.nik_hash, a.address, a.balance, a.status,
  ${isoUtc('a.created_at')} AS created_at, ${isoUtc('a.updated_at')} AS updated_at,
  u.username, u.is_active, u.must_change_password, ${isoUtc('u.last_login_at')} AS last_login_at,
  m.id AS merchant_id, m.business_name AS merchant_name, m.merchant_code, m.status AS merchant_status`;

const ACCOUNT_FROM = `FROM sim_accounts a
  JOIN users u ON u.id = a.user_id
  LEFT JOIN merchants m ON m.settlement_account_id = a.id`;

const toAccount = (r) =>
  r && {
    id: r.ID,
    userId: r.USER_ID,
    accountNoEnc: r.ACCOUNT_NO_ENC,
    holderName: r.HOLDER_NAME,
    phone: r.PHONE ?? null,
    nikEnc: r.NIK_ENC ?? null,
    nikHash: r.NIK_HASH ?? null,
    address: r.ADDRESS ?? null,
    balance: Number(r.BALANCE),
    status: r.STATUS,
    createdAt: r.CREATED_AT,
    updatedAt: r.UPDATED_AT,
    username: r.USERNAME,
    userActive: r.IS_ACTIVE === 1,
    mustChangePassword: r.MUST_CHANGE_PASSWORD === 1,
    lastLoginAt: r.LAST_LOGIN_AT ?? null,
    merchantId: r.MERCHANT_ID ?? null,
    merchantName: r.MERCHANT_NAME ?? null,
    merchantCode: r.MERCHANT_CODE ?? null,
    merchantStatus: r.MERCHANT_STATUS ?? null,
  };

const findAccountWhere = async (where, binds, conn, { forUpdate = false } = {}) => {
  const { rows } = await exec(
    conn,
    `SELECT ${ACCOUNT_COLUMNS} ${ACCOUNT_FROM} WHERE ${where}${forUpdate ? ' FOR UPDATE OF a.balance' : ''}`,
    binds,
  );
  return toAccount(rows[0]) ?? null;
};

// ---------------- Akun NASABAH (USERS) ----------------

export const usernameExists = async (username, conn) => {
  const { rows } = await exec(conn, 'SELECT COUNT(*) AS n FROM users WHERE username = :username', { username });
  return rows[0].N > 0;
};

/** Akun NASABAH baru: terverifikasi, wajib ganti password saat login pertama (SIM-01). */
export const insertNasabahUser = async ({ id, name, username, passwordHash }, conn) => {
  await exec(
    conn,
    `INSERT INTO users (id, role, name, username, password_hash, is_verified, is_active, must_change_password)
     VALUES (:id, 'NASABAH', :name, :username, :passwordHash, 1, 1, 1)`,
    { id, name, username, passwordHash },
  );
};

export const updateNasabahUser = async (userId, { name, isActive }, conn) => {
  const sets = [];
  const binds = { userId };
  if (name !== undefined) {
    sets.push('name = :name');
    binds.name = name;
  }
  if (isActive !== undefined) {
    sets.push('is_active = :isActive');
    binds.isActive = isActive ? 1 : 0;
  }
  if (!sets.length) return;
  await exec(conn, `UPDATE users SET ${sets.join(', ')}, updated_at = ${NOW_UTC} WHERE id = :userId`, binds);
};

// ---------------- Rekening ----------------

export const accountHashExists = async (accountNoHash, conn) => {
  const { rows } = await exec(conn, 'SELECT COUNT(*) AS n FROM sim_accounts WHERE account_no_hash = :h', {
    h: accountNoHash,
  });
  return rows[0].N > 0;
};

/** NIK (BC-35): `nikEnc` terenkripsi + `nikHash` = nikHash() yang sama dengan applications.owner_nik_hash. */
export const nikHashExists = async (nikHash, excludeAccountId, conn) => {
  const { rows } = await exec(conn, 'SELECT COUNT(*) AS n FROM sim_accounts WHERE nik_hash = :h AND id <> :ex', {
    h: nikHash,
    ex: excludeAccountId ?? '-',
  });
  return rows[0].N > 0;
};

export const insertAccount = async (
  {
    id,
    userId,
    accountNoEnc,
    accountNoHash,
    holderName,
    phone = null,
    nikEnc = null,
    nikHash = null,
    address = null,
    balance,
    createdBy,
  },
  conn,
) => {
  await exec(
    conn,
    `INSERT INTO sim_accounts
       (id, user_id, account_no_enc, account_no_hash, holder_name, phone, nik_enc, nik_hash, address, balance, created_by)
     VALUES (:id, :userId, :accountNoEnc, :accountNoHash, :holderName, :phone, :nikEnc, :nikHash, :address, :balance, :createdBy)`,
    { id, userId, accountNoEnc, accountNoHash, holderName, phone, nikEnc, nikHash, address, balance, createdBy },
  );
};

/** Profil nasabah (M9): identitas orang, lepas dari rekening. Satu baris per user. */
export const insertNasabahProfile = async (
  { userId, nikEnc = null, nikHash = null, address = null, phone = null },
  conn,
) => {
  await exec(
    conn,
    `INSERT INTO nasabah_profiles (user_id, nik_enc, nik_hash, address, phone)
     VALUES (:userId, :nikEnc, :nikHash, :address, :phone)`,
    { userId, nikEnc, nikHash, address, phone },
  );
};

export const findAccountById = (id, conn, opts) => findAccountWhere('a.id = :id', { id }, conn, opts);

export const findAccountByUserId = (userId, conn) => findAccountWhere('a.user_id = :userId', { userId }, conn);

export const findAccountByHash = (accountNoHash, conn, opts) =>
  findAccountWhere('a.account_no_hash = :h', { h: accountNoHash }, conn, opts);

/** Daftar admin: cari nama/username (tanpa beda huruf besar-kecil), nomor rekening atau NIK persis (lewat hash). */
export const listAccounts = async ({ q, qHash, qNikHash, status, offset, limit }) => {
  const where = [];
  const binds = {};
  if (q) {
    const exact = [qHash && 'a.account_no_hash = :qHash', qNikHash && 'a.nik_hash = :qNikHash'].filter(Boolean);
    where.push(`(UPPER(a.holder_name) LIKE :q OR u.username LIKE :qLower${exact.map((c) => ` OR ${c}`).join('')})`);
    binds.q = `%${q.toUpperCase()}%`;
    binds.qLower = `%${q.toLowerCase()}%`;
    if (qHash) binds.qHash = qHash;
    if (qNikHash) binds.qNikHash = qNikHash;
  }
  if (status) {
    where.push('a.status = :status');
    binds.status = status;
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const [{ rows }, count] = await Promise.all([
    query(
      `SELECT ${ACCOUNT_COLUMNS} ${ACCOUNT_FROM} ${whereSql}
       ORDER BY a.created_at DESC, a.id OFFSET :offset ROWS FETCH NEXT :limit ROWS ONLY`,
      { ...binds, offset, limit },
    ),
    query(`SELECT COUNT(*) AS n ${ACCOUNT_FROM} ${whereSql}`, binds),
  ]);
  return { items: rows.map(toAccount), total: count.rows[0].N };
};

export const updateAccount = async (id, { holderName, phone, nikEnc, nikHash, address, status }, conn) => {
  const sets = [];
  const binds = { id };
  if (nikEnc !== undefined) {
    sets.push('nik_enc = :nikEnc', 'nik_hash = :nikHash');
    binds.nikEnc = nikEnc;
    binds.nikHash = nikHash;
  }
  if (address !== undefined) {
    sets.push('address = :address');
    binds.address = address;
  }
  if (phone !== undefined) {
    sets.push('phone = :phone');
    binds.phone = phone;
  }
  if (holderName !== undefined) {
    sets.push('holder_name = :holderName');
    binds.holderName = holderName;
  }
  if (status !== undefined) {
    sets.push('status = :status');
    binds.status = status;
  }
  if (!sets.length) return;
  await exec(conn, `UPDATE sim_accounts SET ${sets.join(', ')}, updated_at = ${NOW_UTC} WHERE id = :id`, binds);
};

/** Tambah saldo secara atomik; mengembalikan saldo baru. Baris sebaiknya sudah dikunci (FOR UPDATE). */
export const creditBalance = async (id, amount, conn) => {
  const { outBinds } = await exec(
    conn,
    `UPDATE sim_accounts SET balance = balance + :amount, updated_at = ${NOW_UTC}
     WHERE id = :id RETURNING balance INTO :balance`,
    { id, amount, balance: { dir: oracledb.BIND_OUT, type: oracledb.NUMBER } },
  );
  return Number(outBinds.balance[0]);
};

// ---------------- Mutasi ----------------

export const insertMutation = async ({ id, accountId, type, amount, balanceAfter, description = null, settlementId = null }, conn) => {
  await exec(
    conn,
    `INSERT INTO sim_account_mutations (id, sim_account_id, mutation_type, amount, balance_after, description, settlement_id)
     VALUES (:id, :accountId, :type, :amount, :balanceAfter, :description, :settlementId)`,
    { id, accountId, type, amount, balanceAfter, description, settlementId },
  );
};

const toMutation = (r) => ({
  id: r.ID,
  type: r.MUTATION_TYPE,
  amount: Number(r.AMOUNT),
  balanceAfter: Number(r.BALANCE_AFTER),
  description: r.DESCRIPTION,
  settlementId: r.SETTLEMENT_ID,
  merchantName: r.MERCHANT_NAME,
  createdAt: r.CREATED_AT,
});

export const listMutations = async ({ accountId, fromIso, toIso, offset, limit }) => {
  const where = ['mu.sim_account_id = :accountId'];
  const binds = { accountId };
  if (fromIso) {
    where.push(`mu.created_at >= ${utcParam('fromIso')}`);
    binds.fromIso = fromIso;
  }
  if (toIso) {
    where.push(`mu.created_at < ${utcParam('toIso')}`);
    binds.toIso = toIso;
  }
  const whereSql = where.join(' AND ');
  const [{ rows }, count] = await Promise.all([
    query(
      `SELECT mu.id, mu.mutation_type, mu.amount, mu.balance_after, mu.description, mu.settlement_id,
              m.business_name AS merchant_name, ${isoUtc('mu.created_at')} AS created_at
       FROM sim_account_mutations mu
       LEFT JOIN settlements s ON s.id = mu.settlement_id
       LEFT JOIN merchants m ON m.id = s.merchant_id
       WHERE ${whereSql}
       ORDER BY mu.created_at DESC, mu.id OFFSET :offset ROWS FETCH NEXT :limit ROWS ONLY`,
      { ...binds, offset, limit },
    ),
    query(`SELECT COUNT(*) AS n FROM sim_account_mutations mu WHERE ${whereSql}`, binds),
  ]);
  return { items: rows.map(toMutation), total: count.rows[0].N };
};
