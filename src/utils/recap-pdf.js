/**
 * Rekap bulanan sebagai PDF A4 via pdfmake (ANL-03): ringkasan uang masuk, penjualan kasir, produk dan paket
 * per outlet, lalu rincian harian. Warna dan huruf mengikuti token aplikasi mobile.
 *
 * pdfmake 0.3.x di Node: constructor Printer butuh font & urlResolver di-inject manual. Dokumen ini tidak
 * memuat URL, jadi urlResolver cukup stub (resolve noop).
 */
import { readFileSync } from 'node:fs';
import PrinterMod from 'pdfmake/js/Printer.js';
import { NO_OUTLET } from '../modules/analytics/recap.js';
import { toJakartaIso } from './datetime.js';
import { MERCHANT_TEXT, PILL, WORDMARK } from './qris-logo.js';

const PdfPrinter = PrinterMod.default ?? PrinterMod;

const TEAL = '#3FD8D5';
const TEAL_DARK = '#3AA8A0';
const TEAL_TINT = '#F0FCFC';
const INK = '#12302D';
const MUTED = '#4D6461';
const LINE = '#E5E8E8';
const LINE_STRONG = '#7F9592';

const PAGE = { width: 595.28, height: 841.89, margin: 36 };
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
const DAYS = ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'];

const number = (n) => Number(n ?? 0).toLocaleString('id-ID');
const rupiah = (n) => `Rp${number(n)}`;
const weekday = (date) => new Date(`${date}T00:00:00Z`).getUTCDay();
const shortDate = (date) => `${Number(date.slice(8, 10))} ${MONTHS[Number(date.slice(5, 7)) - 1]}`;
const share = (part, total) => (total ? `${Math.round((part / total) * 100)}%` : '-');
// Font tidak memuat emoji; tanpa ini nama usaha/produk beremoji tercetak sebagai kotak kosong.
const clean = (text) => String(text ?? '').replace(/\p{Extended_Pictographic}|\u200D|\uFE0F/gu, '').replace(/\s+/g, ' ').trim() || '-';

/** Operator path PDF (qris-logo.js) → elemen <path> SVG. */
const toSvgPaths = (ops, recolor = {}) => {
  let fill = INK;
  let d = '';
  const paths = [];
  for (const line of ops.split('\n')) {
    const parts = line.trim().split(/\s+/);
    const op = parts.pop();
    if (op === 'rg') {
      const hex = `#${parts.map((v) => Math.round(Number(v) * 255).toString(16).padStart(2, '0')).join('')}`;
      fill = recolor[hex] ?? hex;
    } else if (op === 'f') {
      paths.push(`<path fill="${fill}" fill-rule="nonzero" d="${d}"/>`);
      d = '';
    } else {
      d += `${op === 'h' ? 'Z' : op.toUpperCase()}${parts.join(' ')} `;
    }
  }
  return paths.join('');
};

// Huruf "wondr" aslinya putih (untuk latar teal); di kertas putih dipakai teal tua.
const LOGO = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="26 50 909 171">${toSvgPaths(WORDMARK, { '#ffffff': TEAL_DARK })}<rect x="${PILL[0]}" y="${PILL[1]}" width="${PILL[2]}" height="${PILL[3]}" rx="12" fill="#E6F776"/>${toSvgPaths(MERCHANT_TEXT)}</svg>`;

let printer;
const getPrinter = () => {
  if (!printer) {
    const font = (name) => readFileSync(new URL(`../assets/fonts/${name}.ttf`, import.meta.url));
    const normal = font('PlusJakartaSans_400Regular');
    const bold = font('PlusJakartaSans_700Bold');
    printer = new PdfPrinter({ Jakarta: { normal, bold, italics: normal, bolditalics: bold } }, undefined, { resolve() {}, async resolved() {} });
  }
  return printer;
};

const renderPdf = async (docDefinition) => {
  const doc = await getPrinter().createPdfKitDocument(docDefinition);
  return new Promise((resolve, reject) => {
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    doc.end();
  });
};

const heading = (text, note) => ({
  headlineLevel: 1,
  margin: [0, 16, 0, 3],
  columns: [
    { text, bold: true, fontSize: 12, width: note ? 'auto' : '*' },
    ...(note ? [{ text: note, fontSize: 8.5, color: MUTED, alignment: 'right', margin: [12, 3, 0, 0], width: '*' }] : []),
  ],
});

const note = (text) => ({ text, color: MUTED, fontSize: 8.5, lineHeight: 1.25, margin: [0, 5, 0, 0] });

/**
 * Tabel dengan judul kolom yang berulang di tiap halaman. `columns` = [judul, lebar, rata kanan?].
 * `strongAfter` berisi indeks baris data yang diberi garis lebih gelap (pemisah pekan).
 */
const table = (columns, rows, { total, padding = 4, strongAfter = new Set() } = {}) => {
  const line = (values, extra) => values.map((value, i) => ({ text: value, alignment: columns[i][2] ? 'right' : 'left', ...extra }));
  const body = [line(columns.map(([title]) => title), { bold: true, color: MUTED }), ...rows.map((row) => line(row)), ...(total ? [line(total, { bold: true })] : [])];
  return {
    table: { headerRows: 1, keepWithHeaderRows: 1, dontBreakRows: true, widths: columns.map(([, width]) => width), body },
    layout: {
      hLineWidth: (i) => (i === 0 || i === body.length ? 0 : 0.6),
      hLineColor: (i) => {
        if (total && i === body.length - 1) return INK;
        return i === 1 || strongAfter.has(i - 2) ? LINE_STRONG : LINE;
      },
      vLineWidth: () => 0,
      paddingLeft: () => 5,
      paddingRight: () => 5,
      paddingTop: () => padding,
      paddingBottom: () => padding,
    },
  };
};

const incomeColumns = (...first) => [
  ...first, ['Transaksi', 52, true], ['Uang masuk', 82, true], ['MDR', 66, true], ['Dana bersih', 82, true],
];
const incomeCells = (r) => [number(r.count), rupiah(r.total), rupiah(r.mdr), rupiah(r.net)];

const summary = (total, previous) => {
  const change = previous?.total ? ((total.total - previous.total) / previous.total) * 100 : null;
  const percent = change === null ? '' : `${Math.abs(change).toLocaleString('id-ID', { maximumFractionDigits: 1 })}%`;
  const direction = change > 0 ? `Naik ${percent}` : `Turun ${percent}`;
  const compared = change !== null && `${change === 0 ? 'Sama dengan' : `${direction} dari`} ${previous.label} (${rupiah(previous.total)})`;
  const fontSize = rupiah(total.total).length > 15 ? 14 : 17; // nominal belasan miliar tetap satu baris
  const figure = (label, value, detail) => ({
    width: '*',
    stack: [
      { text: label, color: MUTED, fontSize: 9 },
      { text: value, bold: true, fontSize, margin: [0, 2, 0, 2] },
      { text: detail, color: MUTED, fontSize: 8 },
    ],
  });
  const operator = (text) => ({ width: 16, text, color: MUTED, fontSize: 15, margin: [0, 13, 0, 0] });
  // Tiga angka memakai lebar yang sama dan rata tengah; satu sel latar supaya tidak ada garis sambungan antar kolom.
  const figures = {
    columns: [
      figure('Uang masuk QRIS', rupiah(total.total), `${number(total.count)} transaksi`), operator('−'),
      figure('Potongan MDR', rupiah(total.mdr), 'Biaya layanan QRIS'), operator('='),
      figure('Dana bersih', rupiah(total.net), 'Setelah potongan MDR'),
    ],
  };
  const stack = compared ? [figures, { text: compared, color: MUTED, fontSize: 8.5, margin: [0, 9, 0, 0] }] : [figures];
  return {
    margin: [0, 14, 0, 0],
    table: { widths: ['*'], body: [[{ stack, alignment: 'center', fillColor: TEAL_TINT, margin: [6, 12, 6, 12] }]] },
    layout: 'noBorders',
  };
};

const cashierSection = ({ orders, ordersTotal: sum }) => {
  if (!sum.count && !sum.refundCount) return [];
  const out = [
    heading('Penjualan kasir', 'Order lunas, tunai dan QRIS'),
    table(
      [['Metode', '*'], ['Order', 52, true], ['Penjualan kotor', 92, true], ['Diskon', 76, true], ['Penjualan bersih', 92, true]],
      orders.map((o) => [o.label, number(o.count), rupiah(o.gross), rupiah(o.discount), rupiah(o.net)]),
      { total: ['Total', number(sum.count), rupiah(sum.gross), rupiah(sum.discount), rupiah(sum.net)] },
    ),
    note('Tunai tidak termasuk uang masuk QRIS di atas. Penjualan QRIS dari kasir sudah termasuk, di baris POS Kasir.'),
  ];
  if (sum.refundCount) {
    out.push(
      heading('Refund', 'Tidak dihitung dalam penjualan kasir'),
      table(
        [['Metode', '*'], ['Order', 52, true], ['Nilai refund', 92, true]],
        orders.filter((o) => o.refundCount).map((o) => [o.label, number(o.refundCount), rupiah(o.refundTotal)]),
        { total: ['Total', number(sum.refundCount), rupiah(sum.refundTotal)] },
      ),
      note('Pembayaran QRIS dari order yang direfund tetap tercatat sebagai uang masuk, tetapi tidak ikut dicairkan bila refund dicatat sebelum pencairan.'),
    );
  }
  return out;
};

const outletLabel = (outlet) => (outlet?.id ? clean(`${outlet.code} - ${outlet.name}`) : NO_OUTLET.name);

const productSections = ({ productBreakdown = [], bundleSales = [] } = {}) => {
  const add = (rows, key) => rows.reduce((sum, row) => sum + row[key], 0);
  const groups = Map.groupBy(productBreakdown, (p) => p.outlet?.id ?? null);
  const out = [...groups.values()].flatMap((rows) => [
    heading(`Produk terjual · ${outletLabel(rows[0].outlet)}`),
    table(
      [['Produk', '*'], ['Satuan', 44, true], ['Lewat paket', 60, true], ['Terjual', 44, true], ['Pendapatan', 82, true], ['HPP', 82, true]],
      rows.map((p) => [
        clean(p.name), number(p.singleQuantity), number(p.bundleQuantity), number(p.quantity), rupiah(p.total), p.cost == null ? '-' : rupiah(p.cost),
      ]),
      {
        total: [
          'Total', number(add(rows, 'singleQuantity')), number(add(rows, 'bundleQuantity')), number(add(rows, 'quantity')), rupiah(add(rows, 'total')),
          rows.some((p) => p.cost == null) ? '-' : rupiah(add(rows, 'cost')),
        ],
      },
    ),
  ]);
  if (out.length) out.push(note('Pendapatan produk dihitung sebelum diskon order. HPP "-" berarti ada harga modal yang belum diisi.'));
  if (bundleSales.length) {
    out.push(
      heading('Paket terjual', 'Pendapatannya sudah dibagi ke produk di atas'),
      table(
        [['Paket', '*'], ['Outlet', 170], ['Terjual', 52, true], ['Pendapatan', 82, true]],
        bundleSales.map((b) => [clean(b.name), outletLabel(b.outlet), number(b.quantity), rupiah(b.total)]),
        { total: ['Total', '', number(add(bundleSales, 'quantity')), rupiah(add(bundleSales, 'total'))] },
      ),
    );
  }
  return out;
};

const dailySection = ({ daily, total }) => {
  if (!daily.length) return [];
  const sundays = new Set(daily.flatMap((d, i) => (weekday(d.date) === 0 && i < daily.length - 1 ? [i] : [])));
  const definition = (term, text) => ({ stack: [{ text: term, bold: true }, { text, color: MUTED, lineHeight: 1.2 }], fontSize: 8.5 });
  return [
    { text: 'Rincian harian', bold: true, fontSize: 16, pageBreak: 'before' },
    { ...note('Uang masuk QRIS per tanggal (WIB). Garis yang lebih gelap memisahkan tiap pekan.'), margin: [0, 2, 0, 10] },
    table(
      incomeColumns(['Tanggal', '*']),
      daily.map((d) => [`${DAYS[weekday(d.date)]}, ${shortDate(d.date)}`, ...incomeCells(d)]),
      { total: ['Total', ...incomeCells(total)], padding: 2.6, strongAfter: sundays },
    ),
    {
      margin: [0, 12, 0, 0],
      columnGap: 16,
      columns: [
        definition('Uang masuk', 'Pembayaran QRIS yang berhasil. Tunai tidak dihitung.'),
        definition('MDR', 'Biaya layanan QRIS yang dipotong dari pembayaran.'),
        definition('Dana bersih', 'Uang masuk dikurangi MDR, menurut tanggal bayar. Tanggal cair ke rekening bisa berbeda.'),
      ],
    },
  ];
};

/**
 * @param {object} input
 * @param {ReturnType<typeof import('../modules/analytics/recap.js').buildRecap>} input.recap
 * @param {{label: string, total: number}|null} input.previous periode pembanding; null = tidak ditampilkan.
 * @returns {Promise<Buffer>} PDF rekap bulanan.
 */
export const buildRecapPdf = async ({ merchantName, monthLabel, periodLabel, outlet = null, recap, productSales, previous = null, now = new Date() }) => {
  const { total, bySource, byOutlet } = recap;
  const merchant = clean(merchantName);
  const wib = toJakartaIso(now);
  const createdAt = `${shortDate(wib)} ${wib.slice(0, 4)}, ${wib.slice(11, 16).replace(':', '.')} WIB`;
  const totalRow = incomeCells(total);

  const content = [
    {
      columns: [
        { svg: LOGO, width: 128 },
        {
          alignment: 'right',
          lineHeight: 1.25,
          fontSize: 9.5,
          stack: [
            { text: merchant, bold: true },
            { text: outlet ? outletLabel(outlet) : `Semua outlet (${byOutlet?.length ?? 0})`, color: MUTED },
            { text: periodLabel, color: MUTED },
          ],
        },
      ],
    },
    { text: `Rekap ${monthLabel}`, bold: true, fontSize: 24, margin: [0, 10, 0, 0] },
    summary(total, previous),
    heading('Dari mana uangnya'),
    table(
      [...incomeColumns(['Sumber', '*']), ['Porsi', 40, true]],
      bySource.map((s) => [s.label, ...incomeCells(s), share(s.total, total.total)]),
      { total: ['Total', ...totalRow, total.total ? '100%' : '-'] },
    ),
  ];
  if (byOutlet?.length) {
    content.push(
      heading('Per outlet'),
      table(
        [...incomeColumns(['Kode', 'auto'], ['Outlet', '*']), ['Porsi', 40, true]],
        byOutlet.map((o) => [clean(o.outlet.code), clean(o.outlet.name), ...incomeCells(o), share(o.total, total.total)]),
        { total: ['Total', '', ...totalRow, total.total ? '100%' : '-'] },
      ),
    );
  }
  content.push(...cashierSection(recap), ...productSections(productSales), ...dailySection(recap));

  return renderPdf({
    pageSize: 'A4',
    pageMargins: [PAGE.margin, 34, PAGE.margin, 50],
    info: { title: `Rekap ${monthLabel} - ${merchant}` },
    defaultStyle: { font: 'Jakarta', fontSize: 9.5, color: INK },
    background: { canvas: [{ type: 'rect', x: 0, y: 0, w: PAGE.width, h: 8, color: TEAL }] },
    content,
    // Judul bagian tidak boleh tertinggal sendirian di dasar halaman.
    pageBreakBefore: (node) => node.headlineLevel === 1 && node.startPosition.top > PAGE.height - 130,
    footer: (currentPage, pageCount) => ({
      margin: [PAGE.margin, 8, PAGE.margin, 0],
      fontSize: 8,
      color: MUTED,
      stack: [
        { canvas: [{ type: 'line', x1: 0, y1: 0, x2: PAGE.width - PAGE.margin * 2, y2: 0, lineWidth: 0.6, lineColor: LINE_STRONG }] },
        {
          margin: [0, 6, 0, 0],
          columns: [
            { text: `${merchant} · Rekap ${monthLabel} · dibuat ${createdAt}` },
            { text: `Halaman ${currentPage} dari ${pageCount}`, alignment: 'right', width: 90 },
          ],
        },
      ],
    }),
  });
};
