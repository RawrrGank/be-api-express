import oracledb from 'oracledb';
import { env } from '../config/env.js';

// Thin mode (default): tanpa Oracle Client. Baris dikembalikan sebagai objek.
oracledb.outFormat = oracledb.OUT_FORMAT_OBJECT;
oracledb.fetchAsString = [oracledb.CLOB];

let pool;

/** Inisialisasi pool koneksi Oracle (dipanggil sekali saat startup). */
export const initOraclePool = async () => {
  if (pool) return pool;
  pool = await oracledb.createPool({
    user: env.db.user,
    password: env.db.password,
    connectString: env.db.connectString,
    poolMin: 2,
    poolMax: 10,
    poolIncrement: 1,
  });
  return pool;
};

export const getPool = () => {
  if (!pool) throw new Error('Oracle pool belum diinisialisasi (panggil initOraclePool)');
  return pool;
};

/** Query sekali jalan dengan auto-commit (untuk DML sederhana / SELECT). */
export const query = async (sql, binds = {}, opts = {}) => {
  const conn = await getPool().getConnection();
  try {
    return await conn.execute(sql, binds, { autoCommit: true, ...opts });
  } finally {
    await conn.close();
  }
};

/** Jalankan `fn(conn)` dalam satu transaksi: commit bila sukses, rollback bila error (BC-33, QR-01). */
export const withTransaction = async (fn) => {
  const conn = await getPool().getConnection();
  try {
    const result = await fn(conn);
    await conn.commit();
    return result;
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    await conn.close();
  }
};

/** Cek kesehatan DB untuk /health. */
export const pingOracle = async () => {
  const conn = await getPool().getConnection();
  try {
    await conn.execute('SELECT 1 FROM dual');
    return true;
  } finally {
    await conn.close();
  }
};

export const closeOraclePool = async () => {
  if (pool) {
    await pool.close(10);
    pool = undefined;
  }
};
