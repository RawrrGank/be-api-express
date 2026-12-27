import { query } from '../lib/oracle.js';

/**
 * Helper SQL Oracle bersama untuk repository.
 *
 * Semua kolom TIMESTAMP berisi UTC (BC-38). node-oracledb mengonversi Date ⇄ TIMESTAMP memakai zona waktu
 * proses Node, sehingga waktu dihitung di SQL (NOW_UTC), dibaca sebagai string ISO UTC (isoUtc), dan
 * dikirim sebagai string ISO UTC (utcParam) — tidak bergantung TZ server.
 */

export const NOW_UTC = 'SYS_EXTRACT_UTC(SYSTIMESTAMP)';

/** Ekspresi SELECT: kolom TIMESTAMP → '2026-12-08T03:00:00.000Z'. */
export const isoUtc = (col) => `TO_CHAR(${col}, 'YYYY-MM-DD"T"HH24:MI:SS.FF3"Z"')`;

/** Ekspresi bind: string ISO UTC (dari toUtcParam) → TIMESTAMP. */
export const utcParam = (bind) => `TO_TIMESTAMP(:${bind}, 'YYYY-MM-DD"T"HH24:MI:SS.FF3"Z"')`;

/** Date → string untuk utcParam. */
export const toUtcParam = (date) => new Date(date).toISOString();

/** Jalankan di koneksi transaksi bila ada, jika tidak query auto-commit. */
export const exec = (conn, sql, binds = {}, opts = {}) =>
  conn ? conn.execute(sql, binds, opts) : query(sql, binds, { autoCommit: true, ...opts });

/** ORA-12899: teks melebihi ukuran kolom (kolom dihitung dalam byte, validasi zod dalam karakter). */
export const isValueTooLong = (err) => err?.errorNum === 12899;

/** ORA-00001 (unique constraint) — opsional dicocokkan dengan nama index/constraint. */
export const isUniqueViolation = (err, constraint) =>
  err?.errorNum === 1 && (!constraint || new RegExp(constraint, 'i').test(err.message ?? ''));
