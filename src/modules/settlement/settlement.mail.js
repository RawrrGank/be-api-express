import { maskDigits } from '../../utils/sensitive.js';

// Template email laporan settlement berhasil (NOTIF-06). Teks + HTML sederhana (inline style untuk klien email).

const rupiah = (n) => `Rp${Number(n).toLocaleString('id-ID')}`;

const wib = (iso) =>
  `${new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta',
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(iso))} WIB`;

const escapeHtml = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);

/**
 * @param {{ ownerName: string, businessName: string, accountNumber: string, accountHolderName: string,
 *   periodStart: string, periodEnd: string, settledAt: string, count: number, gross: number, mdr: number, net: number }} d
 * @returns {{ subject: string, text: string, html: string }}
 */
export const buildSettlementEmail = (d) => {
  const account = maskDigits(d.accountNumber);
  const rows = [
    ['Merchant', d.businessName],
    ['Periode', `${wib(d.periodStart)} – ${wib(d.periodEnd)}`],
    ['Jumlah transaksi', `${d.count} transaksi QRIS`],
    ['Total bruto', rupiah(d.gross)],
    ['Total MDR', `−${rupiah(d.mdr)}`],
    ['Dana bersih dicairkan', rupiah(d.net)],
    ['Waktu pencairan', wib(d.settledAt)],
  ];
  if (d.outlets?.length) {
    for (const item of d.outlets) {
      rows.splice(6, 0, [
        `Outlet ${item.outlet.code}`,
        `${rupiah(item.net)} (${item.count} trx) · ${maskDigits(item.accountNumber)} a.n. ${item.accountHolderName}`,
      ]);
    }
  } else {
    rows.splice(6, 0, ['Rekening tujuan', `${account} a.n. ${d.accountHolderName} (wondr simulasi)`]);
  }

  const subject = `Dana ${rupiah(d.net)} berhasil dicairkan — ${d.businessName}`;
  const text = [
    `Halo ${d.ownerName},`,
    '',
    'Settlement dana penjualan QRIS Anda berhasil diproses. Rinciannya:',
    '',
    ...rows.map(([k, v]) => `${k}: ${v}`),
    '',
    'Rincian per transaksi tersedia di menu Pencairan Dana pada aplikasi wondr Merchant.',
    'Ini adalah simulasi; tidak ada uang sungguhan yang berpindah.',
  ].join('\n');

  const tableRows = rows
    .map(
      ([k, v], i) =>
        `<tr><td style="padding:8px 12px;color:#555;border-bottom:1px solid #eee">${escapeHtml(k)}</td>` +
        `<td style="padding:8px 12px;text-align:right;border-bottom:1px solid #eee;${i === 5 ? 'font-weight:700;color:#0a7a5a' : ''}">${escapeHtml(v)}</td></tr>`,
    )
    .join('');
  const html = `<!doctype html><html><body style="margin:0;background:#f5f6f8;font-family:Arial,Helvetica,sans-serif;color:#222">
<div style="max-width:560px;margin:24px auto;background:#fff;border-radius:8px;overflow:hidden">
<div style="background:#f36f21;color:#fff;padding:16px 24px;font-size:18px;font-weight:700">wondr Merchant</div>
<div style="padding:24px">
<p>Halo ${escapeHtml(d.ownerName)},</p>
<p>Settlement dana penjualan QRIS Anda <strong>berhasil</strong> diproses.</p>
<table style="width:100%;border-collapse:collapse;font-size:14px">${tableRows}</table>
<p style="font-size:13px;color:#555">Rincian per transaksi tersedia di menu <strong>Pencairan Dana</strong> pada aplikasi wondr Merchant.</p>
<p style="font-size:12px;color:#888">Ini adalah simulasi; tidak ada uang sungguhan yang berpindah.</p>
</div></div></body></html>`;

  return { subject, text, html };
};
