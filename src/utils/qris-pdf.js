import QRCode from 'qrcode';
import { LOGO_VIEWBOX_WIDTH, MERCHANT_TEXT, PILL, WORDMARK } from './qris-logo.js';

/**
 * PDF QRIS statis siap cetak (QR-12), ukuran A4 potret: header teal (QRIS, logo, nama, NMID),
 * kartu QR, langkah "Cara bayar", dan footer.
 * Ditulis langsung sebagai PDF 1.4 vektor (QR = kumpulan persegi; font standar Helvetica) tanpa dependensi PDF.
 * Tata letak memakai satuan px 96 dpi (794 x 1123) dengan titik nol di kiri atas, sama dengan file desain.
 *
 * Catatan: logo resmi QRIS adalah aset berlisensi dan tidak disertakan di repo; dipakai penanda teks "QRIS".
 */

const PAGE_W = 595.28; // A4 dalam point
const PAGE_H = 841.89;
const W = 794;
const H = 1123;
const MARGIN = 56;

const COLOR = {
  white: '#FFFFFF',
  ink: '#12302D',
  tealDeep: '#0F6E6A',
  tealShade: '#17766F',
  teal: '#3FD8D5',
  tealSoft: '#DCF8F7',
  dash: '#7FB5B1',
  border: '#E5E8E8',
  divider: '#CDD4D3',
  lime: '#E9F777',
};

const STEPS = [
  ['Buka aplikasi bank', 'atau e-wallet'],
  ['Scan kode QR', 'di atas'],
  ['Cek nama, isi', 'nominal, lalu bayar'],
];

// Lebar glyph (per 1000 em) untuk kode 32..126, dari metrik AFM Helvetica.
const digits = Array(10).fill(556);
const WIDTHS = {
  regular: [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, ...digits,
    278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778,
    667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556,
    278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334,
    260, 334, 584],
  bold: [278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278, ...digits,
    333, 333, 584, 584, 584, 611, 975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778,
    667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556, 333, 556, 611, 556, 611, 556,
    333, 611, 611, 278, 278, 556, 278, 889, 611, 611, 611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389,
    280, 389, 584],
};

// Helvetica (WinAnsi) — buang karakter di luar ASCII cetak (kecuali titik tengah).
const clean = (s) => String(s ?? '').replace(/[^\x20-\x7e\xb7]/g, '');
const pdfText = (s) => clean(s).replace(/[\\()]/g, (c) => `\\${c}`);

const textWidth = (s, size, bold) =>
  [...clean(s)].reduce((sum, c) => sum + (WIDTHS[bold ? 'bold' : 'regular'][c.charCodeAt(0) - 32] ?? 278), 0) * size / 1000;

const rgb = (hex) => [1, 3, 5].map((i) => +(parseInt(hex.slice(i, i + 2), 16) / 255).toFixed(3)).join(' ');

/** `x` adalah titik tengah, tepi kiri, atau tepi kanan sesuai `align`; `y` adalah baseline. */
const text = (value, x, y, { size, bold = false, color = COLOR.ink, align = 'center' }) => {
  const width = textWidth(value, size, bold);
  const left = x - (align === 'center' ? width / 2 : align === 'right' ? width : 0);
  // Matriks teks dibalik lagi supaya huruf tegak di sistem koordinat y-ke-bawah.
  return `BT ${rgb(color)} rg /${bold ? 'F2' : 'F1'} ${size} Tf 1 0 0 -1 ${left.toFixed(1)} ${y} Tm (${pdfText(value)}) Tj ET`;
};

const rect = (x, y, w, h, color) => `${rgb(color)} rg ${x} ${y} ${w} ${h} re f`;

const roundedPath = (x, y, w, h, r) => {
  const k = r * 0.4477; // jarak titik kontrol dari sudut
  return [
    `${x + r} ${y} m ${x + w - r} ${y} l`,
    `${x + w - k} ${y} ${x + w} ${y + k} ${x + w} ${y + r} c`,
    `${x + w} ${y + h - r} l`,
    `${x + w} ${y + h - k} ${x + w - k} ${y + h} ${x + w - r} ${y + h} c`,
    `${x + r} ${y + h} l`,
    `${x + k} ${y + h} ${x} ${y + h - k} ${x} ${y + h - r} c`,
    `${x} ${y + r} l`,
    `${x} ${y + k} ${x + k} ${y} ${x + r} ${y} c h`,
  ].join(' ');
};

const circlePath = (cx, cy, r) => roundedPath(cx - r, cy - r, r * 2, r * 2, r);

const line = (x1, y1, x2, y2, color, width, dash = '') =>
  `q ${rgb(color)} RG ${width} w [${dash}] 0 d ${x1} ${y1} m ${x2} ${y2} l S Q`;

const logo = (x, y, width) => {
  const scale = (width / LOGO_VIEWBOX_WIDTH).toFixed(5);
  return [
    `q ${scale} 0 0 ${scale} ${x} ${y} cm`,
    WORDMARK,
    `${rgb(COLOR.lime)} rg ${roundedPath(...PILL, 22)} f`,
    MERCHANT_TEXT,
    'Q',
  ].join('\n');
};

const qrPath = (qrString, x0, y0, size) => {
  const { modules } = QRCode.create(qrString, { errorCorrectionLevel: 'M' });
  const n = modules.size;
  const cell = size / n; // zona hening berasal dari bantalan putih kartu
  const rects = [];
  for (let r = 0; r < n; r += 1) {
    for (let c = 0; c < n; c += 1) {
      if (!modules.get(r, c)) continue;
      rects.push(`${(x0 + c * cell).toFixed(2)} ${(y0 + r * cell).toFixed(2)} ${cell.toFixed(2)} ${cell.toFixed(2)} re`);
    }
  }
  return `0 0 0 rg\n${rects.join('\n')}\nf`;
};

const header = ({ merchantName, nmid, city }) => {
  // Nama panjang dikecilkan supaya tetap satu baris di dalam margin.
  const nameSize = Math.min(64, Math.floor(64 * (W - MARGIN * 2) / textWidth(merchantName, 64, true)));
  return [
    rect(0, 0, W, 368, COLOR.tealDeep),
    `q 0 0 ${W} 368 re W n`, // dekorasi tidak boleh keluar dari header
    `${rgb(COLOR.tealShade)} rg ${circlePath(0, 300, 130)} f`,
    `${rgb(COLOR.tealShade)} RG 36 w ${circlePath(798, 256, 118)} S`,
    'Q',
    text('QRIS', MARGIN, 94, { size: 52, bold: true, color: COLOR.white, align: 'left' }),
    text('QR Code Standar Pembayaran Nasional', MARGIN, 122, { size: 16, color: COLOR.white, align: 'left' }),
    logo(W - MARGIN - 200, 55, 200),
    text(merchantName, W / 2, 206, { size: nameSize, bold: true, color: COLOR.white }),
    text(`${city ? `${city}  \xb7  ` : ''}NMID: ${nmid}`, W / 2, 245, { size: 16, color: COLOR.tealSoft }),
  ];
};

const qrCard = (qrString) => [
  `${rgb(COLOR.white)} rg ${rgb(COLOR.border)} RG 1 w ${roundedPath(144, 296, 506, 506, 40)} B`,
  qrPath(qrString, 177, 329, 440),
];

const howToPay = () => {
  const column = (W - MARGIN * 2 - 48) / 3;
  const centers = STEPS.map((_, i) => MARGIN + column / 2 + i * (column + 24));
  return [
    line(MARGIN, 834, W - MARGIN, 834, COLOR.divider, 1),
    text('Cara bayar', W / 2, 890, { size: 22, bold: true }),
    line(centers[0], 942, centers[2], 942, COLOR.dash, 2, '6 5'),
    ...STEPS.flatMap(([first, second], i) => [
      `${rgb(COLOR.white)} rg ${circlePath(centers[i], 942, 28)} f`,
      `${rgb(COLOR.tealDeep)} rg ${circlePath(centers[i], 942, 20)} f`,
      text(String(i + 1), centers[i], 948.5, { size: 18, bold: true, color: COLOR.white }),
      text(first, centers[i], 991, { size: 16, bold: true }),
      text(second, centers[i], 1015, { size: 16, bold: true }),
    ]),
  ];
};

const footer = () => [
  rect(0, 1057, W, H - 1057, COLOR.ink),
  text('SATU QRIS UNTUK SEMUA', MARGIN, 1096, { size: 16, bold: true, color: COLOR.teal, align: 'left' }),
  text('Cek penyelenggara: www.aspi-qris.id', W - MARGIN, 1096, { size: 16, color: COLOR.white, align: 'right' }),
];

/** @returns {Buffer} isi berkas PDF */
export const buildStaticQrisPdf = ({ qrString, merchantName, nmid, city }) => {
  const scale = (PAGE_W / W).toFixed(5);
  const content = [
    `${scale} 0 0 -${scale} 0 ${PAGE_H} cm`,
    ...header({ merchantName, nmid, city }),
    ...qrCard(qrString),
    ...howToPay(),
    ...footer(),
  ].join('\n');

  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>`,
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
