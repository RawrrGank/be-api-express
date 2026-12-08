import QRCode from 'qrcode';

/**
 * PDF QRIS statis siap cetak (QR-12): penanda QRIS, nama merchant, QR, NMID. Ukuran A5 potret.
 * Ditulis langsung sebagai PDF 1.4 vektor (QR = kumpulan persegi; font standar Helvetica) tanpa dependensi PDF.
 *
 * Catatan: logo resmi QRIS adalah aset berlisensi dan tidak disertakan di repo; dipakai penanda teks "QRIS".
 */

const W = 420; // A5: 148 x 210 mm dalam point
const H = 595;

// Helvetica (WinAnsi) — buang karakter di luar ASCII cetak & escape karakter khusus PDF.
const pdfText = (s) =>
  String(s ?? '')
    .replace(/[^\x20-\x7e]/g, '')
    .replace(/[\\()]/g, (c) => `\\${c}`);

// Perkiraan lebar teks Helvetica (rata-rata 0.52 em) untuk perataan tengah.
const centerX = (text, size, bold = false) => (W - pdfText(text).length * size * (bold ? 0.58 : 0.52)) / 2;

const textOp = (text, size, y, { bold = false, color = '0.07 0.19 0.18' } = {}) =>
  `BT ${color} rg /${bold ? 'F2' : 'F1'} ${size} Tf ${centerX(text, size, bold).toFixed(1)} ${y} Td (${pdfText(text)}) Tj ET`;

const qrPath = (qrString, x0, y0, size) => {
  const { modules } = QRCode.create(qrString, { errorCorrectionLevel: 'M' });
  const n = modules.size;
  const quiet = 2;
  const cell = size / (n + quiet * 2);
  const rects = [];
  for (let r = 0; r < n; r += 1) {
    for (let c = 0; c < n; c += 1) {
      if (!modules.get(r, c)) continue;
      const x = x0 + (c + quiet) * cell;
      const y = y0 + size - (r + quiet + 1) * cell;
      rects.push(`${x.toFixed(2)} ${y.toFixed(2)} ${cell.toFixed(2)} ${cell.toFixed(2)} re`);
    }
  }
  return `0 0 0 rg\n${rects.join('\n')}\nf`;
};

/** @returns {Buffer} isi berkas PDF */
export const buildStaticQrisPdf = ({ qrString, merchantName, nmid, city }) => {
  const qrSize = 270;
  const qrX = (W - qrSize) / 2;
  const qrY = 175;

  const content = [
    // Latar & bingkai
    '1 1 1 rg 0 0 420 595 re f',
    '0.07 0.19 0.18 rg 0 520 420 75 re f',
    // Penanda QRIS
    '1 1 1 rg 172 540 76 34 re f',
    textOp('QRIS', 20, 550, { bold: true, color: '0.89 0.38 0.06' }),
    textOp('QR Code Standar Pembayaran Nasional', 9, 526, { color: '1 1 1' }),
    // Nama merchant
    textOp(merchantName, 20, 480, { bold: true }),
    textOp(`NMID: ${nmid}`, 11, 460),
    // Bingkai QR
    `0.86 0.9 0.89 RG 1.5 w ${qrX - 8} ${qrY - 8} ${qrSize + 16} ${qrSize + 16} re S`,
    qrPath(qrString, qrX, qrY, qrSize),
    textOp(city ? `${city}` : '', 11, 150),
    textOp('Scan untuk membayar dengan aplikasi pembayaran apa pun', 9, 120, { color: '0.31 0.38 0.37' }),
    textOp('Dicetak dari wondr Merchant', 8, 40, { color: '0.31 0.38 0.37' }),
  ].join('\n');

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
