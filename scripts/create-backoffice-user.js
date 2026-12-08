// Buat akun backoffice (VERIFIER / SUPER_ADMIN). Kontrak tidak punya endpoint registrasi backoffice,
// jadi akun dibuat lewat skrip ini.
// Pemakaian:
//   npm run user:backoffice -- --email vera@wondr.id --name "Vera Verifikator" --password rahasia123 [--role SUPER_ADMIN]
import { randomUUID } from 'node:crypto';
import { parseArgs } from 'node:util';
import { closeOraclePool, initOraclePool, query } from '../src/lib/oracle.js';
import { hashPassword } from '../src/utils/password.js';

const { values } = parseArgs({
  options: {
    email: { type: 'string' },
    name: { type: 'string' },
    password: { type: 'string' },
    role: { type: 'string', default: 'VERIFIER' },
  },
});

const fail = (msg) => {
  console.error(msg);
  process.exit(1);
};

const email = values.email?.trim().toLowerCase();
if (!email || !values.name || !values.password) {
  fail('Wajib: --email, --name, --password. Opsional: --role VERIFIER|SUPER_ADMIN');
}
if (!['VERIFIER', 'SUPER_ADMIN'].includes(values.role)) fail('--role harus VERIFIER atau SUPER_ADMIN');
if (!/^(?=.*[A-Za-z])(?=.*[0-9]).{8,128}$/.test(values.password)) {
  fail('Password minimal 8 karakter, berisi huruf dan angka');
}

await initOraclePool();
try {
  const id = randomUUID();
  await query(
    `INSERT INTO users (id, role, name, email, password_hash, is_verified)
     VALUES (:id, :role, :name, :email, :hash, 1)`,
    { id, role: values.role, name: values.name.trim(), email, hash: await hashPassword(values.password) },
  );
  console.log(`Akun ${values.role} dibuat: ${email} (id ${id})`);
} catch (err) {
  if (err.errorNum === 1) fail(`Email ${email} sudah terdaftar`);
  throw err;
} finally {
  await closeOraclePool();
}
