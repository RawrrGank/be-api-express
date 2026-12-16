/**
 * Rekap bulanan revenue sebagai PDF 1.4 murni vektor (pola dari qris-pdf.js), tanpa dependensi PDF.
 * Font standar Helvetica/Helvetica-Bold (Type1 bawaan PDF).
 */

const W = 595; // A4 potret
const H = 842;
const MARGIN = 50;

const pdfText = (s) =>
  String(s ?? '')
    .replace(/[^\x20-\x7e]/g, '')
    .replace(/[\\()]/g, (c) => `\\${c}`);

const rupiah = (n) => `Rp ${Number(n).toLocaleString('id-ID')}`;

// Semua teks rata kiri
const text = (t, x, y, size, bold = false) =>
  `BT /${bold ? 'F2' : 'F1'} ${size} Tf ${x} ${y} Td (${pdfText(t)}) Tj ET`;

const line = (x1, y1, x2, y2) => `0.8 0.8 0.8 RG 0.5 w ${x1} ${y1} m ${x2} ${y2} l S`;

/** @returns {Buffer} */
export const buildRecapPdf = ({ merchantName, month, monthLabel, daily, bySource, posOrders, byOutlet = null, outletLabel = null }) => {
  const ops = [];
  let y = H - MARGIN - 30;

  // Header
  ops.push(text('wondr Merchant', MARGIN, y, 14, true));
  y -= 20;
  ops.push(text(`Rekap Revenue - ${monthLabel}`, MARGIN, y, 11));
  y -= 10;
  ops.push(line(MARGIN, y, W - MARGIN, y));
  y -= 20;

  ops.push(text(`Merchant: ${merchantName}`, MARGIN, y, 10));
  y -= 20;
  ops.push(text(`Bulan: ${month}`, MARGIN, y, 10));
  y -= 25;
  if (outletLabel) {
    ops.push(text(`Outlet: ${outletLabel}`, MARGIN, y, 10));
    y -= 20;
  }

  // Total revenue
  const totalRevenue = daily.reduce((s, d) => s + d.total, 0);
  const totalCount = daily.reduce((s, d) => s + d.count, 0);
  ops.push(text('Ringkasan Revenue', MARGIN, y, 11, true));
  y -= 16;
  ops.push(text(`Total Penerimaan : ${rupiah(totalRevenue)}`, MARGIN, y, 10));
  y -= 15;
  ops.push(text(`Jumlah Transaksi : ${totalCount}`, MARGIN, y, 10));
  y -= 15;
  ops.push(text(`Rata-rata        : ${totalCount ? rupiah(Math.round(totalRevenue / totalCount)) : 'Rp 0'}`, MARGIN, y, 10));
  y -= 25;

  // Per sumber
  ops.push(text('Rincian Per Sumber', MARGIN, y, 11, true));
  y -= 16;
  const sourceLabels = { STATIC_QRIS: 'QRIS Statis', TERIMA_PEMBAYARAN: 'Terima Pembayaran', POS: 'POS Kasir' };
  for (const [src, label] of Object.entries(sourceLabels)) {
    const s = bySource[src] ?? { total: 0, count: 0 };
    ops.push(text(`${label} : ${rupiah(s.total)} (${s.count} trx)`, MARGIN, y, 10));
    y -= 15;
  }
  y -= 10;

  // POS orders (jika ada)
  const posTotal = Object.values(posOrders).reduce((s, v) => s + v.count, 0);
  if (posTotal > 0) {
    ops.push(text('Ringkasan Order POS', MARGIN, y, 11, true));
    y -= 16;
    for (const [method, v] of Object.entries(posOrders)) {
      ops.push(text(`${method} : ${rupiah(v.total)} (${v.count} order)`, MARGIN, y, 10));
      y -= 15;
    }
    y -= 10;
  }

  if (byOutlet?.length) {
    ops.push(text('Rincian Per Outlet', MARGIN, y, 11, true));
    y -= 16;
    for (const row of byOutlet) {
      if (y < MARGIN + 20) break;
      ops.push(text(`${row.outlet.code} - ${row.outlet.name}: ${rupiah(row.total)} (${row.count} trx)`, MARGIN, y, 9));
      y -= 13;
    }
    y -= 10;
  }

  // Tabel harian (kolom: tanggal, total, jumlah)
  if (daily.length > 0) {
    ops.push(text('Rincian Harian', MARGIN, y, 11, true));
    y -= 16;
    ops.push(line(MARGIN, y + 2, W - MARGIN, y + 2));
    ops.push(text('Tanggal', MARGIN, y - 4, 9, true));
    ops.push(text('Total', MARGIN + 160, y - 4, 9, true));
    ops.push(text('Trx', MARGIN + 300, y - 4, 9, true));
    y -= 18;
    for (const d of daily) {
      if (y < MARGIN + 20) break; // potong jika keluar halaman (shortcut: rekap >~70 hari tidak diuji, naikkan ke multi-page jika perlu)
      ops.push(text(d.date, MARGIN, y, 9));
      ops.push(text(rupiah(d.total), MARGIN + 160, y, 9));
      ops.push(text(String(d.count), MARGIN + 300, y, 9));
      y -= 13;
    }
  }

  // Footer
  ops.push(text('Dicetak dari wondr Merchant', MARGIN, MARGIN - 10, 8));

  const content = ops.join('\n');
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>',
    `<< /Length ${Buffer.byteLength(content, 'latin1')} >>\nstream\n${content}\nendstream`,
  ];

  let pdf = '%PDF-1.4\n%\xe2\xe3\xcf\xd3\n';
  const offsets = [];
  objects.forEach((obj, i) => {
    offsets.push(Buffer.byteLength(pdf, 'latin1'));
    pdf += `${i + 1} 0 obj\n${obj}\nendobj\n`;
  });
  const xref = Buffer.byteLength(pdf, 'latin1');
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  pdf += offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('');
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf, 'latin1');
};
