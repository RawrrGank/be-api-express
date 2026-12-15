// Kontrak memakai ISO 8601 dengan offset, mis. 2026-12-15T10:30:45+07:00.
// Asia/Jakarta tetap +07:00 sepanjang tahun (tanpa DST).
const JAKARTA_OFFSET_MS = 7 * 60 * 60 * 1000;

export const toJakartaIso = (date) =>
  new Date(new Date(date).getTime() + JAKARTA_OFFSET_MS).toISOString().replace(/\.\d{3}Z$/, '+07:00');

const DAY_MS = 24 * 60 * 60 * 1000;

/** Awal hari WIB (00:00:00 +07:00) untuk hari yang memuat `date`, sebagai Date (UTC). (BC-38) */
export const jakartaStartOfDay = (date) => {
  const shifted = new Date(new Date(date).getTime() + JAKARTA_OFFSET_MS);
  shifted.setUTCHours(0, 0, 0, 0);
  return new Date(shifted.getTime() - JAKARTA_OFFSET_MS);
};

/** Akhir hari WIB (eksklusif = awal hari berikutnya). */
export const jakartaEndOfDay = (date) => new Date(jakartaStartOfDay(date).getTime() + DAY_MS);

/** Batas paling awal yang boleh difilter: `months` bulan ke belakang dari `now` (BC-39, default 6). */
export const earliestFilterDate = (now, months = 6) => {
  const d = new Date(now);
  d.setUTCMonth(d.getUTCMonth() - months);
  return d;
};

/** Tambah `days` hari kalender. */
export const addDays = (date, days) => new Date(new Date(date).getTime() + days * DAY_MS);

/**
 * Apakah `at` masih dalam batas `days` hari kalender WIB sejak hari `from`
 * (mis. refund paling lambat 7 hari, POS-10). ASUMSI: boleh hingga akhir hari (from + days) WIB.
 */
export const withinDaysWib = (from, at, days) => {
  const cutoff = new Date(jakartaStartOfDay(from).getTime() + (days + 1) * DAY_MS);
  return new Date(at).getTime() < cutoff.getTime();
};

/**
 * Filter tanggal kontrak (`dateFrom`/`dateTo` YYYY-MM-DD, batas hari WIB — BC-38) → rentang ISO UTC
 * [fromIso, toIso) untuk SQL. Bagian yang kosong bernilai null.
 */
export const wibDateRange = ({ dateFrom, dateTo } = {}) => ({
  fromIso: dateFrom ? new Date(`${dateFrom}T00:00:00+07:00`).toISOString() : null,
  toIso: dateTo ? new Date(new Date(`${dateTo}T00:00:00+07:00`).getTime() + DAY_MS).toISOString() : null,
});
