import { env } from '../config/env.js';

/**
 * Pengirim email transaksional (OTP AUTH-02/04, laporan settlement NOTIF-06) lewat API Brevo
 * (POST /v3/smtp/email, header `api-key`).
 *
 * - test        : selalu disimpan di outbox memori (dibaca uji lewat takeMails); tidak pernah memanggil Brevo.
 * - BREVO_API_KEY + MAIL_FROM_EMAIL terisi : dikirim lewat Brevo (development juga, agar bisa dicoba).
 * - development tanpa kunci : dicetak ke console agar OTP bisa dipakai saat dev.
 * - lainnya tanpa kunci     : TIDAK dicetak (isi email rahasia); hanya peringatan.
 * Galat Brevo dilempar ke pemanggil; pemanggil memutuskan apakah ditelan (fire-and-forget).
 */

const outbox = [];

export const isMailConfigured = () => Boolean(env.mail.brevoApiKey && env.mail.fromEmail);

/** Payload API Brevo (diekspor untuk uji unit). */
export const buildBrevoPayload = ({ to, toName, subject, text, html }) => ({
  sender: { name: env.mail.fromName, email: env.mail.fromEmail },
  to: [toName ? { email: to, name: toName } : { email: to }],
  subject,
  ...(text && { textContent: text }),
  ...(html && { htmlContent: html }),
});

const sendViaBrevo = async (mail) => {
  const res = await fetch(env.mail.brevoApiUrl, {
    method: 'POST',
    headers: {
      'api-key': env.mail.brevoApiKey,
      'content-type': 'application/json',
      accept: 'application/json',
    },
    body: JSON.stringify(buildBrevoPayload(mail)),
    signal: AbortSignal.timeout(env.mail.timeoutMs),
  });
  if (!res.ok) {
    // Isi respons Brevo hanya berisi kode/pesan galat (bukan isi email) → aman dicatat.
    const detail = await res.text().catch(() => '');
    throw new Error(`Brevo membalas HTTP ${res.status}: ${detail.slice(0, 300)}`);
  }
};

/** @param {{ to: string, toName?: string, subject: string, text?: string, html?: string }} mail */
export const sendMail = async (mail) => {
  const { to, subject, text } = mail;
  if (env.nodeEnv === 'test') {
    outbox.push({ ...mail, sentAt: new Date() });
    return;
  }
  if (isMailConfigured()) {
    await sendViaBrevo(mail);
    return;
  }
  if (env.nodeEnv === 'development') {
    console.info(`[mailer:dev] to=${to} | ${subject}\n${text ?? '(HTML saja)'}`);
    return;
  }
  console.warn(`[mailer] BREVO_API_KEY/MAIL_FROM_EMAIL belum di-set; email "${subject}" tidak terkirim`);
};

/** Khusus uji: ambil (dan hapus) email yang terkirim ke `to`. */
export const takeMails = (to) => {
  const taken = [];
  for (let i = outbox.length - 1; i >= 0; i -= 1) {
    if (outbox[i].to === to) taken.unshift(...outbox.splice(i, 1));
  }
  return taken;
};
