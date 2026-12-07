// Kontrak memakai ISO 8601 dengan offset, mis. 2026-12-15T10:30:45+07:00.
// Asia/Jakarta tetap +07:00 sepanjang tahun (tanpa DST).
const JAKARTA_OFFSET_MS = 7 * 60 * 60 * 1000;

export const toJakartaIso = (date) =>
  new Date(new Date(date).getTime() + JAKARTA_OFFSET_MS).toISOString().replace(/\.\d{3}Z$/, '+07:00');
