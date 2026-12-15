// Migration runner sederhana untuk Oracle (file .sql, bagian migrate:up / migrate:down).
// Pemakaian: node scripts/migrate.js [up|down|status]
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { closeOraclePool, getPool, initOraclePool, query } from '../src/lib/oracle.js';

const MIGRATIONS_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'migrations');

// Buat tabel ledger bila belum ada (ORA-00955 = sudah ada → diabaikan).
const ensureLedger = async () => {
  const conn = await getPool().getConnection();
  try {
    await conn.execute(
      `BEGIN
         EXECUTE IMMEDIATE 'CREATE TABLE schema_migrations (name VARCHAR2(255) PRIMARY KEY, applied_at TIMESTAMP DEFAULT SYS_EXTRACT_UTC(SYSTIMESTAMP))';
       EXCEPTION WHEN OTHERS THEN IF SQLCODE != -955 THEN RAISE; END IF;
       END;`,
      {},
      { autoCommit: true },
    );
  } finally {
    await conn.close();
  }
};

// Pisahkan bagian up/down, buang baris komentar, pecah per-statement pada ';'.
// Blok PL/SQL (diawali BEGIN/DECLARE) ditutup dengan baris berisi '/' saja (konvensi SQL*Plus) dan
// dieksekusi utuh, karena di dalamnya ada ';'. File tanpa baris '/' diproses persis seperti sebelumnya.
export const parseMigration = (sql) => {
  const [, upBlock = '', downBlock = ''] = sql.match(/--\s*migrate:up([\s\S]*?)--\s*migrate:down([\s\S]*)/i) || [];
  const statements = (block) =>
    block
      .split('\n')
      .filter((line) => !line.trim().startsWith('--'))
      .join('\n')
      .split(/^\s*\/\s*$/m)
      .flatMap((chunk) => (/^\s*(BEGIN|DECLARE)\b/i.test(chunk) ? [chunk] : chunk.split(';')))
      .map((s) => s.trim())
      .filter(Boolean);
  return { up: statements(upBlock), down: statements(downBlock) };
};

const getApplied = async () => {
  const res = await query('SELECT name FROM schema_migrations ORDER BY name');
  return res.rows.map((r) => r.NAME);
};

const runStatements = async (conn, statements) => {
  for (const stmt of statements) await conn.execute(stmt);
};

const up = async () => {
  await ensureLedger();
  const applied = new Set(await getApplied());
  const files = (await readdir(MIGRATIONS_DIR)).filter((f) => f.endsWith('.sql')).sort();
  let count = 0;
  for (const file of files) {
    if (applied.has(file)) continue;
    const { up: statements } = parseMigration(await readFile(path.join(MIGRATIONS_DIR, file), 'utf8'));
    const conn = await getPool().getConnection();
    try {
      await runStatements(conn, statements);
      await conn.execute('INSERT INTO schema_migrations (name) VALUES (:1)', [file]);
      await conn.commit();
      console.log('UP  ', file);
      count++;
    } catch (err) {
      await conn.rollback().catch(() => {});
      throw new Error(`Migrasi gagal di ${file}: ${err.message}`, { cause: err });
    } finally {
      await conn.close();
    }
  }
  console.log(count ? `${count} migrasi diterapkan.` : 'Sudah mutakhir.');
};

const down = async () => {
  await ensureLedger();
  const applied = await getApplied();
  if (!applied.length) return console.log('Tidak ada migrasi untuk di-rollback.');
  const last = applied[applied.length - 1];
  const { down: statements } = parseMigration(await readFile(path.join(MIGRATIONS_DIR, last), 'utf8'));
  const conn = await getPool().getConnection();
  try {
    await runStatements(conn, statements);
    await conn.execute('DELETE FROM schema_migrations WHERE name = :1', [last]);
    await conn.commit();
    console.log('DOWN', last);
  } finally {
    await conn.close();
  }
};

const main = async () => {
  const cmd = process.argv[2] || 'up';
  await initOraclePool();
  try {
    if (cmd === 'up') await up();
    else if (cmd === 'down') await down();
    else if (cmd === 'status') console.log((await getApplied()).join('\n') || '(kosong)');
    else {
      console.error('Perintah tidak dikenal. Pakai: up | down | status');
      process.exitCode = 1;
    }
  } finally {
    await closeOraclePool();
  }
};

// Jalankan CLI hanya bila file ini dieksekusi langsung (bukan diimpor uji unit parseMigration).
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
}
