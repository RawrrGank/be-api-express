// Aturan murni settlement simulasi (PRD 3.14) — tanpa I/O agar mudah diuji unit.
import { jakartaStartOfDay } from '../../utils/datetime.js';

export const SYSTEM_ACTOR = 'SYSTEM';

const DAY_MS = 86_400_000;
const MIN_MS = 60_000;

/**
 * STL-02: bruto = Σ nominal; MDR = Σ MDR per pembayaran (QR-08; tanpa tarif → 0); bersih = bruto − MDR.
 * @param {{ amount: number, mdrAmount?: number|null }[]} payments
 */
export const summarizePayments = (payments) => {
  const gross = payments.reduce((sum, p) => sum + Number(p.amount), 0);
  const mdr = payments.reduce((sum, p) => sum + Number(p.mdrAmount ?? 0), 0);
  return { count: payments.length, gross, mdr, net: gross - mdr };
};

/** "08:00,11:00" → [480, 660] (menit sejak 00:00 WIB, urut naik, unik). Melempar bila format salah. */
export const parseWindows = (spec) => {
  const minutes = String(spec)
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => {
      const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(s);
      if (!m) throw new Error(`Jadwal settlement tidak valid: "${s}" (format HH:MM WIB)`);
      return Number(m[1]) * 60 + Number(m[2]);
    });
  if (!minutes.length) throw new Error('Jadwal settlement kosong');
  return [...new Set(minutes)].sort((a, b) => a - b);
};

/** [480, 660] → ["08:00", "11:00"] */
export const formatWindows = (windows) =>
  windows.map((m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`);

/** STL-01: jadwal settlement terakhir yang sudah lewat (≤ now), bisa jatuh di hari WIB sebelumnya. */
export const latestWindowAt = (now, windows) => {
  const t = new Date(now).getTime();
  const dayStart = jakartaStartOfDay(now).getTime();
  for (let i = windows.length - 1; i >= 0; i -= 1) {
    const at = dayStart + windows[i] * MIN_MS;
    if (at <= t) return new Date(at);
  }
  return new Date(dayStart - DAY_MS + windows[windows.length - 1] * MIN_MS);
};

/** STL-01: jadwal settlement berikutnya (> now), bisa jatuh di hari WIB berikutnya. */
export const nextWindowAt = (now, windows) => {
  const t = new Date(now).getTime();
  const dayStart = jakartaStartOfDay(now).getTime();
  for (const w of windows) {
    const at = dayStart + w * MIN_MS;
    if (at > t) return new Date(at);
  }
  return new Date(dayStart + DAY_MS + windows[0] * MIN_MS);
};

/**
 * STL-01: jatuh tempo bila jangkar siklus (run terakhir, atau waktu merchant aktif) lebih awal dari jadwal
 * terakhir yang sudah lewat. Tanpa jangkar sama sekali → jatuh tempo.
 */
export const isSettlementDue = ({ lastRunAt, activatedAt, now = new Date(), windows }) => {
  const anchor = lastRunAt ?? activatedAt;
  if (!anchor) return true;
  return new Date(anchor).getTime() < latestWindowAt(now, windows).getTime();
};
