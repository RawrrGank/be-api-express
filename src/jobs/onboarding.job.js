import { expireOverdueRevisions, purgeExpiredDrafts } from '../modules/onboarding/onboarding.service.js';

/**
 * Job pemeliharaan onboarding:
 * - ONB-06: NEED_REVISION lewat 14 hari → REJECTED otomatis (juga diterapkan malas saat pengajuan dibaca).
 * - ONB-01: draft yang tidak dilanjutkan 30 hari dihapus beserta berkasnya.
 * Satu proses = satu timer; aman dijalankan di beberapa instance karena update/hapus bersifat kondisional.
 */
const INTERVAL_MS = 15 * 60 * 1000;

const runOnce = async () => {
  try {
    const rejected = await expireOverdueRevisions();
    const purged = await purgeExpiredDrafts();
    if (rejected || purged) console.info(`[job:onboarding] revisi kedaluwarsa=${rejected}, draft dihapus=${purged}`);
  } catch (err) {
    console.error('[job:onboarding] gagal:', err.message);
  }
};

export const startOnboardingJob = () => {
  setTimeout(runOnce, 10_000).unref();
  const timer = setInterval(runOnce, INTERVAL_MS);
  timer.unref();
  return () => clearInterval(timer);
};
