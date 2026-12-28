// Seeder data demo POS + laporan keuangan untuk SATU merchant yang sudah ada.
//
// Membuat (dalam satu transaksi, semua ID berawalan 5eedda7a- agar bisa dihapus lagi):
//   - opsional outlet tambahan (--outlets N): kode <merchant>-NN, NMID, QRIS statis, riwayat CREATE, rekening pencairan
//   - mode POS: kasir per outlet sampai --cashiers (default 2), shift pagi/siang; owner sesekali ikut melayani
//   - per outlet: kategori & ±35 produk warung kopi/makan + foto produk (diunggah ke storage produk), harga jual + HPP,
//     sebagian stok terbatas, beberapa stok menipis; outlet tambahan punya variasi menu, harga & keramaian
//   - riwayat order POS harian (CASH & QRIS; PAID / EXPIRED / CANCELLED / REFUNDED, diskon, kembalian)
//     dengan pola jam sibuk, akhir pekan lebih ramai, tren naik & efek tanggal gajian
//   - pembayaran POS + QRIS statis + Terima Pembayaran (MDR dihitung dari REF_MDR_TARIFFS sesuai tanggal)
//   - riwayat stok (IN awal, restock, SALE, RELEASE, REFUND)
//   - settlement harian per outlet sesuai SETTLEMENT_WINDOWS_WIB + mutasi rekening simulasi (saldo disesuaikan)
//
// Mode --only static-qris: TANPA produk/order/stok — hanya transaksi QRIS statis (pelanggan scan stiker)
// + settlement-nya, cocok untuk merchant yang hanya memakai QRIS.
//
// Settlement hanya dibuat untuk periode SEBELUM settlement asli pertama outlet; pembayaran QRIS sesudahnya
// dibiarkan belum disettle agar job settlement aplikasi memprosesnya sendiri (bisa dilihat live saat demo).
//
// Pemakaian:
//   npm run seed:pos                                          # merchant default, 1 Okt 2026 s.d. sekarang
//   npm run seed:pos -- --months 3 --outlets 2                # 3 bulan ke belakang, outlet utama + 2 outlet baru
//   npm run seed:pos -- --months 3 --no-images                # tanpa unggah foto produk
//   npm run seed:pos -- --months 3 --cashiers 3               # min. 3 kasir per outlet (default 2; 0 = pakai yang ada)
//   npm run seed:pos -- --months 3 --cashier-password Rahasia123   # password login kasir baru (default kasir12345)
//   npm run seed:qris -- --months 3                           # QRIS statis saja (= --only static-qris)
//   npm run seed:qris -- --months 3 --static-per-day 20-50 --outlets 1
//   npm run seed:pos -- --dry-run                             # hitung & tampilkan ringkasan tanpa menulis DB/storage
//   npm run seed:pos -- --reset                               # hapus data seed (termasuk outlet & foto) lalu buat ulang
//   npm run seed:pos -- --reset-only                          # hanya hapus data seed
//   npm run seed:pos -- --merchant <uuid> --from 2026-09-01 --seed 7
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import oracledb from 'oracledb';
import { env } from '../src/config/env.js';
import { closeOraclePool, initOraclePool, query, withTransaction } from '../src/lib/oracle.js';
import { deleteFile, putFile } from '../src/lib/storage.js';
import { computeMdr } from '../src/modules/payments/payments.constants.js';
import { hashPassword } from '../src/utils/password.js';
import { buildStaticEmv } from '../src/utils/qris.js';
import { maskEncrypted } from '../src/utils/sensitive.js';

const { values: args } = parseArgs({
  allowNegative: true, // --no-images
  options: {
    merchant: { type: 'string', default: 'cb22add6-2cb6-42cf-86f8-05e2c87c0da6' },
    from: { type: 'string' }, // tanggal WIB pertama (default 2026-10-01)
    months: { type: 'string' }, // alternatif --from: N bulan ke belakang dari --to/sekarang
    to: { type: 'string' }, // ISO; default = sekarang
    seed: { type: 'string', default: '42' },
    only: { type: 'string', default: 'pos' }, // pos | static-qris
    outlets: { type: 'string', default: '0' }, // jumlah outlet tambahan yang dibuat
    'static-per-day': { type: 'string' }, // "N" atau "MIN-MAX" transaksi QRIS statis per outlet per hari
    images: { type: 'boolean', default: true },
    cashiers: { type: 'string', default: '2' }, // minimal kasir aktif per outlet (mode POS); kekurangan dibuat seeder
    'cashier-password': { type: 'string', default: 'kasir12345' },
    reset: { type: 'boolean', default: false },
    'reset-only': { type: 'boolean', default: false },
    'dry-run': { type: 'boolean', default: false },
  },
});

const SEED_PREFIX = '5eedda7a-';
const sid = () => `${SEED_PREFIX}${randomUUID().slice(9)}`;
const WIB_MS = 7 * 3600 * 1000;
const DAY_MS = 86_400_000;
const MIN_MS = 60_000;
const MAX_OUTLETS = 10; // BC-47, sama dengan outlets.service.js
const IMAGE_DIR = new URL('./seed-assets/products/', import.meta.url);

const fail = (msg) => {
  console.error(`Seeder gagal: ${msg}`);
  process.exit(1);
};

// ---------- argumen ----------
const MODE = args.only;
if (!['pos', 'static-qris'].includes(MODE)) fail('--only harus "pos" atau "static-qris"');
const POS = MODE === 'pos';

const extraOutlets = Number(args.outlets);
if (!Number.isInteger(extraOutlets) || extraOutlets < 0 || extraOutlets > MAX_OUTLETS - 1) {
  fail(`--outlets harus bilangan 0–${MAX_OUTLETS - 1}`);
}

const minCashiers = Number(args.cashiers);
if (!Number.isInteger(minCashiers) || minCashiers < 0 || minCashiers > 6) fail('--cashiers harus bilangan 0–6');
if (!/^(?=.*[A-Za-z])(?=.*[0-9]).{8,128}$/.test(args['cashier-password'])) {
  fail('--cashier-password minimal 8 karakter, berisi huruf dan angka');
}

const endAt = args.to ? new Date(args.to) : new Date(Date.now() - 5 * MIN_MS);
if (Number.isNaN(endAt.getTime())) fail('--to tidak valid');

if (args.from && args.months) fail('pakai salah satu: --from atau --months');
let fromYmd = args.from ?? '2026-10-01';
if (args.months) {
  const n = Number(args.months);
  if (!Number.isInteger(n) || n < 1 || n > 24) fail('--months harus bilangan 1–24');
  const d = new Date(endAt.getTime() + WIB_MS);
  d.setUTCMonth(d.getUTCMonth() - n);
  fromYmd = d.toISOString().slice(0, 10);
}
if (!/^\d{4}-\d{2}-\d{2}$/.test(fromYmd)) fail('--from harus YYYY-MM-DD');

const parseRange = (s) => {
  const m = /^(\d+)(?:-(\d+))?$/.exec(s ?? '');
  if (!m) return null;
  const [a, b] = [Number(m[1]), Number(m[2] ?? m[1])];
  return a <= b ? [a, b] : null;
};
let staticRange = null; // null = pola bawaan mode POS (0–4 per hari)
if (args['static-per-day']) {
  staticRange = parseRange(args['static-per-day']);
  if (!staticRange) fail('--static-per-day harus "N" atau "MIN-MAX", mis. 15-40');
} else if (!POS) {
  staticRange = [15, 40];
}

// ---------- PRNG deterministik (hasil sama untuk --seed yang sama) ----------
let prngState = Number(args.seed) >>> 0 || 42;
const rand = () => {
  prngState = (prngState + 0x6d2b79f5) >>> 0;
  let t = prngState;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const randInt = (min, max) => min + Math.floor(rand() * (max - min + 1));
const chance = (p) => rand() < p;
const pick = (arr) => arr[Math.floor(rand() * arr.length)];
const weighted = (items, w = (x) => x.weight) => {
  const total = items.reduce((s, x) => s + w(x), 0);
  let r = rand() * total;
  for (const x of items) {
    r -= w(x);
    if (r <= 0) return x;
  }
  return items[items.length - 1];
};
const digits = (n) => Array.from({ length: n }, () => randInt(0, 9)).join('');
const hex = (n) => Array.from({ length: n }, () => randInt(0, 15).toString(16)).join('');
const round500 = (n) => Math.round(n / 500) * 500;

// ---------- waktu ----------
const iso = (ms) => new Date(ms).toISOString();
/** 00:00 WIB tanggal "YYYY-MM-DD" dalam epoch ms UTC. */
const wibMidnight = (ymd) => Date.parse(`${ymd}T00:00:00.000Z`) - WIB_MS;
const wibYmd = (ms) => new Date(ms + WIB_MS).toISOString().slice(0, 10);
const wibStamp = (ms) => new Date(ms + WIB_MS).toISOString().slice(2, 19).replace(/[-T:]/g, ''); // YYMMDDHHmmss
const rp = (n) => `Rp${Math.round(n).toLocaleString('id-ID')}`;

// ---------- katalog ----------
// [nama, kategori, harga jual, HPP, bobot popularitas, stok? {init, min}]
const CATALOG = [
  ['Kopi Susu Gula Aren', 'Kopi', 18000, 7000, 10],
  ['Americano', 'Kopi', 15000, 5000, 5],
  ['Cappuccino', 'Kopi', 25000, 9000, 5],
  ['Es Kopi Hitam', 'Kopi', 12000, 4000, 4],
  ['Kopi Tubruk', 'Kopi', 10000, 3000, 3],
  ['Vietnam Drip', 'Kopi', 20000, 7000, 2],
  ['Caramel Macchiato', 'Kopi', 28000, 10500, 3],
  ['Es Teh Manis', 'Non-Kopi', 6000, 1500, 9],
  ['Teh Tarik', 'Non-Kopi', 12000, 4000, 4],
  ['Matcha Latte Dingin', 'Non-Kopi', 25000, 10000, 4],
  ['Coklat Panas', 'Non-Kopi', 18000, 7000, 3],
  ['Jeruk Peras', 'Non-Kopi', 10000, 4000, 4],
  ['Lemon Tea', 'Non-Kopi', 10000, 3500, 3],
  ['Nasi Goreng Spesial', 'Makanan Berat', 25000, 11000, 7],
  ['Mie Goreng Jawa', 'Makanan Berat', 22000, 9000, 5],
  ['Nasi Ayam Geprek', 'Makanan Berat', 23000, 10000, 7],
  ['Nasi Uduk Komplit', 'Makanan Berat', 20000, 9000, 4],
  ['Soto Ayam', 'Makanan Berat', 20000, 8500, 4],
  ['Indomie Telur Kornet', 'Makanan Berat', 15000, 6000, 5],
  ['Pisang Goreng Keju', 'Camilan', 15000, 6000, 4],
  ['Roti Bakar Coklat Keju', 'Camilan', 18000, 7000, 4],
  ['Kentang Goreng', 'Camilan', 15000, 6000, 4],
  ['Tahu Crispy', 'Camilan', 10000, 4000, 3],
  ['Cireng Rujak', 'Camilan', 12000, 4500, 3],
  ['Croissant Butter', 'Camilan', 22000, 12000, 3, { init: 24, min: 6, restockTo: 24, stopRestockDays: 3 }],
  ['Donat Gula Halus', 'Camilan', 8000, 3500, 3, { init: 30, min: 8, restockTo: 30 }],
  ['Air Mineral 600ml', 'Minuman Kemasan', 5000, 2500, 5, { init: 48, min: 12, restockTo: 48 }],
  ['Teh Botol Sosro 450ml', 'Minuman Kemasan', 6000, 3500, 3, { init: 36, min: 10, restockTo: 36 }],
  ['Coca-Cola Kaleng 330ml', 'Minuman Kemasan', 8000, 5500, 2, { init: 24, min: 6, restockTo: 24, stopRestockDays: 4 }],
  ['Pocari Sweat 500ml', 'Minuman Kemasan', 9000, 6000, 2, { init: 24, min: 6, restockTo: 24 }],
  ['Susu UHT Coklat 200ml', 'Minuman Kemasan', 7000, 4500, 2, { init: 30, min: 8, restockTo: 30 }],
  ['Paket Nasi Goreng + Es Teh', 'Paket Hemat', 28000, 12500, 3],
  ['Paket Kopi Susu + Pisang Goreng', 'Paket Hemat', 30000, 13000, 2],
  ['Paket Geprek + Teh Tarik', 'Paket Hemat', 32000, 14000, 2],
];
const INACTIVE = [['Es Kopi Pandan (Musiman)', 'Kopi', 22000, 8000]];

const DESCRIPTIONS = {
  Kopi: 'Espresso house blend, bisa panas atau dingin.',
  'Non-Kopi': 'Minuman segar tanpa kopi.',
  'Makanan Berat': 'Porsi kenyang, dimasak saat dipesan.',
  Camilan: 'Teman ngopi dan nongkrong.',
  'Minuman Kemasan': 'Minuman kemasan dingin dari kulkas.',
  'Paket Hemat': 'Lebih hemat dibanding beli satuan.',
};

// Outlet tambahan: [nama outlet (≤40 byte), alamat].
const OUTLET_AREAS = [
  ['Cabang Dago', 'Jl. Ir. H. Juanda No. 112'],
  ['Cabang Kemang', 'Jl. Kemang Raya No. 27'],
  ['Cabang Margonda', 'Jl. Margonda Raya No. 358'],
  ['Cabang Tebet', 'Jl. Tebet Raya No. 45'],
  ['Cabang BSD', 'Jl. Pahlawan Seribu Blok C No. 8'],
  ['Cabang Bintaro', 'Jl. Bintaro Utama 3A No. 19'],
  ['Cabang Rawamangun', 'Jl. Pemuda No. 66'],
  ['Cabang Sudirman', 'Jl. Jend. Sudirman Kav. 21'],
  ['Cabang Cikini', 'Jl. Cikini Raya No. 41'],
];

// Bobot jam (WIB) untuk order POS & QRIS statis.
const HOUR_WEIGHTS = { 7: 3, 8: 5, 9: 4, 10: 3, 11: 6, 12: 10, 13: 8, 14: 4, 15: 4, 16: 6, 17: 7, 18: 8, 19: 9, 20: 6, 21: 3 };
const HOURS = Object.entries(HOUR_WEIGHTS).map(([h, weight]) => ({ h: Number(h), weight }));
const ISSUERS = ['wondr by BNI', 'wondr by BNI', 'GoPay', 'OVO', 'DANA', 'ShopeePay', 'BCA mobile', 'Livin by Mandiri', 'Bank Simulator'];
const REFUND_REASONS = ['Pesanan salah input', 'Pelanggan batal, produk belum dibuat', 'Produk habis setelah dibayar', 'Double input oleh kasir'];
const ORDER_NOTES = ['Meja 2', 'Meja 5', 'Take away', 'Less sugar', 'Tidak pedas', 'Pedas level 3', 'Bungkus terpisah', 'Es dikit'];
const STATIC_NOTES = [null, null, null, 'Bayar utang kemarin', 'Titip bayar', 'Pesanan katering'];

// Nama kasir seed (dipakai berurutan lintas outlet agar tiap kasir unik).
const CASHIER_NAMES = ['Rina Marlina', 'Dimas Saputra', 'Sari Wulandari', 'Bayu Pratama', 'Putri Ayu', 'Agus Setiawan',
  'Wulan Sari', 'Fajar Nugroho', 'Nita Anggraini', 'Yoga Permana', 'Dewi Lestari', 'Rizky Ramadhan', 'Intan Permata',
  'Hendra Wijaya', 'Mega Puspita', 'Andi Kurniawan', 'Lia Amelia', 'Taufik Hidayat', 'Siti Nurhaliza', 'Galih Prakoso'];

// Sama dengan cashierUsername di pos.service.js (AUTH-05): <kodemerchant>.<slug nama>[.<n>], maks 50 karakter.
const slug = (value) =>
  value.normalize('NFKD').replace(/\p{Diacritic}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '.').replace(/^\.+|\.+$/g, '') || 'kasir';
const cashierUsername = (merchantCode, name, suffix = 1) => {
  const tail = suffix === 1 ? '' : `.${suffix}`;
  const prefix = `${merchantCode.toLowerCase()}.`;
  const available = Math.max(1, 50 - prefix.length - tail.length);
  return `${prefix}${slug(name).slice(0, available).replace(/\.+$/g, '') || 'kasir'}${tail}`;
};

const sanitizeDisplay = (s) => (s ?? '').replace(/[^A-Za-z0-9 .,-]/g, '').replace(/\s+/g, ' ').trim() || 'Outlet';
const safeMask = (enc) => {
  try {
    return enc ? maskEncrypted(enc) : null;
  } catch {
    return null;
  }
};
// Sama dengan pos.service.js: URL publik = R2_PUBLIC_URL_PRODUCTS + file_key (null bila env kosong → signed URL).
const publicImageUrl = (fileKey) => {
  if (!env.storage.publicUrlProducts) return null;
  const base = env.storage.publicUrlProducts.replace(/\/$/, '');
  return `${base}/${fileKey.split('/').map(encodeURIComponent).join('/')}`;
};

// ---------- helper insert massal ----------
/**
 * cols: { NAMA_KOLOM: 'str' | 'num' | 'ts' }. Nilai 'ts' = string ISO UTC.
 */
const insertMany = async (conn, table, cols, rows) => {
  if (!rows.length) return;
  const names = Object.keys(cols);
  const values = names.map((n) =>
    cols[n] === 'ts' ? `TO_TIMESTAMP(:${n}, 'YYYY-MM-DD"T"HH24:MI:SS.FF3"Z"')` : `:${n}`,
  );
  const sql = `INSERT INTO ${table} (${names.join(', ')}) VALUES (${values.join(', ')})`;
  const bindDefs = Object.fromEntries(
    names.map((n) => [n, cols[n] === 'num' ? { type: oracledb.NUMBER } : { type: oracledb.STRING, maxSize: 4000 }]),
  );
  const binds = rows.map((r) => Object.fromEntries(names.map((n) => [n, r[n] ?? null])));
  for (let i = 0; i < binds.length; i += 1000) {
    await conn.executeMany(sql, binds.slice(i, i + 1000), { bindDefs });
  }
};

// ---------- reset ----------
// Settlement seed milik merchant ini (dipakai untuk membatasi mutasi rekening yang dikembalikan/dihapus).
const SEED_STL_SQL = 'SELECT id FROM settlements WHERE merchant_id = :merchantId AND id LIKE :seedLike';

const resetSeed = async (conn, merchant) => {
  const m = { merchantId: merchant.ID, seedLike: `${SEED_PREFIX}%` };

  // Kembalikan saldo & balance_after mutasi lain di tiap rekening yang menerima mutasi seed merchant ini.
  const { rows: accRows } = await conn.execute(
    `SELECT DISTINCT sim_account_id AS id FROM sim_account_mutations
     WHERE id LIKE :seedLike AND settlement_id IN (${SEED_STL_SQL})`,
    m,
  );
  for (const { ID: accountId } of accRows) {
    const b = { ...m, accountId };
    await conn.execute(
      `UPDATE sim_account_mutations x
       SET balance_after = balance_after - (
         SELECT NVL(SUM(s.amount), 0) FROM sim_account_mutations s
         WHERE s.sim_account_id = x.sim_account_id AND s.id LIKE :seedLike
           AND s.settlement_id IN (${SEED_STL_SQL}) AND s.created_at < x.created_at)
       WHERE x.sim_account_id = :accountId
         AND NOT (x.id LIKE :seedLike AND x.settlement_id IN (${SEED_STL_SQL}))`,
      b,
    );
    await conn.execute(
      `UPDATE sim_accounts SET balance = balance - (
         SELECT NVL(SUM(amount), 0) FROM sim_account_mutations
         WHERE sim_account_id = :accountId AND id LIKE :seedLike AND settlement_id IN (${SEED_STL_SQL})),
         updated_at = SYS_EXTRACT_UTC(SYSTIMESTAMP)
       WHERE id = :accountId`,
      b,
    );
  }

  // Berkas foto produk seed dihapus dari storage SETELAH commit (lihat pemanggil).
  const { rows: imgRows } = await conn.execute(
    `SELECT file_key FROM product_images
     WHERE product_id IN (SELECT id FROM products WHERE merchant_id = :merchantId AND id LIKE :seedLike)`,
    m,
  );

  const steps = [
    ['sim_account_mutations', `DELETE FROM sim_account_mutations WHERE id LIKE :seedLike AND settlement_id IN (${SEED_STL_SQL})`],
    ['order_items', `DELETE FROM order_items WHERE order_id LIKE :seedLike AND :merchantId IS NOT NULL`],
    // Order asli yang memakai produk seed: lepas tautannya (nama & harga tetap di order) agar FK tidak menolak hapus produk.
    ['order_items (order asli dilepas)', `UPDATE order_items SET product_id = NULL WHERE product_id LIKE :seedLike
                    AND order_id IN (SELECT id FROM orders WHERE merchant_id = :merchantId)`],
    ['stock_history', `DELETE FROM stock_history WHERE merchant_id = :merchantId AND (id LIKE :seedLike OR product_id LIKE :seedLike)`],
    ['orders', `DELETE FROM orders WHERE merchant_id = :merchantId AND id LIKE :seedLike`],
    ['payments', `DELETE FROM payments WHERE merchant_id = :merchantId AND id LIKE :seedLike`],
    ['settlements', `DELETE FROM settlements WHERE merchant_id = :merchantId AND id LIKE :seedLike`],
    ['product_images', `DELETE FROM product_images WHERE product_id IN
                        (SELECT id FROM products WHERE merchant_id = :merchantId AND id LIKE :seedLike)`],
    ['outlet_product_stock', `DELETE FROM outlet_product_stock WHERE merchant_id = :merchantId AND product_id LIKE :seedLike`],
    // Paket buatan pengguna yang memakai produk seed sebagai komponen ikut kehilangan baris isinya (FK, PRD-12).
    ['bundle_components', `DELETE FROM bundle_components WHERE (bundle_id LIKE :seedLike OR component_id LIKE :seedLike)
                           AND :merchantId IS NOT NULL`],
    ['products', `DELETE FROM products WHERE merchant_id = :merchantId AND id LIKE :seedLike`],
    ['categories', `DELETE FROM categories c WHERE c.merchant_id = :merchantId AND c.id LIKE :seedLike
                    AND NOT EXISTS (SELECT 1 FROM products p WHERE p.category_id = c.id)`],
    // Outlet seed: kasir yang sempat dipindah ke outlet seed dikembalikan ke outlet utama.
    ['users (kasir dipindah ke outlet utama)', `UPDATE users SET outlet_id =
                    (SELECT id FROM outlets WHERE merchant_id = :merchantId AND is_primary = 1)
                    WHERE merchant_id = :merchantId AND outlet_id LIKE :seedLike`],
    // Kasir seed: riwayat login/sesi/notifikasi dihapus dulu (FK). Kasir seed yang sempat dipakai untuk order
    // asli tidak bisa dihapus (FK orders) → dinonaktifkan saja.
    ['sessions (kasir seed)', `DELETE FROM sessions WHERE user_id IN
                    (SELECT id FROM users WHERE merchant_id = :merchantId AND id LIKE :seedLike)`],
    ['login_history (kasir seed)', `DELETE FROM login_history WHERE user_id IN
                    (SELECT id FROM users WHERE merchant_id = :merchantId AND id LIKE :seedLike)`],
    ['notifications (kasir seed)', `DELETE FROM notifications WHERE user_id IN
                    (SELECT id FROM users WHERE merchant_id = :merchantId AND id LIKE :seedLike)`],
    ['users (kasir seed)', `DELETE FROM users u WHERE u.merchant_id = :merchantId AND u.id LIKE :seedLike
                    AND NOT EXISTS (SELECT 1 FROM orders o WHERE o.cashier_user_id = u.id)`],
    ['users (kasir seed dinonaktifkan)', `UPDATE users SET is_active = 0
                    WHERE merchant_id = :merchantId AND id LIKE :seedLike`],
    ['qris_static', `DELETE FROM qris_static WHERE merchant_id = :merchantId AND outlet_id LIKE :seedLike`],
    ['outlet_change_history', `DELETE FROM outlet_change_history WHERE outlet_id IN
                    (SELECT id FROM outlets WHERE merchant_id = :merchantId AND id LIKE :seedLike)`],
    ['outlets', `DELETE FROM outlets WHERE merchant_id = :merchantId AND id LIKE :seedLike`],
  ];
  const counts = {};
  for (const [name, sql] of steps) {
    const r = await conn.execute(sql, m);
    counts[name] = r.rowsAffected ?? 0;
  }
  return { counts, fileKeys: imgRows.map((r) => r.FILE_KEY) };
};

// ---------- main ----------
await initOraclePool();
const uploadedKeys = [];
let committed = false;
try {
  const merchantId = args.merchant;
  const { rows: mRows } = await query(
    `SELECT id, business_name, display_name_qris, merchant_code, mid, mcc, city_code, owner_user_id, scale,
            settlement_account_id, TO_CHAR(created_at, 'YYYY-MM-DD"T"HH24:MI:SS.FF3"Z"') AS created_at
     FROM merchants WHERE id = :merchantId`,
    { merchantId },
  );
  const merchant = mRows[0];
  if (!merchant) fail(`merchant ${merchantId} tidak ditemukan`);

  if (args.reset || args['reset-only']) {
    if (args['dry-run']) {
      console.log('--dry-run: reset dilewati.');
    } else {
      const { counts, fileKeys } = await withTransaction((conn) => resetSeed(conn, merchant));
      for (const key of fileKeys) await deleteFile({ bucket: env.storage.buckets.products, key });
      console.log('Data seed lama dihapus:', { ...counts, 'berkas foto (storage)': fileKeys.length });
    }
    if (args['reset-only']) process.exit(0);
  }

  const seedLike = `${SEED_PREFIX}%`;
  const { rows: seededRows } = await query(
    `SELECT (SELECT COUNT(*) FROM products WHERE merchant_id = :merchantId AND id LIKE :seedLike)
          + (SELECT COUNT(*) FROM payments WHERE merchant_id = :merchantId AND id LIKE :seedLike)
          + (SELECT COUNT(*) FROM outlets WHERE merchant_id = :merchantId AND id LIKE :seedLike) AS n FROM dual`,
    { merchantId, seedLike },
  );
  if (Number(seededRows[0].N) > 0 && !args['dry-run']) {
    fail('data seed sudah ada untuk merchant ini. Jalankan dengan --reset untuk membuat ulang.');
  }

  // ---------- outlet ----------
  const { rows: outletRows } = await query(
    `SELECT id, code, name, status, is_primary, settlement_account_id, city_code, latitude, longitude
     FROM outlets WHERE merchant_id = :merchantId ORDER BY is_primary DESC, created_at`,
    { merchantId },
  );
  const baseOutlet = outletRows.find((o) => o.STATUS === 'ACTIVE');
  if (!baseOutlet) fail('merchant belum punya outlet ACTIVE (jalankan npm run outlet:backfill dulu)');
  if (outletRows.length + extraOutlets > MAX_OUTLETS) {
    fail(`merchant sudah punya ${outletRows.length} outlet; maksimal ${MAX_OUTLETS} (BC-47)`);
  }

  const fromMs = wibMidnight(fromYmd);
  const endMs = endAt.getTime();
  if (fromMs >= endMs) fail('--from harus sebelum --to');
  const catalogCreatedMs = fromMs - 3 * DAY_MS + 9 * 3600 * 1000;
  const outletCreatedMs = catalogCreatedMs - DAY_MS;

  const accountCache = new Map();
  const getAccount = async (id) => {
    if (!id) return null;
    if (!accountCache.has(id)) {
      const { rows } = await query('SELECT id, account_no_enc, holder_name FROM sim_accounts WHERE id = :id', { id });
      accountCache.set(id, rows[0] ?? null);
    }
    return accountCache.get(id);
  };

  const newOutlets = [];
  const newQris = [];
  const newOutletHistory = [];
  if (extraOutlets) {
    if (!merchant.MERCHANT_CODE) fail('merchant belum punya kode merchant (belum disetujui backoffice?)');
    const takenNames = new Set(outletRows.map((o) => o.NAME.toLowerCase()));
    const areas = OUTLET_AREAS.filter(([name]) => !takenNames.has(name.toLowerCase()));
    if (areas.length < extraOutlets) fail(`nama outlet contoh tidak cukup (tersisa ${areas.length})`);

    const { rows: codeRows } = await query('SELECT code FROM outlets WHERE code LIKE :p', { p: `${merchant.MERCHANT_CODE}-%` });
    let suffix = Math.max(0, ...codeRows.map((r) => Number(r.CODE.split('-').at(-1)) || 0));
    const cityCode = baseOutlet.CITY_CODE ?? merchant.CITY_CODE ?? null;
    const { rows: cityRows } = cityCode
      ? await query('SELECT qris_label FROM ref_cities WHERE code = :code', { code: cityCode })
      : { rows: [] };
    const cityLabel = cityRows[0]?.QRIS_LABEL ?? null;
    const baseDisplay = sanitizeDisplay(merchant.DISPLAY_NAME_QRIS ?? merchant.BUSINESS_NAME);
    const settlementAccountId = baseOutlet.SETTLEMENT_ACCOUNT_ID ?? merchant.SETTLEMENT_ACCOUNT_ID ?? null;
    const account = await getAccount(settlementAccountId);
    const usedNmid = new Set();
    const nmidTaken = async (nmid) => {
      if (usedNmid.has(nmid)) return true;
      const { rows } = await query('SELECT COUNT(*) AS n FROM outlets WHERE nmid = :nmid', { nmid });
      return Number(rows[0].N) > 0;
    };
    const jitter = (v) => (v == null ? null : Number((Number(v) + (rand() - 0.5) * 0.08).toFixed(6)));

    for (let i = 0; i < extraOutlets; i += 1) {
      const [name, address] = areas[i];
      let nmid;
      do nmid = `ID10${digits(11)}`;
      while (await nmidTaken(nmid));
      usedNmid.add(nmid);
      const short = name.replace(/^Cabang /, '');
      const display = `${baseDisplay.slice(0, Math.max(1, 24 - short.length)).trim()} ${short}`.slice(0, 25);
      const outlet = {
        ID: sid(), MERCHANT_ID: merchantId, CODE: `${merchant.MERCHANT_CODE}-${String(++suffix).padStart(2, '0')}`,
        NAME: name, DISPLAY_NAME_QRIS: display, ADDRESS: address, CITY_CODE: cityCode,
        LATITUDE: jitter(baseOutlet.LATITUDE), LONGITUDE: jitter(baseOutlet.LONGITUDE), NMID: nmid,
        SETTLEMENT_ACCOUNT_ID: settlementAccountId, STATUS: 'ACTIVE', IS_PRIMARY: 0, VERSION: 1,
        CREATED_AT: iso(outletCreatedMs), UPDATED_AT: iso(outletCreatedMs),
      };
      newOutlets.push(outlet);
      newQris.push({
        ID: sid(), MERCHANT_ID: merchantId,
        QR_STRING: buildStaticEmv({ nmid, merchantName: display, city: cityLabel, mcc: merchant.MCC }),
        NMID: nmid, MID: merchant.MID, MCC: merchant.MCC, CITY: cityLabel, OUTLET_ID: outlet.ID,
        CREATED_AT: iso(outletCreatedMs),
      });
      newOutletHistory.push({
        ID: sid(), OUTLET_ID: outlet.ID, CHANGE_TYPE: 'CREATE',
        AFTER_JSON: JSON.stringify({
          name, displayNameQris: display, cityCode, settlementAccount: safeMask(account?.ACCOUNT_NO_ENC),
        }),
        ACTOR: merchant.OWNER_USER_ID, OTP_VERIFIED_AT: iso(outletCreatedMs), CREATED_AT: iso(outletCreatedMs),
      });
    }
  }

  // Konteks per outlet: outlet utama (yang sudah ada) + outlet seed baru dengan keramaian lebih rendah.
  const { rows: staffRows } = await query(
    `SELECT id, role, name, outlet_id FROM users
     WHERE merchant_id = :merchantId AND role IN ('OWNER','CASHIER') AND is_active = 1`,
    { merchantId },
  );
  const owner = staffRows.find((u) => u.ID === merchant.OWNER_USER_ID) ?? { ID: merchant.OWNER_USER_ID };
  const ctxs = [
    { outlet: baseOutlet, isNew: false, volume: 1 },
    ...newOutlets.map((outlet) => ({ outlet, isNew: true, volume: 0.5 + rand() * 0.4 })),
  ];
  for (const ctx of ctxs) {
    ctx.cashiers = staffRows.filter(
      (u) => u.ROLE === 'CASHIER' && (u.OUTLET_ID === ctx.outlet.ID || (!u.OUTLET_ID && ctx.outlet.IS_PRIMARY === 1)),
    );
  }

  // Kasir per outlet (mode POS): lengkapi sampai --cashiers kasir aktif; kekurangannya dibuat sebagai akun seed
  // (bisa login dengan --cashier-password, tanpa wajib ganti password) agar order tidak semuanya atas nama owner.
  const newCashiers = [];
  if (POS && minCashiers > 0) {
    if (!merchant.MERCHANT_CODE) {
      console.warn('Peringatan: merchant belum punya kode merchant → kasir tidak dibuat; order memakai kasir yang ada/owner.');
    } else {
      const cashierHash = await hashPassword(args['cashier-password']);
      const usedNames = new Set(staffRows.map((u) => u.NAME.toLowerCase()));
      const namePool = CASHIER_NAMES.filter((n) => !usedNames.has(n.toLowerCase()));
      const usedUsernames = new Set();
      const usernameTaken = async (username) => {
        if (usedUsernames.has(username)) return true;
        const { rows } = await query('SELECT COUNT(*) AS n FROM users WHERE username = :username', { username });
        return Number(rows[0].N) > 0;
      };
      for (const ctx of ctxs) {
        while (ctx.cashiers.length < minCashiers) {
          const name = namePool.shift() ?? `Kasir ${ctx.outlet.CODE} ${ctx.cashiers.length + 1}`;
          let suffix = 1;
          let username;
          do username = cashierUsername(merchant.MERCHANT_CODE, name, suffix++);
          while (await usernameTaken(username));
          usedUsernames.add(username);
          const createdAt = iso(outletCreatedMs + 3600 * 1000);
          const cashier = {
            ID: sid(), MERCHANT_ID: merchantId, OUTLET_ID: ctx.outlet.ID, ROLE: 'CASHIER', NAME: name, USERNAME: username,
            PASSWORD_HASH: cashierHash, IS_VERIFIED: 1, IS_ACTIVE: 1, MUST_CHANGE_PASSWORD: 0,
            CREATED_AT: createdAt, UPDATED_AT: createdAt, seeded: true,
          };
          newCashiers.push(cashier);
          ctx.cashiers.push(cashier);
        }
      }
    }
  }

  const { rows: tariffRows } = await query(
    `SELECT TO_CHAR(effective_from, 'YYYY-MM-DD') AS eff, threshold_amount, below_rate, above_rate
     FROM ref_mdr_tariffs WHERE scale = :scale ORDER BY effective_from DESC`,
    { scale: merchant.SCALE ?? 'MIKRO' },
  );
  const tariffFor = (ymd) => {
    const t = tariffRows.find((r) => r.EFF <= ymd);
    return t ? { thresholdAmount: Number(t.THRESHOLD_AMOUNT), belowRate: Number(t.BELOW_RATE), aboveRate: Number(t.ABOVE_RATE) } : null;
  };

  const { rows: orderNoRows } = await query(
    `SELECT SUBSTR(order_number, 1, 13) AS prefix, MAX(TO_NUMBER(SUBSTR(order_number, 14))) AS max_seq
     FROM orders WHERE merchant_id = :merchantId AND REGEXP_LIKE(order_number, '^TRX-[0-9]{8}-[0-9]+$')
     GROUP BY SUBSTR(order_number, 1, 13)`,
    { merchantId },
  );
  const seqByPrefix = new Map(orderNoRows.map((r) => [r.PREFIX, Number(r.MAX_SEQ)]));

  // ---------- kategori & produk per outlet (mode POS) ----------
  const imageIndex = POS && args.images ? JSON.parse(await readFile(new URL('index.json', IMAGE_DIR), 'utf8')) : {};
  const newCategories = [];
  const allProducts = [];
  const productImages = [];

  if (POS) {
    for (const ctx of ctxs) {
      const outletId = ctx.outlet.ID;
      const { rows: catRows } = ctx.isNew
        ? { rows: [] }
        : await query('SELECT id, name FROM categories WHERE merchant_id = :merchantId AND outlet_id = :outletId', { merchantId, outletId });
      const { rows: prodRows } = ctx.isNew
        ? { rows: [] }
        : await query('SELECT name FROM products WHERE merchant_id = :merchantId AND outlet_id = :outletId AND active = 1', { merchantId, outletId });
      const takenNames = new Set(prodRows.map((r) => r.NAME.toLowerCase()));

      const categories = new Map(catRows.map((r) => [r.NAME, { id: r.ID, name: r.NAME }]));
      for (const name of new Set([...CATALOG, ...INACTIVE].map((p) => p[1]))) {
        if (!categories.has(name)) {
          const c = { id: sid(), name, outletId };
          categories.set(name, c);
          newCategories.push(c);
        }
      }

      const products = [];
      let skuNo = 1;
      for (const [name, cat, sell, cost, weight, stock] of CATALOG) {
        if (takenNames.has(name.toLowerCase())) continue;
        let price = sell;
        if (ctx.isNew) {
          // Variasi antar-outlet: beberapa menu kurang laku tidak dijual, sebagian harga sedikit lebih mahal.
          if (cat !== 'Paket Hemat' && weight < 6 && chance(0.15)) continue;
          if (cat !== 'Minuman Kemasan') price += pick([0, 0, 0, 1000, 2000]);
        }
        products.push({
          id: sid(), outletId, name, categoryId: categories.get(cat).id, category: cat,
          sku: `DMO-${String(skuNo++).padStart(3, '0')}`, sell: price, cost, weight,
          unlimited: !stock, stockCfg: stock ?? null, stock: stock ? stock.init : 0, active: 1, everSold: 0,
        });
      }
      for (const [name, cat, sell, cost] of INACTIVE) {
        if (takenNames.has(name.toLowerCase())) continue;
        products.push({ id: sid(), outletId, name, categoryId: categories.get(cat).id, category: cat,
          sku: `DMO-${String(skuNo++).padStart(3, '0')}`, sell, cost, weight: 0, unlimited: true, stockCfg: null,
          stock: 0, active: 0, everSold: 0 });
      }
      ctx.products = products;
      ctx.sellable = products.filter((p) => p.active && p.weight > 0);
      allProducts.push(...products);

      for (const p of products) {
        const file = imageIndex[p.name];
        if (!file) continue;
        const imageId = sid();
        const fileKey = `${merchantId}/${p.id}/${imageId}.jpg`; // pola sama dengan uploadProductImage
        productImages.push({
          ID: imageId, PRODUCT_ID: p.id, FILE_KEY: fileKey, URL: publicImageUrl(fileKey), SORT_ORDER: 1,
          CREATED_AT: iso(catalogCreatedMs + 30_000), file,
        });
      }
    }
  }

  // ---------- simulasi ----------
  const orders = [];
  const orderItems = [];
  const payments = [];
  const stockHistory = [];
  const usedPartnerRefs = new Set();
  const partnerRef = (ms) => {
    let ref;
    do ref = `${wibStamp(ms)}${digits(8)}`;
    while (usedPartnerRefs.has(ref));
    usedPartnerRefs.add(ref);
    return ref;
  };

  const moveStock = (ctx, p, qty, type, atMs, { actor, note = null, orderId = null } = {}) => {
    const before = p.stock;
    p.stock += qty;
    stockHistory.push({
      ID: sid(), PRODUCT_ID: p.id, MERCHANT_ID: merchantId, MOVEMENT_TYPE: type, QUANTITY: qty,
      STOCK_BEFORE: before, STOCK_AFTER: p.stock, ACTOR: actor, NOTE: note, ORDER_ID: orderId,
      CREATED_AT: iso(atMs), OUTLET_ID: ctx.outlet.ID,
    });
  };

  // Nominal QRIS statis: mode POS memakai pola lama; mode static-qris lebih mirip warung (kebanyakan kecil).
  const staticAmount = () => {
    if (POS) return chance(0.08) ? round500(randInt(550_000, 1_500_000)) : round500(randInt(10_000, 250_000));
    const r = rand();
    if (r < 0.01) return round500(randInt(1_000_000, 2_500_000));
    if (r < 0.07) return round500(randInt(200_000, 750_000));
    if (r < 0.35) return round500(randInt(50_000, 200_000));
    return round500(randInt(8_000, 50_000));
  };

  const totalDays = Math.ceil((endMs - fromMs) / DAY_MS);

  for (const ctx of ctxs) {
    const outletId = ctx.outlet.ID;
    // Shift: kasir urutan ke-1,3,.. jaga pagi (sebelum 14:00 WIB), ke-2,4,.. siang–malam; owner sesekali ikut melayani.
    const staffPick = (atMs) => {
      if (!ctx.cashiers.length || chance(0.1)) return owner.ID;
      const shift = ctx.cashiers.length > 1 && new Date(atMs + WIB_MS).getUTCHours() >= 14 ? 1 : 0;
      const onDuty = ctx.cashiers.filter((_, i) => i % 2 === shift);
      return pick(onDuty.length ? onDuty : ctx.cashiers).ID;
    };

    if (POS) {
      for (const p of ctx.products) {
        if (!p.unlimited) {
          p.stock = 0;
          moveStock(ctx, p, p.stockCfg.init, 'IN', catalogCreatedMs + 60_000, { actor: owner.ID, note: 'Stok awal' });
        }
      }
    }

    for (let d = 0; d < totalDays; d += 1) {
      const dayMs = fromMs + d * DAY_MS;
      const ymd = wibYmd(dayMs);
      const dow = new Date(`${ymd}T00:00:00Z`).getUTCDay(); // 0 = Minggu
      const dom = Number(ymd.slice(8));
      const daysLeft = totalDays - 1 - d;
      const trend = 1 + 0.35 * (d / Math.max(totalDays - 1, 1));
      const payday = dom >= 25 || dom <= 3 ? 1.15 : 1;
      const tariff = tariffFor(ymd);

      if (POS) {
        // Restock pagi (07:00 WIB) untuk produk berstok yang di bawah ambang.
        for (const p of ctx.products) {
          if (p.unlimited) continue;
          const cfg = p.stockCfg;
          if (cfg.stopRestockDays && daysLeft < cfg.stopRestockDays) continue;
          if (p.stock < cfg.min) {
            const atMs = dayMs + 7 * 3600 * 1000 + randInt(0, 40) * MIN_MS;
            if (atMs < endMs) moveStock(ctx, p, cfg.restockTo - p.stock, 'IN', atMs, { actor: owner.ID, note: 'Restock dari supplier' });
          }
        }

        // Jumlah order: akhir pekan lebih ramai, tren naik, efek gajian (tgl 25–3), keramaian outlet.
        const base = dow === 6 ? 44 : dow === 0 ? 40 : dow === 5 ? 34 : 28;
        // Semua nama katalog sudah ada di outlet ini → tidak ada produk seed untuk dijual, order dilewati.
        const nOrders = ctx.sellable.length
          ? Math.max(5, Math.round(base * trend * payday * ctx.volume * (0.8 + rand() * 0.4)))
          : 0;

        const times = Array.from({ length: nOrders }, () => {
          const { h } = weighted(HOURS);
          return dayMs + h * 3600 * 1000 + randInt(0, 3599) * 1000 + randInt(0, 999);
        })
          .filter((t) => t < endMs)
          .sort((a, b) => a - b);

        for (const createdMs of times) {
          const nLines = weighted([{ n: 1, weight: 40 }, { n: 2, weight: 35 }, { n: 3, weight: 17 }, { n: 4, weight: 8 }]).n;
          const chosen = new Map();
          for (let i = 0; i < nLines; i += 1) {
            const p = weighted(ctx.sellable);
            const qty = weighted([{ q: 1, weight: 70 }, { q: 2, weight: 22 }, { q: 3, weight: 6 }, { q: 4, weight: 2 }]).q;
            chosen.set(p, (chosen.get(p) ?? 0) + qty);
          }
          const lines = [];
          for (const [p, qty] of chosen) {
            const q = p.unlimited ? qty : Math.min(qty, p.stock);
            if (q > 0) lines.push({ p, qty: q });
          }
          if (!lines.length) continue;

          const gross = lines.reduce((s, l) => s + l.p.sell * l.qty, 0);
          let discount = 0;
          if (chance(0.08)) discount = gross >= 50000 && chance(0.5) ? 5000 : Math.floor((gross * 0.1) / 500) * 500;
          const net = gross - discount;

          const method = chance(0.62) ? 'QRIS' : 'CASH';
          let status = 'PAID';
          if (method === 'QRIS') {
            const r = rand();
            if (r < 0.04) status = 'EXPIRED';
            else if (r < 0.06) status = 'CANCELLED';
          }
          if (status === 'PAID' && chance(0.007)) status = 'REFUNDED';

          const orderId = sid();
          const paymentId = sid();
          const cashier = staffPick(createdMs);
          const paidMs = method === 'QRIS' ? createdMs + randInt(8, 75) * 1000 : createdMs + randInt(0, 2) * 1000;
          const isPaid = status === 'PAID' || status === 'REFUNDED';

          let cashReceived = null;
          let change = null;
          if (method === 'CASH') {
            const denoms = [net, Math.ceil(net / 5000) * 5000, Math.ceil(net / 10000) * 10000, Math.ceil(net / 50000) * 50000, Math.ceil(net / 100000) * 100000];
            cashReceived = weighted(denoms.map((v, i) => ({ v, weight: [20, 15, 25, 25, 15][i] }))).v;
            change = cashReceived - net;
          }

          const refundedMs = status === 'REFUNDED' ? paidMs + randInt(3, 50) * MIN_MS : null;
          const refundReason = refundedMs ? pick(REFUND_REASONS) : null;

          orders.push({
            ID: orderId, MERCHANT_ID: merchantId, CASHIER_USER_ID: cashier, PAYMENT_ID: paymentId,
            ORDER_NUMBER: null, // diisi setelah semua outlet disimulasikan (urut waktu, unik per merchant)
            STATUS: status, METHOD: method,
            GROSS_TOTAL: gross, DISCOUNT: discount, NET_TOTAL: net, CASH_RECEIVED: cashReceived, CHANGE_AMOUNT: change,
            NOTE: chance(0.12) ? pick(ORDER_NOTES) : null, CREATED_AT: iso(createdMs),
            COMPLETED_AT: isPaid ? iso(paidMs) : null,
            REFUNDED_AT: refundedMs ? iso(refundedMs) : null,
            REFUND_REASON: refundReason,
            REFUND_BY: refundedMs ? owner.ID : null,
            OUTLET_ID: outletId,
          });
          for (const { p, qty } of lines) {
            orderItems.push({
              ID: sid(), ORDER_ID: orderId, PRODUCT_ID: p.id, NAME: p.name, SELL_PRICE: p.sell, COST_PRICE: p.cost,
              QUANTITY: qty, UNIT: 'pcs', LINE_TOTAL: p.sell * qty,
            });
            if (isPaid) p.everSold = 1;
            if (!p.unlimited) {
              moveStock(ctx, p, -qty, 'SALE', createdMs + 50, { actor: cashier, orderId });
              if (!isPaid) {
                const relMs = status === 'EXPIRED' ? createdMs + 15 * MIN_MS + randInt(5, 60) * 1000 : createdMs + randInt(30, 240) * 1000;
                moveStock(ctx, p, qty, 'RELEASE', relMs, { actor: 'SYSTEM', orderId });
              } else if (refundedMs) {
                moveStock(ctx, p, qty, 'REFUND', refundedMs, { actor: owner.ID, note: refundReason, orderId });
              }
            }
          }

          // Pembayaran yang terkait order
          if (method === 'CASH') {
            payments.push({
              ID: paymentId, MERCHANT_ID: merchantId, ORDER_ID: orderId, SOURCE: 'POS', METHOD: 'CASH', AMOUNT: net,
              STATUS: 'SUCCESS', CREATED_AT: iso(createdMs), COMPLETED_AT: iso(paidMs), PAID_AT: iso(paidMs),
              CREATED_BY: cashier, OUTLET_ID: outletId,
            });
          } else {
            const mdr = isPaid && tariff ? computeMdr(net, tariff) : null;
            const endedMs = status === 'EXPIRED'
              ? createdMs + 15 * MIN_MS + randInt(5, 60) * 1000
              : status === 'CANCELLED' ? createdMs + randInt(30, 240) * 1000 : paidMs;
            payments.push({
              ID: paymentId, MERCHANT_ID: merchantId, ORDER_ID: orderId, SOURCE: 'POS', METHOD: 'QRIS', AMOUNT: net,
              STATUS: isPaid ? 'SUCCESS' : status,
              REFERENCE_NO: isPaid ? `SIM${hex(20).toUpperCase()}` : null,
              PARTNER_REFERENCE_NO: partnerRef(createdMs),
              VALIDITY_PERIOD: iso(createdMs + 15 * MIN_MS),
              MDR_RATE: mdr?.ratePercent, MDR_AMOUNT: mdr?.mdrAmount, NET_AMOUNT: mdr?.netAmount ?? (isPaid ? net : null),
              CREATED_AT: iso(createdMs), COMPLETED_AT: iso(endedMs),
              CALLBACK_RECEIVED_AT: isPaid ? iso(paidMs) : null, PAID_AT: isPaid ? iso(paidMs) : null,
              ISSUER_NAME: isPaid ? pick(ISSUERS) : null, ISSUER_RRN: isPaid ? hex(12) : null,
              CREATED_BY: cashier, OUTLET_ID: outletId,
            });
          }
        }
      }

      // QRIS statis (pelanggan scan stiker outlet).
      let nStatic;
      if (staticRange) {
        const dayBoost = dow === 6 ? 1.25 : dow === 0 ? 1.15 : dow === 5 ? 1.1 : 1;
        nStatic = Math.round(randInt(staticRange[0], staticRange[1]) * dayBoost * trend * payday * ctx.volume);
      } else {
        nStatic = weighted([{ n: 0, weight: 2 }, { n: 1, weight: 3 }, { n: 2, weight: 3 }, { n: 3, weight: 2 }, { n: 4, weight: 1 }]).n;
      }
      for (let i = 0; i < nStatic; i += 1) {
        const atMs = dayMs + weighted(HOURS).h * 3600 * 1000 + randInt(0, 3599) * 1000;
        if (atMs >= endMs) continue;
        const amount = staticAmount();
        const mdr = tariff ? computeMdr(amount, tariff) : null;
        payments.push({
          ID: sid(), MERCHANT_ID: merchantId, SOURCE: 'STATIC_QRIS', METHOD: 'QRIS', AMOUNT: amount, STATUS: 'SUCCESS',
          REFERENCE_NO: `SIM${hex(20).toUpperCase()}`, MDR_RATE: mdr?.ratePercent, MDR_AMOUNT: mdr?.mdrAmount,
          NET_AMOUNT: mdr?.netAmount ?? amount, NOTES: pick(STATIC_NOTES), CREATED_AT: iso(atMs), COMPLETED_AT: iso(atMs),
          CALLBACK_RECEIVED_AT: iso(atMs), PAID_AT: iso(atMs), ISSUER_NAME: pick(ISSUERS), ISSUER_RRN: hex(12),
          OUTLET_ID: outletId,
        });
      }

      // Terima Pembayaran (nominal diinput owner) — hanya mode POS.
      if (POS) {
        const nReceive = weighted([{ n: 0, weight: 5 }, { n: 1, weight: 3 }, { n: 2, weight: 1 }]).n;
        for (let i = 0; i < nReceive; i += 1) {
          const atMs = dayMs + randInt(9, 20) * 3600 * 1000 + randInt(0, 3599) * 1000;
          if (atMs >= endMs) continue;
          const amount = Math.round(randInt(50_000, 1_800_000) / 1000) * 1000;
          const ok = !chance(0.1);
          const paidMs = atMs + randInt(20, 180) * 1000;
          const mdr = ok && tariff ? computeMdr(amount, tariff) : null;
          payments.push({
            ID: sid(), MERCHANT_ID: merchantId, SOURCE: 'TERIMA_PEMBAYARAN', METHOD: 'QRIS', AMOUNT: amount,
            STATUS: ok ? 'SUCCESS' : 'EXPIRED', REFERENCE_NO: ok ? `SIM${hex(20).toUpperCase()}` : null,
            PARTNER_REFERENCE_NO: partnerRef(atMs), VALIDITY_PERIOD: iso(atMs + 15 * MIN_MS),
            MDR_RATE: mdr?.ratePercent, MDR_AMOUNT: mdr?.mdrAmount, NET_AMOUNT: mdr?.netAmount ?? (ok ? amount : null),
            NOTES: pick([null, 'Pesanan nasi kotak', 'DP katering arisan', 'Bayar langganan kopi kantor']),
            CREATED_AT: iso(atMs), COMPLETED_AT: iso(ok ? paidMs : atMs + 15 * MIN_MS + 40_000),
            CALLBACK_RECEIVED_AT: ok ? iso(paidMs) : null, PAID_AT: ok ? iso(paidMs) : null,
            ISSUER_NAME: ok ? pick(ISSUERS) : null, ISSUER_RRN: ok ? hex(12) : null,
            CREATED_BY: owner.ID, OUTLET_ID: outletId,
          });
        }
      }
    }
  }

  // Nomor order TRX-YYYYMMDD-NNNN unik per merchant: diurutkan menurut waktu lintas outlet,
  // melanjutkan nomor terbesar yang sudah ada di hari itu.
  for (const [prefix, list] of Object.entries(
    Object.groupBy(orders, (o) => `TRX-${wibYmd(Date.parse(o.CREATED_AT)).replaceAll('-', '')}-`),
  )) {
    list.sort((a, b) => (a.CREATED_AT < b.CREATED_AT ? -1 : 1));
    let seq = seqByPrefix.get(prefix) ?? 0;
    for (const o of list) o.ORDER_NUMBER = `${prefix}${String(++seq).padStart(4, '0')}`;
  }

  // ---------- settlement per outlet ----------
  const refundedOrderIds = new Set(orders.filter((o) => o.STATUS === 'REFUNDED').map((o) => o.ID));
  const settlements = [];
  const mutations = [];
  for (const ctx of ctxs) {
    const outletId = ctx.outlet.ID;
    let limitMs = endMs;
    ctx.hasRealSettlements = false;
    if (!ctx.isNew) {
      const { rows } = await query(
        `SELECT TO_CHAR(MIN(period_start), 'YYYY-MM-DD"T"HH24:MI:SS.FF3"Z"') AS first_start
         FROM settlements WHERE merchant_id = :merchantId AND outlet_id = :outletId AND id NOT LIKE :seedLike`,
        { merchantId, outletId, seedLike },
      );
      if (rows[0]?.FIRST_START) {
        ctx.hasRealSettlements = true;
        limitMs = Date.parse(rows[0].FIRST_START);
      }
    }
    // Tanpa rekening pencairan, settlement tidak dibuat; pembayaran QRIS dibiarkan untuk job aplikasi.
    const account = await getAccount(ctx.outlet.SETTLEMENT_ACCOUNT_ID ?? merchant.SETTLEMENT_ACCOUNT_ID);
    ctx.account = account;
    ctx.lastSeedCutoff = null;
    if (!account) continue;

    const settleable = payments
      .filter((p) => p.OUTLET_ID === outletId && p.STATUS === 'SUCCESS' && p.METHOD === 'QRIS'
        && !(p.ORDER_ID && refundedOrderIds.has(p.ORDER_ID)))
      .map((p) => ({ p, t: Date.parse(p.COMPLETED_AT ?? p.CREATED_AT) }))
      .sort((a, b) => a.t - b.t);

    const cutoffs = [];
    for (let d = -1; d <= totalDays; d += 1) {
      const dayMs = fromMs + d * DAY_MS;
      for (const w of env.settlement.windows) {
        const c = dayMs + w * MIN_MS;
        if (c > fromMs && c < limitMs && c <= endMs) cutoffs.push(c);
      }
    }
    if (ctx.hasRealSettlements) cutoffs.push(limitMs);
    cutoffs.sort((a, b) => a - b);

    let idx = 0;
    let periodStart = ctx.isNew ? outletCreatedMs : Math.min(Date.parse(merchant.CREATED_AT), catalogCreatedMs);
    for (const c of cutoffs) {
      const batch = [];
      while (idx < settleable.length && settleable[idx].t <= c) batch.push(settleable[idx++].p);
      if (!batch.length) continue; // aplikasi juga tidak membuat settlement untuk periode kosong
      const gross = batch.reduce((s, p) => s + p.AMOUNT, 0);
      const mdr = batch.reduce((s, p) => s + (p.MDR_AMOUNT ?? 0), 0);
      const stlId = sid();
      const createdMs = c + randInt(2, 40) * 1000;
      settlements.push({
        ID: stlId, MERCHANT_ID: merchantId, SIM_ACCOUNT_ID: account.ID, STATUS: 'SUCCESS',
        PERIOD_START: iso(periodStart), PERIOD_END: iso(c), TRX_COUNT: batch.length, GROSS_AMOUNT: gross,
        MDR_AMOUNT: mdr, NET_AMOUNT: gross - mdr, ACCOUNT_NO_ENC: account.ACCOUNT_NO_ENC,
        ACCOUNT_HOLDER_NAME: account.HOLDER_NAME, ACTOR: 'SYSTEM', EMAIL_SENT_AT: iso(createdMs + 1500),
        CREATED_AT: iso(createdMs), OUTLET_ID: outletId,
      });
      for (const p of batch) p.SETTLEMENT_ID = stlId;
      mutations.push({
        ID: sid(), SIM_ACCOUNT_ID: account.ID, MUTATION_TYPE: 'SETTLEMENT', AMOUNT: gross - mdr, BALANCE_AFTER: 0,
        DESCRIPTION: `Settlement ${ctx.outlet.NAME} (${batch.length} transaksi QRIS)`, SETTLEMENT_ID: stlId,
        CREATED_AT: iso(createdMs + 10),
      });
      periodStart = c;
      ctx.lastSeedCutoff = iso(c);
    }
  }

  // ---------- ringkasan ----------
  const sum = (arr, f) => arr.reduce((s, x) => s + f(x), 0);
  const cogsOf = (list) => {
    const ids = new Set(list.map((o) => o.ID));
    return sum(orderItems.filter((i) => ids.has(i.ORDER_ID)), (i) => i.COST_PRICE * i.QUANTITY);
  };

  console.log('');
  console.log(`Merchant      : ${merchant.BUSINESS_NAME} (${merchantId})`);
  console.log(`Mode          : ${POS ? 'POS lengkap (produk + order + QRIS statis + Terima Pembayaran)' : 'QRIS statis saja'}`);
  console.log(`Periode       : ${fromYmd} s.d. ${wibYmd(endMs)} WIB (${totalDays} hari)`);
  if (POS) console.log(`Foto produk   : ${args.images ? `${productImages.length} berkas akan diunggah ke bucket produk` : 'dilewati (--no-images)'}`);
  if (newCashiers.length) console.log(`Kasir baru    : ${newCashiers.length} akun, password login: ${args['cashier-password']}`);
  for (const ctx of ctxs) {
    const o = ctx.outlet;
    const oPays = payments.filter((p) => p.OUTLET_ID === o.ID && p.STATUS === 'SUCCESS');
    const oStatic = oPays.filter((p) => p.SOURCE === 'STATIC_QRIS');
    const oStl = settlements.filter((s) => s.OUTLET_ID === o.ID);
    console.log('');
    console.log(`Outlet ${o.CODE} – ${o.NAME}${ctx.isNew ? ` [BARU, NMID ${o.NMID}, QRIS "${o.DISPLAY_NAME_QRIS}"]` : ''}`);
    console.log(`  Keramaian   : ${Math.round(ctx.volume * 100)}%`);
    if (POS) {
      const oOrders = orders.filter((x) => x.OUTLET_ID === o.ID);
      const byStaff = Object.groupBy(oOrders, (x) => x.CASHIER_USER_ID);
      for (const c of ctx.cashiers) {
        console.log(`  Kasir       : ${c.NAME}${c.USERNAME ? ` (${c.USERNAME})` : ''}${c.seeded ? ' [BARU]' : ''} – ${byStaff[c.ID]?.length ?? 0} order`);
      }
      console.log(`  Owner       : ${byStaff[owner.ID]?.length ?? 0} order`);
    }
    if (POS) {
      const oOrders = orders.filter((x) => x.OUTLET_ID === o.ID);
      const paid = oOrders.filter((x) => x.STATUS === 'PAID');
      const net = sum(paid, (x) => x.NET_TOTAL);
      const cogs = cogsOf(paid);
      const lowStock = ctx.products.filter((p) => !p.unlimited && p.stock < p.stockCfg.min);
      console.log(`  Produk      : ${ctx.products.length} (${ctx.products.filter((p) => !p.unlimited).length} berstok, stok menipis: ${lowStock.map((p) => `${p.name}=${p.stock}`).join(', ') || '-'})`);
      console.log(`  Order POS   : ${oOrders.length} (PAID ${paid.length}, REFUNDED ${oOrders.filter((x) => x.STATUS === 'REFUNDED').length}, EXPIRED/CANCELLED ${oOrders.filter((x) => ['EXPIRED', 'CANCELLED'].includes(x.STATUS)).length})`);
      console.log(`  Penjualan   : bersih ${rp(net)}, HPP ${rp(cogs)}, laba kotor ${rp(net - cogs)}${net ? ` (${((1 - cogs / net) * 100).toFixed(1)}%)` : ''}`);
    }
    console.log(`  QRIS statis : ${oStatic.length} trx, ${rp(sum(oStatic, (p) => p.AMOUNT))}`);
    if (!ctx.account) console.log('  Settlement  : outlet belum punya rekening pencairan → tidak di-seed.');
    else console.log(`  Settlement  : ${oStl.length} batch, bersih ${rp(sum(oStl, (s) => s.NET_AMOUNT))}, MDR ${rp(sum(oStl, (s) => s.MDR_AMOUNT))}${ctx.lastSeedCutoff ? ` (s.d. ${ctx.lastSeedCutoff})` : ''}`);
  }
  console.log('');
  const bySource = Object.groupBy(payments.filter((p) => p.STATUS === 'SUCCESS'), (p) => p.SOURCE);
  for (const [src, arr] of Object.entries(bySource)) console.log(`Total ${src.padEnd(17)}: ${arr.length} trx, ${rp(sum(arr, (p) => p.AMOUNT))}`);
  console.log(`Total baris   : ${payments.length} payment, ${orders.length} order, ${orderItems.length} item, ${stockHistory.length} stok, ${settlements.length} settlement`);
  console.log('');

  if (args['dry-run']) {
    console.log('--dry-run: tidak ada yang ditulis ke database maupun storage.');
    process.exit(0);
  }

  // ---------- unggah foto (sebelum transaksi DB; dihapus lagi bila DB gagal) ----------
  if (productImages.length) {
    const buffers = new Map();
    for (let i = 0; i < productImages.length; i += 6) {
      await Promise.all(productImages.slice(i, i + 6).map(async (img) => {
        if (!buffers.has(img.file)) buffers.set(img.file, readFile(new URL(img.file, IMAGE_DIR)));
        const body = await buffers.get(img.file);
        await putFile({ bucket: env.storage.buckets.products, key: img.FILE_KEY, body, contentType: 'image/jpeg' });
        uploadedKeys.push(img.FILE_KEY);
      }));
    }
    console.log(`${uploadedKeys.length} foto produk terunggah.`);
  }

  // ---------- tulis ----------
  await withTransaction(async (conn) => {
    await insertMany(conn, 'outlets', {
      ID: 'str', MERCHANT_ID: 'str', CODE: 'str', NAME: 'str', DISPLAY_NAME_QRIS: 'str', ADDRESS: 'str', CITY_CODE: 'str',
      LATITUDE: 'num', LONGITUDE: 'num', NMID: 'str', SETTLEMENT_ACCOUNT_ID: 'str', STATUS: 'str', IS_PRIMARY: 'num',
      VERSION: 'num', CREATED_AT: 'ts', UPDATED_AT: 'ts',
    }, newOutlets);
    await insertMany(conn, 'qris_static', {
      ID: 'str', MERCHANT_ID: 'str', QR_STRING: 'str', NMID: 'str', MID: 'str', MCC: 'str', CITY: 'str', OUTLET_ID: 'str',
      CREATED_AT: 'ts',
    }, newQris);
    await insertMany(conn, 'outlet_change_history', {
      ID: 'str', OUTLET_ID: 'str', CHANGE_TYPE: 'str', AFTER_JSON: 'str', ACTOR: 'str', OTP_VERIFIED_AT: 'ts', CREATED_AT: 'ts',
    }, newOutletHistory);

    // Kasir seed (sesudah outlet karena FK users.outlet_id). Modul POS diaktifkan agar kasir bisa login.
    await insertMany(conn, 'users', {
      ID: 'str', MERCHANT_ID: 'str', OUTLET_ID: 'str', ROLE: 'str', NAME: 'str', USERNAME: 'str', PASSWORD_HASH: 'str',
      IS_VERIFIED: 'num', IS_ACTIVE: 'num', MUST_CHANGE_PASSWORD: 'num', CREATED_AT: 'ts', UPDATED_AT: 'ts',
    }, newCashiers);
    if (newCashiers.length) {
      await conn.execute('UPDATE merchants SET pos_active = 1 WHERE id = :id', { id: merchantId });
    }

    await insertMany(conn, 'categories', { ID: 'str', MERCHANT_ID: 'str', OUTLET_ID: 'str', NAME: 'str', CREATED_AT: 'ts' },
      newCategories.map((c) => ({ ID: c.id, MERCHANT_ID: merchantId, OUTLET_ID: c.outletId, NAME: c.name, CREATED_AT: iso(catalogCreatedMs) })));

    await insertMany(conn, 'products', {
      ID: 'str', MERCHANT_ID: 'str', OUTLET_ID: 'str', CATEGORY_ID: 'str', NAME: 'str', SKU: 'str', SELL_PRICE: 'num', COST_PRICE: 'num',
      UNIT: 'str', DESCRIPTION: 'str', ACTIVE: 'num', STOCK_CURRENT: 'num', UNLIMITED_STOCK: 'num',
      MIN_STOCK_THRESHOLD: 'num', EVER_SOLD: 'num', CREATED_AT: 'ts', UPDATED_AT: 'ts',
    }, allProducts.map((p) => ({
      ID: p.id, MERCHANT_ID: merchantId, OUTLET_ID: p.outletId, CATEGORY_ID: p.categoryId, NAME: p.name, SKU: p.sku, SELL_PRICE: p.sell,
      COST_PRICE: p.cost, UNIT: 'pcs', DESCRIPTION: DESCRIPTIONS[p.category] ?? null, ACTIVE: p.active,
      STOCK_CURRENT: p.unlimited ? 0 : p.stock, UNLIMITED_STOCK: p.unlimited ? 1 : 0,
      MIN_STOCK_THRESHOLD: p.unlimited ? null : p.stockCfg.min, EVER_SOLD: p.everSold,
      CREATED_AT: iso(catalogCreatedMs), UPDATED_AT: iso(endMs),
    })));

    // Stok per outlet (M10/PRD-11): app membaca stok dari outlet_product_stock, bukan products.stock_current.
    await insertMany(conn, 'outlet_product_stock', {
      ID: 'str', MERCHANT_ID: 'str', OUTLET_ID: 'str', PRODUCT_ID: 'str', STOCK_CURRENT: 'num', CREATED_AT: 'ts', UPDATED_AT: 'ts',
    }, allProducts.filter((p) => !p.unlimited).map((p) => ({
      ID: sid(), MERCHANT_ID: merchantId, OUTLET_ID: p.outletId, PRODUCT_ID: p.id, STOCK_CURRENT: p.stock,
      CREATED_AT: iso(catalogCreatedMs), UPDATED_AT: iso(endMs),
    })));

    await insertMany(conn, 'product_images', {
      ID: 'str', PRODUCT_ID: 'str', FILE_KEY: 'str', URL: 'str', SORT_ORDER: 'num', CREATED_AT: 'ts',
    }, productImages);

    await insertMany(conn, 'settlements', {
      ID: 'str', MERCHANT_ID: 'str', SIM_ACCOUNT_ID: 'str', STATUS: 'str', PERIOD_START: 'ts', PERIOD_END: 'ts',
      TRX_COUNT: 'num', GROSS_AMOUNT: 'num', MDR_AMOUNT: 'num', NET_AMOUNT: 'num', ACCOUNT_NO_ENC: 'str',
      ACCOUNT_HOLDER_NAME: 'str', FAILURE_REASON: 'str', ACTOR: 'str', EMAIL_SENT_AT: 'ts', CREATED_AT: 'ts', OUTLET_ID: 'str',
    }, settlements);

    await insertMany(conn, 'payments', {
      ID: 'str', MERCHANT_ID: 'str', ORDER_ID: 'str', SOURCE: 'str', METHOD: 'str', AMOUNT: 'num', STATUS: 'str',
      REFERENCE_NO: 'str', PARTNER_REFERENCE_NO: 'str', VALIDITY_PERIOD: 'ts', MDR_AMOUNT: 'num', NET_AMOUNT: 'num',
      NOTES: 'str', CREATED_AT: 'ts', COMPLETED_AT: 'ts', CALLBACK_RECEIVED_AT: 'ts', PAID_AT: 'ts',
      ISSUER_NAME: 'str', ISSUER_RRN: 'str', MDR_RATE: 'num', CREATED_BY: 'str', SETTLEMENT_ID: 'str', OUTLET_ID: 'str',
    }, payments);

    await insertMany(conn, 'orders', {
      ID: 'str', MERCHANT_ID: 'str', CASHIER_USER_ID: 'str', PAYMENT_ID: 'str', ORDER_NUMBER: 'str', STATUS: 'str',
      METHOD: 'str', GROSS_TOTAL: 'num', DISCOUNT: 'num', NET_TOTAL: 'num', CASH_RECEIVED: 'num', CHANGE_AMOUNT: 'num',
      NOTE: 'str', CREATED_AT: 'ts', COMPLETED_AT: 'ts', REFUNDED_AT: 'ts', REFUND_REASON: 'str', REFUND_BY: 'str', OUTLET_ID: 'str',
    }, orders);

    await insertMany(conn, 'order_items', {
      ID: 'str', ORDER_ID: 'str', PRODUCT_ID: 'str', NAME: 'str', SELL_PRICE: 'num', COST_PRICE: 'num',
      QUANTITY: 'num', UNIT: 'str', LINE_TOTAL: 'num',
    }, orderItems);

    await insertMany(conn, 'stock_history', {
      ID: 'str', PRODUCT_ID: 'str', MERCHANT_ID: 'str', MOVEMENT_TYPE: 'str', QUANTITY: 'num', STOCK_BEFORE: 'num',
      STOCK_AFTER: 'num', ACTOR: 'str', NOTE: 'str', ORDER_ID: 'str', CREATED_AT: 'ts', OUTLET_ID: 'str',
    }, stockHistory);

    // Mutasi settlement per rekening (beberapa outlet bisa berbagi rekening yang sama).
    for (const [accountId, list] of Object.entries(Object.groupBy(mutations, (m) => m.SIM_ACCOUNT_ID))) {
      list.sort((a, b) => (a.CREATED_AT < b.CREATED_AT ? -1 : 1));
      // Saldo berjalan: mulai dari balance_after mutasi yang sudah ada tepat sebelum tiap mutasi seed (atau 0).
      const { rows: priorMut } = await conn.execute(
        `SELECT TO_CHAR(created_at, 'YYYY-MM-DD"T"HH24:MI:SS.FF3"Z"') AS created_at, balance_after
         FROM sim_account_mutations WHERE sim_account_id = :id ORDER BY created_at`,
        { id: accountId },
      );
      let seededSoFar = 0;
      for (const m of list) {
        const prior = priorMut.filter((r) => r.CREATED_AT < m.CREATED_AT).at(-1);
        seededSoFar += m.AMOUNT;
        m.BALANCE_AFTER = Number(prior?.BALANCE_AFTER ?? 0) + seededSoFar;
      }
      await insertMany(conn, 'sim_account_mutations', {
        ID: 'str', SIM_ACCOUNT_ID: 'str', MUTATION_TYPE: 'str', AMOUNT: 'num', BALANCE_AFTER: 'num',
        DESCRIPTION: 'str', SETTLEMENT_ID: 'str', CREATED_AT: 'ts',
      }, list);
      // Geser balance_after mutasi lain yang terjadi sesudah mutasi seed ini, lalu tambah saldo rekening.
      await conn.execute(
        `UPDATE sim_account_mutations x
         SET balance_after = balance_after + (
           SELECT NVL(SUM(s.amount), 0) FROM sim_account_mutations s
           WHERE s.sim_account_id = x.sim_account_id AND s.id LIKE :seedLike
             AND s.settlement_id IN (${SEED_STL_SQL}) AND s.created_at < x.created_at)
         WHERE x.sim_account_id = :id
           AND NOT (x.id LIKE :seedLike AND x.settlement_id IN (${SEED_STL_SQL}))`,
        { id: accountId, seedLike, merchantId },
      );
      await conn.execute(
        'UPDATE sim_accounts SET balance = balance + :delta, updated_at = SYS_EXTRACT_UTC(SYSTIMESTAMP) WHERE id = :id',
        { id: accountId, delta: sum(list, (m) => m.AMOUNT) },
      );
    }

    // Merchant & outlet utama "sudah aktif" sejak sebelum riwayat seed agar linimasa masuk akal.
    const tBinds = { t: iso(outletCreatedMs) };
    await conn.execute(
      `UPDATE merchants SET
         created_at = LEAST(created_at, TO_TIMESTAMP(:t, 'YYYY-MM-DD"T"HH24:MI:SS.FF3"Z"')),
         activated_at = LEAST(NVL(activated_at, created_at), TO_TIMESTAMP(:t, 'YYYY-MM-DD"T"HH24:MI:SS.FF3"Z"'))
       WHERE id = :id`,
      { id: merchantId, ...tBinds },
    );
    await conn.execute(
      `UPDATE outlets SET created_at = LEAST(created_at, TO_TIMESTAMP(:t, 'YYYY-MM-DD"T"HH24:MI:SS.FF3"Z"')) WHERE id = :id`,
      { id: baseOutlet.ID, ...tBinds },
    );
    // Outlet tanpa settlement asli → tandai jadwal terakhir yang sudah diproses seed.
    for (const ctx of ctxs) {
      if (ctx.hasRealSettlements || !ctx.lastSeedCutoff) continue;
      const t = { t: ctx.lastSeedCutoff };
      await conn.execute(
        `UPDATE outlets SET settlement_last_run_at = TO_TIMESTAMP(:t, 'YYYY-MM-DD"T"HH24:MI:SS.FF3"Z"')
         WHERE id = :id AND (settlement_last_run_at IS NULL OR settlement_last_run_at < TO_TIMESTAMP(:t, 'YYYY-MM-DD"T"HH24:MI:SS.FF3"Z"'))`,
        { id: ctx.outlet.ID, ...t },
      );
      if (ctx.outlet.IS_PRIMARY === 1) {
        await conn.execute(
          `UPDATE merchants SET settlement_last_run_at = TO_TIMESTAMP(:t, 'YYYY-MM-DD"T"HH24:MI:SS.FF3"Z"')
           WHERE id = :id AND (settlement_last_run_at IS NULL OR settlement_last_run_at < TO_TIMESTAMP(:t, 'YYYY-MM-DD"T"HH24:MI:SS.FF3"Z"'))`,
          { id: merchantId, ...t },
        );
      }
    }
  });
  committed = true;

  console.log(`Data demo berhasil ditulis. Hapus kapan saja dengan: npm run seed:pos -- --merchant ${merchantId} --reset-only`);
} catch (err) {
  console.error('Seeder gagal:', err.message);
  if (/ORA-02292/.test(err.message)) {
    console.error('Petunjuk: ada data asli (bukan seed) yang masih merujuk outlet/produk seed — hapus/pindahkan dulu.');
  }
  process.exitCode = 1;
} finally {
  if (!committed && uploadedKeys.length) {
    console.error(`Membersihkan ${uploadedKeys.length} foto yang sudah terunggah...`);
    for (const key of uploadedKeys) await deleteFile({ bucket: env.storage.buckets.products, key });
  }
  await closeOraclePool();
}
