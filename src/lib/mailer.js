import { env } from '../config/env.js';

/**
 * Pengirim email (OTP registrasi & reset password, AUTH-02/04).
 *
 * SEMENTARA: belum ada transport SMTP/penyedia email.
 * - test        : disimpan di outbox memori (dibaca uji integrasi lewat takeMails).
 * - development : dicetak ke console agar OTP bisa dipakai saat dev.
 * - lainnya     : TIDAK dicetak (isi email rahasia); hanya peringatan. Pasang transport sebelum rilis.
 * Ganti isi sendMail tanpa mengubah signature-nya.
 */

const outbox = [];

/** @param {{ to: string, subject: string, text: string }} mail */
export const sendMail = async ({ to, subject, text }) => {
  if (env.nodeEnv === 'test') {
    outbox.push({ to, subject, text, sentAt: new Date() });
    return;
  }
  if (env.nodeEnv === 'development') {
    console.info(`[mailer:dev] to=${to} | ${subject}\n${text}`);
    return;
  }
  console.warn(`[mailer] transport email belum dikonfigurasi; email "${subject}" tidak terkirim`);
};

/** Khusus uji: ambil (dan hapus) email yang terkirim ke `to`. */
export const takeMails = (to) => {
  const taken = [];
  for (let i = outbox.length - 1; i >= 0; i -= 1) {
    if (outbox[i].to === to) taken.unshift(...outbox.splice(i, 1));
  }
  return taken;
};
