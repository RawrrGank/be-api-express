// Seeder data demo POS + laporan keuangan untuk SATU merchant yang sudah ada.
//
// Membuat (dalam satu transaksi, semua ID berawalan 5eedda7a- agar bisa dihapus lagi):
//   - kategori & ±35 produk warung kopi/makan (harga jual + HPP, sebagian stok terbatas, beberapa stok menipis)
//   - riwayat order POS harian (CASH & QRIS; PAID / EXPIRED / CANCELLED / REFUNDED, diskon, kembalian)
//     dengan pola jam sibuk, akhir pekan lebih ramai, tren naik & efek tanggal gajian
//   - pembayaran POS + QRIS statis + Terima Pembayaran (MDR dihitung dari REF_MDR_TARIFFS sesuai tanggal)
//   - riwayat stok (IN awal, restock, SALE, RELEASE, REFUND)
//   - settlement harian sesuai jadwal SETTLEMENT_WINDOWS_WIB + mutasi rekening simulasi (saldo disesuaikan)
//
// Settlement hanya dibuat untuk periode SEBELUM settlement asli pertama merchant; pembayaran QRIS sesudahnya
// dibiarkan belum disettle agar job settlement aplikasi memprosesnya sendiri (bisa dilihat live saat demo).
//
// Pemakaian:
//   npm run seed:pos                                   # merchant default, 1 Okt 2026 s.d. sekarang
//   npm run seed:pos -- --dry-run                      # hitung & tampilkan ringkasan tanpa menulis DB
//   npm run seed:pos -- --reset                        # hapus data seed lalu buat ulang
//   npm run seed:pos -- --reset-only                   # hanya hapus data seed
//   npm run seed:pos -- --merchant <uuid> --from 2026-09-01 --seed 7
import { randomUUID } from 'node:crypto';
import { parseArgs } from 'node:util';
import oracledb from 'oracledb';
import { env } from '../src/config/env.js';
import { closeOraclePool, initOraclePool, query, withTransaction } from '../src/lib/oracle.js';
import { computeMdr } from '../src/modules/payments/payments.constants.js';

const { values: args } = parseArgs({
  options: {
    merchant: { type: 'string', default: 'cb22add6-2cb6-42cf-86f8-05e2c87c0da6' },
    from: { type: 'string', default: '2026-10-01' }, // tanggal WIB pertama
    to: { type: 'string' }, // ISO; default = sekarang
    seed: { type: 'string', default: '42' },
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

const fail = (msg) => {
  console.error(`Seeder gagal: ${msg}`);
  process.exit(1);
};

if (!/^\d{4}-\d{2}-\d{2}$/.test(args.from)) fail('--from harus YYYY-MM-DD');
const endAt = args.to ? new Date(args.to) : new Date(Date.now() - 5 * MIN_MS);
if (Number.isNaN(endAt.getTime())) fail('--to tidak valid');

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

// Bobot jam (WIB) untuk order POS.
const HOUR_WEIGHTS = { 7: 3, 8: 5, 9: 4, 10: 3, 11: 6, 12: 10, 13: 8, 14: 4, 15: 4, 16: 6, 17: 7, 18: 8, 19: 9, 20: 6, 21: 3 };
const HOURS = Object.entries(HOUR_WEIGHTS).map(([h, weight]) => ({ h: Number(h), weight }));
const ISSUERS = ['wondr by BNI', 'wondr by BNI', 'GoPay', 'OVO', 'DANA', 'ShopeePay', 'BCA mobile', 'Livin by Mandiri', 'Bank Simulator'];
const REFUND_REASONS = ['Pesanan salah input', 'Pelanggan batal, produk belum dibuat', 'Produk habis setelah dibayar', 'Double input oleh kasir'];
const ORDER_NOTES = ['Meja 2', 'Meja 5', 'Take away', 'Less sugar', 'Tidak pedas', 'Pedas level 3', 'Bungkus terpisah', 'Es dikit'];
const STATIC_NOTES = [null, null, null, 'Bayar utang kemarin', 'Titip bayar', 'Pesanan katering'];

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
    names.map((n) => [n, cols[n] === 'num' ? { type: oracledb.NUMBER } : { type: oracledb.STRING, maxSize: 1000 }]),
  );
  const binds = rows.map((r) => Object.fromEntries(names.map((n) => [n, r[n] ?? null])));
  for (let i = 0; i < binds.length; i += 1000) {
    await conn.executeMany(sql, binds.slice(i, i + 1000), { bindDefs });
  }
};

// ---------- reset ----------
const resetSeed = async (conn, merchant) => {
  const like = `${SEED_PREFIX}%`;
  const accountId = merchant.SETTLEMENT_ACCOUNT_ID;
  if (accountId) {
    // Kembalikan saldo & balance_after mutasi asli sebelum mutasi seed dihapus.
    await conn.execute(
      `UPDATE sim_account_mutations m
       SET balance_after = balance_after - (
         SELECT NVL(SUM(s.amount), 0) FROM sim_account_mutations s
         WHERE s.sim_account_id = m.sim_account_id AND s.id LIKE :seedLike AND s.created_at < m.created_at)
       WHERE m.sim_account_id = :accountId AND m.id NOT LIKE :seedLike`,
      { accountId, seedLike: like },
    );
    await conn.execute(
      `UPDATE sim_accounts SET balance = balance - (
         SELECT NVL(SUM(amount), 0) FROM sim_account_mutations WHERE sim_account_id = :accountId AND id LIKE :seedLike),
         updated_at = SYS_EXTRACT_UTC(SYSTIMESTAMP)
       WHERE id = :accountId`,
      { accountId, seedLike: like },
    );
  }
  const m = { merchantId: merchant.ID, seedLike: like };
  const steps = [
    ['sim_account_mutations', `DELETE FROM sim_account_mutations WHERE id LIKE :seedLike AND :merchantId IS NOT NULL`],
    ['order_items', `DELETE FROM order_items WHERE order_id LIKE :seedLike AND :merchantId IS NOT NULL`],
    // Order asli yang memakai produk seed: lepas tautannya (nama & harga tetap di order) agar FK tidak menolak hapus produk.
    ['order_items (order asli dilepas)', `UPDATE order_items SET product_id = NULL WHERE product_id LIKE :seedLike
                    AND order_id IN (SELECT id FROM orders WHERE merchant_id = :merchantId)`],
    ['stock_history', `DELETE FROM stock_history WHERE merchant_id = :merchantId AND (id LIKE :seedLike OR product_id LIKE :seedLike)`],
    ['orders', `DELETE FROM orders WHERE merchant_id = :merchantId AND id LIKE :seedLike`],
    ['payments', `DELETE FROM payments WHERE merchant_id = :merchantId AND id LIKE :seedLike`],
    ['settlements', `DELETE FROM settlements WHERE merchant_id = :merchantId AND id LIKE :seedLike`],
    ['product_images', `DELETE FROM product_images WHERE product_id LIKE :seedLike AND :merchantId IS NOT NULL`],
    ['outlet_product_stock', `DELETE FROM outlet_product_stock WHERE merchant_id = :merchantId AND product_id LIKE :seedLike`],
    // Paket buatan pengguna yang memakai produk seed sebagai komponen ikut kehilangan baris isinya (FK, PRD-12).
    ['bundle_components', `DELETE FROM bundle_components WHERE (bundle_id LIKE :seedLike OR component_id LIKE :seedLike)
                           AND :merchantId IS NOT NULL`],
    ['products', `DELETE FROM products WHERE merchant_id = :merchantId AND id LIKE :seedLike`],
    ['categories', `DELETE FROM categories c WHERE c.merchant_id = :merchantId AND c.id LIKE :seedLike
                    AND NOT EXISTS (SELECT 1 FROM products p WHERE p.category_id = c.id)`],
  ];
  const counts = {};
  for (const [name, sql] of steps) {
    const r = await conn.execute(sql, m);
    counts[name] = r.rowsAffected ?? 0;
  }
  return counts;
};

// ---------- main ----------
await initOraclePool();
try {
  const merchantId = args.merchant;
  const { rows: mRows } = await query(
    `SELECT id, business_name, owner_user_id, scale, settlement_account_id,
            TO_CHAR(created_at, 'YYYY-MM-DD"T"HH24:MI:SS.FF3"Z"') AS created_at
     FROM merchants WHERE id = :merchantId`,
    { merchantId },
  );
  const merchant = mRows[0];
  if (!merchant) fail(`merchant ${merchantId} tidak ditemukan`);

  if (args.reset || args['reset-only']) {
    if (args['dry-run']) {
      console.log('--dry-run: reset dilewati.');
    } else {
      const counts = await withTransaction((conn) => resetSeed(conn, merchant));
      console.log('Data seed lama dihapus:', counts);
    }
    if (args['reset-only']) process.exit(0);
  }

  const { rows: seededRows } = await query(
    'SELECT COUNT(*) AS n FROM products WHERE merchant_id = :merchantId AND id LIKE :seedLike',
    { merchantId, seedLike: `${SEED_PREFIX}%` },
  );
  if (Number(seededRows[0].N) > 0 && !args['dry-run']) {
    fail('data seed sudah ada untuk merchant ini. Jalankan dengan --reset untuk membuat ulang.');
  }

  const { rows: outletRows } = await query(
    `SELECT id, code, name, is_primary FROM outlets WHERE merchant_id = :merchantId AND status = 'ACTIVE'
     ORDER BY is_primary DESC, created_at FETCH FIRST 1 ROWS ONLY`,
    { merchantId },
  );
  const outlet = outletRows[0];
  if (!outlet) fail('merchant belum punya outlet ACTIVE (jalankan npm run outlet:backfill dulu)');

  const { rows: staffRows } = await query(
    `SELECT id, role, name FROM users WHERE merchant_id = :merchantId AND role IN ('OWNER','CASHIER') AND is_active = 1`,
    { merchantId },
  );
  const owner = staffRows.find((u) => u.ID === merchant.OWNER_USER_ID) ?? { ID: merchant.OWNER_USER_ID };
  const cashiers = staffRows.filter((u) => u.ROLE === 'CASHIER');

  const { rows: catRows } = await query('SELECT id, name FROM categories WHERE merchant_id = :merchantId', { merchantId });
  const { rows: prodRows } = await query('SELECT name, sku FROM products WHERE merchant_id = :merchantId', { merchantId });
  const takenNames = new Set(prodRows.map((r) => r.NAME.toLowerCase()));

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

  const { rows: firstStl } = await query(
    `SELECT TO_CHAR(MIN(period_start), 'YYYY-MM-DD"T"HH24:MI:SS.FF3"Z"') AS first_start
     FROM settlements WHERE merchant_id = :merchantId AND id NOT LIKE :seedLike`,
    { merchantId, seedLike: `${SEED_PREFIX}%` },
  );
  const hasRealSettlements = Boolean(firstStl[0]?.FIRST_START);
  // Seed settlement hanya sampai settlement asli pertama; bila belum ada, sampai jadwal terakhir yang sudah lewat.
  const settleLimitMs = hasRealSettlements ? Date.parse(firstStl[0].FIRST_START) : endAt.getTime();

  // ---------- kategori & produk ----------
  const fromMs = wibMidnight(args.from);
  const endMs = endAt.getTime();
  if (fromMs >= endMs) fail('--from harus sebelum --to');
  const catalogCreatedMs = fromMs - 3 * DAY_MS + 9 * 3600 * 1000;

  const categories = new Map(catRows.map((r) => [r.NAME, { id: r.ID, name: r.NAME, seeded: false }]));
  const newCategories = [];
  for (const name of new Set([...CATALOG, ...INACTIVE].map((p) => p[1]))) {
    if (!categories.has(name)) {
      const c = { id: sid(), name, seeded: true };
      categories.set(name, c);
      newCategories.push(c);
    }
  }

  const products = [];
  let skuNo = 1;
  for (const [name, cat, sell, cost, weight, stock] of CATALOG) {
    if (takenNames.has(name.toLowerCase())) continue;
    products.push({
      id: sid(),
      name,
      categoryId: categories.get(cat).id,
      category: cat,
      sku: `DMO-${String(skuNo++).padStart(3, '0')}`,
      sell,
      cost,
      weight,
      unlimited: !stock,
      stockCfg: stock ?? null,
      stock: stock ? stock.init : 0,
      active: 1,
      everSold: 0,
    });
  }
  for (const [name, cat, sell, cost] of INACTIVE) {
    if (takenNames.has(name.toLowerCase())) continue;
    products.push({ id: sid(), name, categoryId: categories.get(cat).id, category: cat, sku: `DMO-${String(skuNo++).padStart(3, '0')}`,
      sell, cost, weight: 0, unlimited: true, stockCfg: null, stock: 0, active: 0, everSold: 0 });
  }
  const sellable = products.filter((p) => p.active && p.weight > 0);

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
  const staffPick = () => (cashiers.length && !chance(0.15) ? pick(cashiers).ID : owner.ID);

  const moveStock = (p, qty, type, atMs, { actor, note = null, orderId = null } = {}) => {
    const before = p.stock;
    p.stock += qty;
    stockHistory.push({
      ID: sid(), PRODUCT_ID: p.id, MERCHANT_ID: merchantId, MOVEMENT_TYPE: type, QUANTITY: qty,
      STOCK_BEFORE: before, STOCK_AFTER: p.stock, ACTOR: actor, NOTE: note, ORDER_ID: orderId,
      CREATED_AT: iso(atMs), OUTLET_ID: outlet.ID,
    });
  };

  for (const p of products) {
    if (!p.unlimited) {
      p.stock = 0;
      moveStock(p, p.stockCfg.init, 'IN', catalogCreatedMs + 60_000, { actor: owner.ID, note: 'Stok awal' });
    }
  }

  const totalDays = Math.ceil((endMs - fromMs) / DAY_MS);
  for (let d = 0; d < totalDays; d += 1) {
    const dayMs = fromMs + d * DAY_MS;
    const ymd = wibYmd(dayMs);
    const dow = new Date(`${ymd}T00:00:00Z`).getUTCDay(); // 0 = Minggu
    const dom = Number(ymd.slice(8));
    const daysLeft = totalDays - 1 - d;

    // Restock pagi (07:00 WIB) untuk produk berstok yang di bawah ambang.
    for (const p of products) {
      if (p.unlimited) continue;
      const cfg = p.stockCfg;
      if (cfg.stopRestockDays && daysLeft < cfg.stopRestockDays) continue;
      if (p.stock < cfg.min) {
        const atMs = dayMs + 7 * 3600 * 1000 + randInt(0, 40) * MIN_MS;
        if (atMs < endMs) moveStock(p, cfg.restockTo - p.stock, 'IN', atMs, { actor: owner.ID, note: 'Restock dari supplier' });
      }
    }

    // Jumlah order: akhir pekan lebih ramai, tren naik, efek gajian (tgl 25–3).
    const base = dow === 6 ? 44 : dow === 0 ? 40 : dow === 5 ? 34 : 28;
    const trend = 1 + 0.35 * (d / Math.max(totalDays - 1, 1));
    const payday = dom >= 25 || dom <= 3 ? 1.15 : 1;
    const nOrders = Math.max(5, Math.round(base * trend * payday * (0.8 + rand() * 0.4)));

    const times = Array.from({ length: nOrders }, () => {
      const { h } = weighted(HOURS);
      return dayMs + h * 3600 * 1000 + randInt(0, 3599) * 1000 + randInt(0, 999);
    })
      .filter((t) => t < endMs)
      .sort((a, b) => a - b);

    const prefix = `TRX-${ymd.replaceAll('-', '')}-`;
    let seq = seqByPrefix.get(prefix) ?? 0;
    const tariff = tariffFor(ymd);

    for (const createdMs of times) {
      // Item pesanan
      const nLines = weighted([{ n: 1, weight: 40 }, { n: 2, weight: 35 }, { n: 3, weight: 17 }, { n: 4, weight: 8 }]).n;
      const chosen = new Map();
      for (let i = 0; i < nLines; i += 1) {
        const p = weighted(sellable);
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
      const cashier = staffPick();
      seq += 1;
      const paidMs = method === 'QRIS' ? createdMs + randInt(8, 75) * 1000 : createdMs + randInt(0, 2) * 1000;
      const isPaid = status === 'PAID' || status === 'REFUNDED';

      let cashReceived = null;
      let change = null;
      if (method === 'CASH') {
        const denoms = [net, Math.ceil(net / 5000) * 5000, Math.ceil(net / 10000) * 10000, Math.ceil(net / 50000) * 50000, Math.ceil(net / 100000) * 100000];
        cashReceived = weighted(denoms.map((v, i) => ({ v, weight: [20, 15, 25, 25, 15][i] }))).v;
        change = cashReceived - net;
      }

      let refundedMs = null;
      if (status === 'REFUNDED') refundedMs = paidMs + randInt(3, 50) * MIN_MS;

      orders.push({
        ID: orderId, MERCHANT_ID: merchantId, CASHIER_USER_ID: cashier, PAYMENT_ID: paymentId,
        ORDER_NUMBER: `${prefix}${String(seq).padStart(4, '0')}`, STATUS: status, METHOD: method,
        GROSS_TOTAL: gross, DISCOUNT: discount, NET_TOTAL: net, CASH_RECEIVED: cashReceived, CHANGE_AMOUNT: change,
        NOTE: chance(0.12) ? pick(ORDER_NOTES) : null, CREATED_AT: iso(createdMs),
        COMPLETED_AT: isPaid ? iso(paidMs) : null,
        REFUNDED_AT: refundedMs ? iso(refundedMs) : null,
        REFUND_REASON: refundedMs ? pick(REFUND_REASONS) : null,
        REFUND_BY: refundedMs ? owner.ID : null,
        OUTLET_ID: outlet.ID,
      });
      for (const { p, qty } of lines) {
        orderItems.push({
          ID: sid(), ORDER_ID: orderId, PRODUCT_ID: p.id, NAME: p.name, SELL_PRICE: p.sell, COST_PRICE: p.cost,
          QUANTITY: qty, UNIT: 'pcs', LINE_TOTAL: p.sell * qty,
        });
        if (isPaid) p.everSold = 1;
        if (!p.unlimited) {
          moveStock(p, -qty, 'SALE', createdMs + 50, { actor: cashier, orderId });
          if (!isPaid) {
            const relMs = status === 'EXPIRED' ? createdMs + 15 * MIN_MS + randInt(5, 60) * 1000 : createdMs + randInt(30, 240) * 1000;
            moveStock(p, qty, 'RELEASE', relMs, { actor: 'SYSTEM', orderId });
          } else if (refundedMs) {
            moveStock(p, qty, 'REFUND', refundedMs, { actor: owner.ID, note: orders.at(-1).REFUND_REASON, orderId });
          }
        }
      }

      // Pembayaran yang terkait order
      if (method === 'CASH') {
        payments.push({
          ID: paymentId, MERCHANT_ID: merchantId, ORDER_ID: orderId, SOURCE: 'POS', METHOD: 'CASH', AMOUNT: net,
          STATUS: 'SUCCESS', CREATED_AT: iso(createdMs), COMPLETED_AT: iso(paidMs), PAID_AT: iso(paidMs),
          CREATED_BY: cashier, OUTLET_ID: outlet.ID,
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
          CREATED_BY: cashier, OUTLET_ID: outlet.ID,
        });
      }
    }
    seqByPrefix.set(prefix, seq);

    // QRIS statis (pelanggan scan stiker) & Terima Pembayaran (nominal diinput owner).
    const nStatic = weighted([{ n: 0, weight: 2 }, { n: 1, weight: 3 }, { n: 2, weight: 3 }, { n: 3, weight: 2 }, { n: 4, weight: 1 }]).n;
    for (let i = 0; i < nStatic; i += 1) {
      const atMs = dayMs + randInt(8, 21) * 3600 * 1000 + randInt(0, 3599) * 1000;
      if (atMs >= endMs) continue;
      const amount = chance(0.08) ? round500(randInt(550_000, 1_500_000)) : round500(randInt(10_000, 250_000));
      const mdr = tariff ? computeMdr(amount, tariff) : null;
      payments.push({
        ID: sid(), MERCHANT_ID: merchantId, SOURCE: 'STATIC_QRIS', METHOD: 'QRIS', AMOUNT: amount, STATUS: 'SUCCESS',
        REFERENCE_NO: `SIM${hex(20).toUpperCase()}`, MDR_RATE: mdr?.ratePercent, MDR_AMOUNT: mdr?.mdrAmount,
        NET_AMOUNT: mdr?.netAmount ?? amount, NOTES: pick(STATIC_NOTES), CREATED_AT: iso(atMs), COMPLETED_AT: iso(atMs),
        CALLBACK_RECEIVED_AT: iso(atMs), PAID_AT: iso(atMs), ISSUER_NAME: pick(ISSUERS), ISSUER_RRN: hex(12),
        OUTLET_ID: outlet.ID,
      });
    }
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
        CREATED_BY: owner.ID, OUTLET_ID: outlet.ID,
      });
    }
  }

  // ---------- settlement ----------
  const refundedOrderIds = new Set(orders.filter((o) => o.STATUS === 'REFUNDED').map((o) => o.ID));
  const settleable = payments
    .filter((p) => p.STATUS === 'SUCCESS' && p.METHOD === 'QRIS' && !(p.ORDER_ID && refundedOrderIds.has(p.ORDER_ID)))
    .map((p) => ({ p, t: Date.parse(p.COMPLETED_AT ?? p.CREATED_AT) }))
    .sort((a, b) => a.t - b.t);

  const cutoffs = [];
  for (let d = -1; d <= totalDays; d += 1) {
    const dayMs = fromMs + d * DAY_MS;
    for (const w of env.settlement.windows) {
      const c = dayMs + w * MIN_MS;
      if (c > fromMs && c < settleLimitMs && c <= endMs) cutoffs.push(c);
    }
  }
  if (hasRealSettlements) cutoffs.push(settleLimitMs);
  cutoffs.sort((a, b) => a - b);

  const { rows: acctRows } = merchant.SETTLEMENT_ACCOUNT_ID
    ? await query('SELECT id, account_no_enc, holder_name FROM sim_accounts WHERE id = :id', { id: merchant.SETTLEMENT_ACCOUNT_ID })
    : { rows: [] };
  const account = acctRows[0] ?? null;

  const settlements = [];
  const mutations = [];
  let idx = 0;
  let periodStart = Math.min(Date.parse(merchant.CREATED_AT), catalogCreatedMs);
  // Tanpa rekening pencairan, settlement tidak dibuat; pembayaran QRIS dibiarkan untuk job aplikasi.
  for (const c of account ? cutoffs : []) {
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
      CREATED_AT: iso(createdMs), OUTLET_ID: outlet.ID,
    });
    for (const p of batch) p.SETTLEMENT_ID = stlId;
    mutations.push({
      ID: sid(), SIM_ACCOUNT_ID: account.ID, MUTATION_TYPE: 'SETTLEMENT', AMOUNT: gross - mdr, BALANCE_AFTER: 0,
      DESCRIPTION: `Settlement ${merchant.BUSINESS_NAME} (${batch.length} transaksi QRIS)`, SETTLEMENT_ID: stlId,
      CREATED_AT: iso(createdMs + 10),
    });
    periodStart = c;
  }
  const lastSeedCutoff = settlements.length ? settlements.at(-1).PERIOD_END : null;

  // ---------- ringkasan ----------
  const paidOrders = orders.filter((o) => o.STATUS === 'PAID');
  const paidIds = new Set(paidOrders.map((o) => o.ID));
  const sum = (arr, f) => arr.reduce((s, x) => s + f(x), 0);
  const netSales = sum(paidOrders, (o) => o.NET_TOTAL);
  const cogs = sum(orderItems.filter((i) => paidIds.has(i.ORDER_ID)), (i) => i.COST_PRICE * i.QUANTITY);
  const successPay = payments.filter((p) => p.STATUS === 'SUCCESS');
  const bySource = Object.groupBy(successPay, (p) => p.SOURCE);
  const lowStock = products.filter((p) => !p.unlimited && p.stock < p.stockCfg.min);

  console.log('');
  console.log(`Merchant      : ${merchant.BUSINESS_NAME} (${merchantId})`);
  console.log(`Outlet        : ${outlet.CODE} – ${outlet.NAME}`);
  console.log(`Periode       : ${args.from} s.d. ${wibYmd(endMs)} WIB (${totalDays} hari)`);
  console.log(`Kasir         : ${cashiers.map((c) => c.NAME).join(', ') || '-'} + owner`);
  console.log(`Kategori baru : ${newCategories.map((c) => c.name).join(', ') || '-'}`);
  console.log(`Produk        : ${products.length} (${products.filter((p) => !p.unlimited).length} berstok, ${lowStock.length} stok menipis: ${lowStock.map((p) => `${p.name}=${p.stock}`).join(', ') || '-'})`);
  console.log(`Order POS     : ${orders.length} (PAID ${paidOrders.length}, REFUNDED ${orders.length - paidOrders.length - orders.filter((o) => ['EXPIRED', 'CANCELLED'].includes(o.STATUS)).length}, EXPIRED/CANCELLED ${orders.filter((o) => ['EXPIRED', 'CANCELLED'].includes(o.STATUS)).length})`);
  console.log(`Penjualan POS : bersih ${rp(netSales)}, HPP ${rp(cogs)}, laba kotor ${rp(netSales - cogs)} (${((1 - cogs / netSales) * 100).toFixed(1)}%)`);
  for (const [src, arr] of Object.entries(bySource)) console.log(`Bayar ${src.padEnd(17)}: ${arr.length} trx, ${rp(sum(arr, (p) => p.AMOUNT))}`);
  if (!account) console.log('Catatan       : merchant belum punya rekening pencairan → settlement tidak di-seed.');
  console.log(`Settlement    : ${settlements.length} batch, bersih ${rp(sum(settlements, (s) => s.NET_AMOUNT))}, MDR ${rp(sum(settlements, (s) => s.MDR_AMOUNT))}${lastSeedCutoff ? ` (s.d. ${lastSeedCutoff})` : ''}`);
  console.log(`Stok history  : ${stockHistory.length} baris`);
  console.log('');

  if (args['dry-run']) {
    console.log('--dry-run: tidak ada yang ditulis ke database.');
    process.exit(0);
  }

  // ---------- tulis ----------
  await withTransaction(async (conn) => {
    await insertMany(conn, 'categories', { ID: 'str', MERCHANT_ID: 'str', OUTLET_ID: 'str', NAME: 'str', CREATED_AT: 'ts' },
      newCategories.map((c) => ({ ID: c.id, MERCHANT_ID: merchantId, OUTLET_ID: outlet.ID, NAME: c.name, CREATED_AT: iso(catalogCreatedMs) })));

    await insertMany(conn, 'products', {
      ID: 'str', MERCHANT_ID: 'str', OUTLET_ID: 'str', CATEGORY_ID: 'str', NAME: 'str', SKU: 'str', SELL_PRICE: 'num', COST_PRICE: 'num',
      UNIT: 'str', DESCRIPTION: 'str', ACTIVE: 'num', STOCK_CURRENT: 'num', UNLIMITED_STOCK: 'num',
      MIN_STOCK_THRESHOLD: 'num', EVER_SOLD: 'num', CREATED_AT: 'ts', UPDATED_AT: 'ts',
    }, products.map((p) => ({
      ID: p.id, MERCHANT_ID: merchantId, OUTLET_ID: outlet.ID, CATEGORY_ID: p.categoryId, NAME: p.name, SKU: p.sku, SELL_PRICE: p.sell,
      COST_PRICE: p.cost, UNIT: 'pcs', DESCRIPTION: DESCRIPTIONS[p.category] ?? null, ACTIVE: p.active,
      STOCK_CURRENT: p.unlimited ? 0 : p.stock, UNLIMITED_STOCK: p.unlimited ? 1 : 0,
      MIN_STOCK_THRESHOLD: p.unlimited ? null : p.stockCfg.min, EVER_SOLD: p.everSold,
      CREATED_AT: iso(catalogCreatedMs), UPDATED_AT: iso(endMs),
    })));

    // Stok per outlet (M10/PRD-11): app membaca stok dari outlet_product_stock, bukan products.stock_current.
    await insertMany(conn, 'outlet_product_stock', {
      ID: 'str', MERCHANT_ID: 'str', OUTLET_ID: 'str', PRODUCT_ID: 'str', STOCK_CURRENT: 'num', CREATED_AT: 'ts', UPDATED_AT: 'ts',
    }, products.filter((p) => !p.unlimited).map((p) => ({
      ID: sid(), MERCHANT_ID: merchantId, OUTLET_ID: outlet.ID, PRODUCT_ID: p.id, STOCK_CURRENT: p.stock,
      CREATED_AT: iso(catalogCreatedMs), UPDATED_AT: iso(endMs),
    })));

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

    if (account && mutations.length) {
      // Saldo berjalan: mulai dari balance_after mutasi asli terakhir sebelum mutasi seed (atau 0).
      const { rows: realMut } = await conn.execute(
        `SELECT TO_CHAR(created_at, 'YYYY-MM-DD"T"HH24:MI:SS.FF3"Z"') AS created_at, balance_after
         FROM sim_account_mutations WHERE sim_account_id = :id AND id NOT LIKE :seedLike ORDER BY created_at`,
        { id: account.ID, seedLike: `${SEED_PREFIX}%` },
      );
      let seededSoFar = 0;
      for (const m of mutations) {
        const prior = realMut.filter((r) => r.CREATED_AT < m.CREATED_AT).at(-1);
        seededSoFar += m.AMOUNT;
        m.BALANCE_AFTER = Number(prior?.BALANCE_AFTER ?? 0) + seededSoFar;
      }
      await insertMany(conn, 'sim_account_mutations', {
        ID: 'str', SIM_ACCOUNT_ID: 'str', MUTATION_TYPE: 'str', AMOUNT: 'num', BALANCE_AFTER: 'num',
        DESCRIPTION: 'str', SETTLEMENT_ID: 'str', CREATED_AT: 'ts',
      }, mutations);
      // Geser balance_after mutasi asli yang terjadi sesudah mutasi seed, lalu tambah saldo rekening.
      await conn.execute(
        `UPDATE sim_account_mutations m
         SET balance_after = balance_after + (
           SELECT NVL(SUM(s.amount), 0) FROM sim_account_mutations s
           WHERE s.sim_account_id = m.sim_account_id AND s.id LIKE :seedLike AND s.created_at < m.created_at)
         WHERE m.sim_account_id = :id AND m.id NOT LIKE :seedLike`,
        { id: account.ID, seedLike: `${SEED_PREFIX}%` },
      );
      await conn.execute(
        'UPDATE sim_accounts SET balance = balance + :delta, updated_at = SYS_EXTRACT_UTC(SYSTIMESTAMP) WHERE id = :id',
        { id: account.ID, delta: sum(mutations, (m) => m.AMOUNT) },
      );
    }

    // Merchant & outlet "sudah aktif" sejak sebelum riwayat seed agar linimasa masuk akal.
    await conn.execute(
      `UPDATE merchants SET
         created_at = LEAST(created_at, TO_TIMESTAMP(:t, 'YYYY-MM-DD"T"HH24:MI:SS.FF3"Z"')),
         activated_at = LEAST(NVL(activated_at, created_at), TO_TIMESTAMP(:t, 'YYYY-MM-DD"T"HH24:MI:SS.FF3"Z"'))
       WHERE id = :id`,
      { id: merchantId, t: iso(catalogCreatedMs - DAY_MS) },
    );
    await conn.execute(
      `UPDATE outlets SET created_at = LEAST(created_at, TO_TIMESTAMP(:t, 'YYYY-MM-DD"T"HH24:MI:SS.FF3"Z"')) WHERE id = :id`,
      { id: outlet.ID, t: iso(catalogCreatedMs - DAY_MS) },
    );
    // Belum ada settlement asli → tandai jadwal terakhir yang sudah diproses seed.
    if (!hasRealSettlements && lastSeedCutoff) {
      const t = { t: lastSeedCutoff };
      await conn.execute(
        `UPDATE outlets SET settlement_last_run_at = TO_TIMESTAMP(:t, 'YYYY-MM-DD"T"HH24:MI:SS.FF3"Z"')
         WHERE id = :id AND (settlement_last_run_at IS NULL OR settlement_last_run_at < TO_TIMESTAMP(:t, 'YYYY-MM-DD"T"HH24:MI:SS.FF3"Z"'))`,
        { id: outlet.ID, ...t },
      );
      if (outlet.IS_PRIMARY === 1) {
        await conn.execute(
          `UPDATE merchants SET settlement_last_run_at = TO_TIMESTAMP(:t, 'YYYY-MM-DD"T"HH24:MI:SS.FF3"Z"')
           WHERE id = :id AND (settlement_last_run_at IS NULL OR settlement_last_run_at < TO_TIMESTAMP(:t, 'YYYY-MM-DD"T"HH24:MI:SS.FF3"Z"'))`,
          { id: merchantId, ...t },
        );
      }
    }
  });

  console.log('Data demo berhasil ditulis. Hapus kapan saja dengan: npm run seed:pos -- --reset-only');
} catch (err) {
  console.error('Seeder gagal:', err.message);
  process.exitCode = 1;
} finally {
  await closeOraclePool();
}
