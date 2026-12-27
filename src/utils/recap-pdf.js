/**
 * Rekap bulanan revenue sebagai PDF via pdfmake (ANL-03). Tabel, rata-kanan nominal, dan
 * pemisahan halaman otomatis — rekap bulan penuh tidak lagi terpotong.
 *
 * pdfmake 0.3.x di Node: constructor Printer butuh font & urlResolver di-inject manual. Font Roboto
 * diambil dari vfs bawaan (tanpa berkas .ttf di repo). Dokumen ini tidak memuat URL/gambar, jadi
 * urlResolver cukup stub (resolve noop) — menghindari plumbing URLResolver/virtual-fs.
 */
import PrinterMod from 'pdfmake/js/Printer.js';
import pdfFonts from 'pdfmake/build/vfs_fonts.js';

const PdfPrinter = PrinterMod.default ?? PrinterMod;
const vfs = pdfFonts.vfs ?? pdfFonts.default?.vfs ?? pdfFonts.default ?? pdfFonts;

const NAVY = '#15294d';
const MUTED = '#5a6472';
const LIGHT = '#eef1f6';
const BORDER = '#d5dae2';
const ZEBRA = '#f7f9fc';

const rupiah = (n) => `Rp ${Number(n ?? 0).toLocaleString('id-ID')}`;
const mdrOf = (o) => o?.mdr ?? 0;
const netOf = (o) => o?.net ?? ((o?.total ?? 0) - mdrOf(o)); // Net = Bruto − MDR

let printer;
const getPrinter = () => {
  if (!printer) {
    const fonts = {
      Roboto: {
        normal: Buffer.from(vfs['Roboto-Regular.ttf'], 'base64'),
        bold: Buffer.from(vfs['Roboto-Medium.ttf'], 'base64'),
        italics: Buffer.from(vfs['Roboto-Italic.ttf'], 'base64'),
        bolditalics: Buffer.from(vfs['Roboto-MediumItalic.ttf'], 'base64'),
      },
    };
    printer = new PdfPrinter(fonts, undefined, { resolve() {}, async resolved() {} });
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

// Garis tipis horizontal + zebra baris genap (keterbacaan ala mutasi rekening). Header punya fill sendiri.
const tableLayout = {
  hLineWidth: (i, node) => (i === 0 || i === node.table.body.length ? 0.8 : 0.3),
  vLineWidth: () => 0,
  hLineColor: () => BORDER,
  fillColor: (rowIndex) => (rowIndex > 0 && rowIndex % 2 === 0 ? ZEBRA : null),
  paddingLeft: () => 6,
  paddingRight: () => 6,
  paddingTop: () => 4,
  paddingBottom: () => 4,
};

const kpiCard = (label, value) => ({
  table: {
    widths: ['*'],
    body: [[{ fillColor: LIGHT, border: [false, false, false, false], margin: [10, 7, 10, 7], stack: [
      { text: label, color: MUTED, fontSize: 9 },
      { text: value, bold: true, fontSize: 13, margin: [0, 2, 0, 0] },
    ] }]],
  },
  layout: 'noBorders',
});

/** Seksi tabel: judul + tabel (header tebal, kolom nominal rata-kanan). */
const section = (title, headers, rows) => [
  { text: title, bold: true, fontSize: 11, color: NAVY, margin: [0, 14, 0, 6] },
  {
    table: {
      headerRows: 1,
      widths: headers.map((h) => h.width),
      body: [
        headers.map((h) => ({ text: h.text, bold: true, alignment: h.alignment ?? 'left', fillColor: LIGHT })),
        ...rows,
      ],
    },
    layout: tableLayout,
  },
];

const money = (n) => ({ text: rupiah(n), alignment: 'right' });
const num = (n) => ({ text: String(n ?? 0), alignment: 'right' });

/**
 * @returns {Promise<Buffer>} PDF rekap bulanan.
 */
export const buildRecapPdf = async ({
  merchantName, month, monthLabel, daily, bySource, posOrders, byOutlet = null, outletLabel = null, productSales = null,
}) => {
  const totalRevenue = daily.reduce((s, d) => s + d.total, 0);
  const totalCount = daily.reduce((s, d) => s + d.count, 0);
  const totalMdr = daily.reduce((s, d) => s + mdrOf(d), 0);
  const totalNet = totalRevenue - totalMdr;

  const content = [
    // Header band
    {
      table: { widths: ['*'], body: [[{ fillColor: NAVY, border: [false, false, false, false], margin: [14, 12, 14, 12], stack: [
        { text: 'wondr Merchant', color: 'white', bold: true, fontSize: 16 },
        { text: `Rekap Pendapatan — ${monthLabel}`, color: 'white', fontSize: 11, margin: [0, 2, 0, 0] },
      ] }]] },
      layout: 'noBorders',
    },
    { text: `${merchantName || '-'}  ·  ${outletLabel ?? 'Semua Outlet'}  ·  Periode ${month}`, color: MUTED, fontSize: 9, margin: [2, 6, 0, 0] },
    // KPI
    { columns: [
      kpiCard('Total Penerimaan', rupiah(totalRevenue)),
      kpiCard('Total MDR', rupiah(totalMdr)),
      kpiCard('Dana Bersih', rupiah(totalNet)),
      kpiCard('Jumlah Transaksi', String(totalCount)),
    ], columnGap: 8, margin: [0, 12, 0, 0] },
  ];

  // Per sumber
  const sourceLabels = { STATIC_QRIS: 'QRIS Statis', TERIMA_PEMBAYARAN: 'Terima Pembayaran', POS: 'POS Kasir' };
  content.push(...section(
    'Rincian Per Sumber',
    [
      { text: 'Sumber', width: '*' },
      { text: 'Bruto', width: 'auto', alignment: 'right' },
      { text: 'MDR', width: 'auto', alignment: 'right' },
      { text: 'Dana Bersih', width: 'auto', alignment: 'right' },
      { text: 'Trx', width: 'auto', alignment: 'right' },
    ],
    Object.entries(sourceLabels).map(([src, label]) => {
      const s = bySource[src] ?? { total: 0, count: 0 };
      return [label, money(s.total), money(mdrOf(s)), money(netOf(s)), num(s.count)];
    }),
  ));

  // Ringkasan order POS (jika ada)
  if (Object.values(posOrders).some((v) => v.count > 0)) {
    content.push(...section(
      'Ringkasan Order POS',
      [{ text: 'Metode', width: '*' }, { text: 'Total', width: 'auto', alignment: 'right' }, { text: 'Order', width: 'auto', alignment: 'right' }],
      Object.entries(posOrders).map(([method, v]) => [method, money(v.total), num(v.count)]),
    ));
  }

  // Penjualan paket & rincian produk (PRD-12): komponen paket ikut dihitung per produk tanpa hitungan ganda.
  const outletName = (o) => (o ? `${o.code} - ${o.name}` : '-');
  if (productSales?.bundleSales?.length) {
    content.push(...section(
      'Penjualan Paket',
      [
        { text: 'Outlet', width: 'auto' },
        { text: 'Paket', width: '*' },
        { text: 'Terjual', width: 'auto', alignment: 'right' },
        { text: 'Pendapatan', width: 'auto', alignment: 'right' },
      ],
      productSales.bundleSales.map((b) => [outletName(b.outlet), b.name, num(b.quantity), money(b.total)]),
    ));
  }
  if (productSales?.productBreakdown?.length) {
    content.push(...section(
      'Rincian Produk',
      [
        { text: 'Outlet', width: 'auto' },
        { text: 'Produk', width: '*' },
        { text: 'Satuan', width: 'auto', alignment: 'right' },
        { text: 'Via Paket', width: 'auto', alignment: 'right' },
        { text: 'Pendapatan', width: 'auto', alignment: 'right' },
        { text: 'HPP', width: 'auto', alignment: 'right' },
      ],
      productSales.productBreakdown.map((p) => [
        outletName(p.outlet), p.name, num(p.singleQuantity), num(p.bundleQuantity), money(p.total),
        p.cost == null ? { text: '-', alignment: 'right' } : money(p.cost),
      ]),
    ));
  }

  // Per outlet (jika semua outlet)
  if (byOutlet?.length) {
    content.push(...section(
      'Rincian Per Outlet',
      [
        { text: 'Kode', width: 'auto' },
        { text: 'Nama', width: '*' },
        { text: 'Bruto', width: 'auto', alignment: 'right' },
        { text: 'MDR', width: 'auto', alignment: 'right' },
        { text: 'Dana Bersih', width: 'auto', alignment: 'right' },
        { text: 'Trx', width: 'auto', alignment: 'right' },
      ],
      byOutlet.map((row) => [row.outlet.code, row.outlet.name, money(row.total), money(mdrOf(row)), money(netOf(row)), num(row.count)]),
    ));
  }

  // Rincian harian — pdfmake pecah halaman otomatis, header berulang (headerRows:1)
  if (daily.length) {
    content.push(...section(
      'Rincian Harian',
      [
        { text: 'Tanggal', width: '*' },
        { text: 'Bruto', width: 'auto', alignment: 'right' },
        { text: 'MDR', width: 'auto', alignment: 'right' },
        { text: 'Dana Bersih', width: 'auto', alignment: 'right' },
        { text: 'Trx', width: 'auto', alignment: 'right' },
      ],
      daily.map((d) => [d.date, money(d.total), money(mdrOf(d)), money(netOf(d)), num(d.count)]),
    ));
  }

  return renderPdf({
    pageSize: 'A4',
    pageMargins: [40, 44, 40, 48],
    defaultStyle: { font: 'Roboto', fontSize: 10 },
    content,
    footer: (currentPage, pageCount) => ({
      margin: [40, 0, 40, 0],
      columns: [
        { text: 'Dicetak dari wondr Merchant', color: MUTED, fontSize: 8 },
        { text: `Halaman ${currentPage} / ${pageCount}`, color: MUTED, fontSize: 8, alignment: 'right' },
      ],
    }),
  });
};
