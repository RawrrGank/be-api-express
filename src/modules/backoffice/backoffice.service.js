import { randomInt, randomUUID } from 'node:crypto';
import { ApplicationStatus as S, DocumentReviewStatus, MerchantStatus } from '../../constants/enums.js';
import { ErrorCode } from '../../constants/error-codes.js';
import { withTransaction } from '../../lib/oracle.js';
import { RevokeReason } from '../../lib/session-revocation.js';
import { AppError } from '../../utils/app-error.js';
import { toOffset } from '../../utils/pagination.js';
import { buildStaticEmv } from '../../utils/qris.js';
import { isUniqueViolation } from '../../utils/sql.js';
import * as authService from '../auth/auth.service.js';
import { toMerchant, toMerchantListItem } from '../merchant/merchant.mapper.js';
import * as merchantRepo from '../merchant/merchant.repository.js';
import * as outletRepo from '../outlets/outlets.repository.js';
import { NotificationType } from '../../constants/enums.js';
import { sendNotification } from '../notifications/notifications.service.js';
import { canTransition, TURNOVER_BRACKETS } from '../onboarding/onboarding.constants.js';
import { toApplicationListItem, toDocument } from '../onboarding/onboarding.mapper.js';
import * as appRepo from '../onboarding/onboarding.repository.js';
import * as onboardingService from '../onboarding/onboarding.service.js';

/**
 * Backoffice verifikator & super admin (BC-09): antrean pengajuan, klaim, review berkas, keputusan
 * (APPROVE menjalankan QR-01 secara atomik), dan suspend/aktifkan merchant (BC-04).
 */

// ---------------- Galat & guard ----------------

const notFound = () => AppError.notFound('Pengajuan tidak ditemukan', ErrorCode.APPLICATION_NOT_FOUND);
const invalidTransition = (message) => AppError.conflict(ErrorCode.INVALID_STATUS_TRANSITION, message);
const lockedByOther = () =>
  AppError.forbidden('Pengajuan sedang ditinjau verifikator lain', ErrorCode.APPLICATION_LOCKED_BY_OTHER);

/** Pengajuan yang terlihat oleh verifikator (DRAFT tidak pernah terlihat). */
const getReviewable = async (applicationId) => {
  const app = await onboardingService.getApplicationFresh(applicationId);
  if (!app || app.status === S.DRAFT) throw notFound();
  return app;
};

/** Tindakan review/keputusan hanya oleh verifikator yang mengklaim (IN_REVIEW). */
const assertReviewer = (app, verifierId) => {
  if (app.status !== S.IN_REVIEW) {
    throw invalidTransition(`Pengajuan berstatus ${app.status}; klaim pengajuan SUBMITTED terlebih dahulu`);
  }
  if (app.lockedBy !== verifierId) throw lockedByOther();
};

const history = (applicationId, status, actor, note = null) => ({
  id: randomUUID(),
  applicationId,
  status,
  actor,
  note,
});

// ---------------- Antrean & detail ----------------

const wibDayStartIso = (date, addDays = 0) => {
  const start = new Date(`${date}T00:00:00+07:00`);
  return new Date(start.getTime() + addDays * 86_400_000).toISOString();
};

/** GET /backoffice/applications — filter status & tanggal submit (batas hari WIB, BC-38). */
export const listApplications = async ({ status, dateFrom, dateTo, page, size }) => {
  const { items, total } = await appRepo.listApplications({
    status,
    fromIso: dateFrom ? wibDayStartIso(dateFrom) : null,
    toIso: dateTo ? wibDayStartIso(dateTo, 1) : null,
    ...toOffset({ page, size }),
  });
  return { items: items.map(toApplicationListItem), pageInfo: { page, size, total } };
};

export const getApplication = async (applicationId) =>
  onboardingService.loadApplicationView(await getReviewable(applicationId));

/** POST /claim — SUBMITTED → IN_REVIEW dikunci verifikator ini (idempoten untuk pengklaim yang sama). */
export const claimApplication = async (verifierId, applicationId) => {
  const app = await getReviewable(applicationId);
  if (app.status === S.IN_REVIEW) {
    if (app.lockedBy !== verifierId) throw lockedByOther();
    return onboardingService.loadApplicationView(app);
  }
  if (!canTransition(app.status, S.IN_REVIEW)) {
    throw invalidTransition(`Pengajuan berstatus ${app.status} tidak dapat diklaim`);
  }

  const claimed = await withTransaction(async (conn) => {
    const ok = await appRepo.claimApplication(applicationId, verifierId, conn);
    if (ok) await appRepo.insertStatusHistory(history(applicationId, S.IN_REVIEW, verifierId), conn);
    return ok;
  });
  const fresh = await appRepo.findApplicationById(applicationId);
  if (!claimed) {
    // Balapan: verifikator lain lebih dulu.
    if (fresh.status === S.IN_REVIEW && fresh.lockedBy !== verifierId) throw lockedByOther();
    throw invalidTransition(`Pengajuan berstatus ${fresh.status} tidak dapat diklaim`);
  }

  // Fire-and-forget: beri tahu pemilik pengajuannya mulai ditinjau (NOTIF-01).
  sendNotification(
    fresh.ownerUserId,
    NotificationType.APPLICATION_IN_REVIEW,
    'Pengajuan Sedang Ditinjau',
    'Pengajuan merchant Anda sedang ditinjau oleh tim verifikasi.',
  ).catch(() => {});

  return onboardingService.loadApplicationView(fresh);
};

// ---------------- Berkas ----------------

const findApplicationDocument = async (applicationId, documentId) => {
  const app = await getReviewable(applicationId);
  const doc = await appRepo.findDocument(applicationId, documentId);
  if (!doc) throw AppError.notFound('Berkas tidak ditemukan');
  return { app, doc };
};

/** GET signed URL berkas pemohon (BC-32). */
export const getDocumentUrl = async (applicationId, documentId) => {
  const { doc } = await findApplicationDocument(applicationId, documentId);
  return onboardingService.signedUrlForDocument(doc);
};

/** PATCH review berkas VALID/INVALID (+ catatan). */
export const reviewDocument = async (verifierId, applicationId, documentId, { reviewStatus, note }) => {
  const { app, doc } = await findApplicationDocument(applicationId, documentId);
  assertReviewer(app, verifierId);
  await appRepo.updateDocumentReview(doc.id, { reviewStatus, reviewNote: note ?? null });
  return toDocument(await appRepo.findDocument(applicationId, documentId));
};

// ---------------- Keputusan ----------------

/** Kunci baris + cek ulang di dalam transaksi (cegah keputusan ganda / balapan). */
const lockForDecision = async (applicationId, verifierId, conn) => {
  const app = await appRepo.findApplicationById(applicationId, conn, { forUpdate: true });
  if (!app) throw notFound();
  assertReviewer(app, verifierId);
  return app;
};

const CODE_ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';
const randomDigits = (n) => Array.from({ length: n }, () => randomInt(10)).join('');

/** BC-10: kode merchant 4 karakter huruf kecil+angka, MID & NMID simulasi. */
export const generateMerchantIdentifiers = () => ({
  merchantCode: Array.from({ length: 4 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join(''),
  mid: `1${randomDigits(14)}`,
  nmid: `ID10${randomDigits(11)}`,
});

const MAX_APPROVE_ATTEMPTS = 5;

/**
 * APPROVE → QR-01 dalam SATU transaksi: merchant ACTIVE + kode/MID/NMID + riwayat status merchant +
 * tautan owner + QRIS statis + status APPROVED. Gagal di langkah mana pun → rollback penuh.
 */
const approve = async (app, verifierId, note) => {
  const docs = await appRepo.listDocuments(app.id);
  if (docs.some((d) => d.reviewStatus === DocumentReviewStatus.PENDING)) {
    throw AppError.conflict(ErrorCode.DOCUMENTS_NOT_REVIEWED, 'Semua berkas harus ditinjau sebelum disetujui');
  }
  if (docs.some((d) => d.reviewStatus === DocumentReviewStatus.INVALID)) {
    throw AppError.conflict(
      ErrorCode.DOCUMENTS_NOT_REVIEWED,
      'Ada berkas berstatus INVALID; minta revisi atau tolak pengajuan',
    );
  }
  if (!onboardingService.computeSummary(app, docs).complete) {
    throw AppError.conflict(ErrorCode.APPLICATION_INCOMPLETE, 'Data atau berkas wajib pengajuan belum lengkap');
  }

  for (let attempt = 1; ; attempt += 1) {
    try {
      await withTransaction(async (conn) => {
        const locked = await lockForDecision(app.id, verifierId, conn);
        if (await merchantRepo.findMerchantByOwner(locked.ownerUserId, conn)) {
          throw AppError.conflict(ErrorCode.CONFLICT, 'Pemilik sudah memiliki merchant (BC-01)');
        }
        const [businessType, city] = await Promise.all([
          appRepo.findBusinessType(locked.businessTypeCode, conn),
          appRepo.findCity(locked.cityCode, conn),
        ]);
        if (!businessType || !city) {
          throw AppError.conflict(ErrorCode.CONFLICT, 'Master data jenis usaha atau kota tidak ditemukan');
        }
        // ONB-12: rekening pencairan dikunci & dicek ulang (bisa dinonaktifkan/dipakai merchant lain sejak submit).
        const settlementAccount = await onboardingService.assertSettlementAccount(locked, conn, { forUpdate: true });

        let ids = generateMerchantIdentifiers();
        for (let i = 0; i < 5 && (await merchantRepo.identifierTaken(ids, conn)); i += 1) {
          ids = generateMerchantIdentifiers();
        }

        const merchantId = randomUUID();
        await merchantRepo.insertMerchant(
          {
            id: merchantId,
            ownerUserId: locked.ownerUserId,
            businessName: locked.businessName,
            displayNameQris: locked.displayNameQris,
            ...ids,
            mcc: businessType.mcc,
            businessTypeCode: locked.businessTypeCode,
            cityCode: locked.cityCode,
            bankAccountEnc: locked.bankAccountEnc,
            accountHolderName: locked.accountHolderName,
            settlementAccountId: settlementAccount.id,
            scale: TURNOVER_BRACKETS[locked.monthlyTurnover] ?? 'MIKRO',
          },
          conn,
        );
        await merchantRepo.insertMerchantStatusHistory(
          { id: randomUUID(), merchantId, status: MerchantStatus.ACTIVE, reason: 'Pengajuan disetujui', actor: verifierId },
          conn,
        );
        await merchantRepo.linkUserToMerchant(locked.ownerUserId, merchantId, conn);
        // M9: outlet utama (-01) membawa NMID/QRIS/rekening merchant (OUT-01). outlet_id lama diisi backfill.
        const outletId = randomUUID();
        await outletRepo.insertOutlet(
          {
            id: outletId,
            merchantId,
            code: `${ids.merchantCode}-01`,
            name: locked.displayNameQris,
            displayNameQris: locked.displayNameQris,
            cityCode: locked.cityCode,
            nmid: ids.nmid,
            settlementAccountId: settlementAccount.id,
            status: 'ACTIVE',
            isPrimary: 1,
          },
          conn,
        );
        await merchantRepo.insertStaticQris(
          {
            id: randomUUID(),
            merchantId,
            qrString: buildStaticEmv({
              nmid: ids.nmid,
              merchantName: locked.displayNameQris,
              city: city.qrisLabel,
              mcc: businessType.mcc,
            }),
            nmid: ids.nmid,
            mid: ids.mid,
            mcc: businessType.mcc,
            city: city.qrisLabel,
            outletId,
          },
          conn,
        );
        await appRepo.markDecided(app.id, S.APPROVED, conn);
        await appRepo.insertStatusHistory(
          history(app.id, S.APPROVED, verifierId, note ?? 'Pengajuan disetujui; merchant aktif'),
          conn,
        );
      });
      return;
    } catch (err) {
      if (isUniqueViolation(err, 'UX_MERCHANTS_OWNER')) {
        throw AppError.conflict(ErrorCode.CONFLICT, 'Pemilik sudah memiliki merchant (BC-01)');
      }
      // Balapan: rekening yang sama ditautkan merchant lain di transaksi paralel (BC-45) — jangan diulang.
      if (isUniqueViolation(err, 'UX_MERCHANTS_SETTLEMENT_ACCT')) {
        throw AppError.conflict(
          ErrorCode.BANK_ACCOUNT_ALREADY_LINKED,
          'Nomor rekening sudah dipakai merchant lain sebagai rekening pencairan (BC-45)',
        );
      }
      // Tabrakan kode/MID/NMID acak → ulangi dengan identitas baru.
      if (isUniqueViolation(err) && attempt < MAX_APPROVE_ATTEMPTS) continue;
      throw err;
    }
  }
};

const reject = (app, verifierId, { rejectionReason, note }) =>
  withTransaction(async (conn) => {
    await lockForDecision(app.id, verifierId, conn);
    await appRepo.markDecided(app.id, S.REJECTED, conn);
    await appRepo.insertStatusHistory(
      history(app.id, S.REJECTED, verifierId, note ? `${rejectionReason} — ${note}` : rejectionReason),
      conn,
    );
  });

const requestRevision = (app, verifierId, { revisionFields, revisionDeadlineDays, note }) =>
  withTransaction(async (conn) => {
    await lockForDecision(app.id, verifierId, conn);
    const fields = [...new Set(revisionFields)];
    await appRepo.markNeedRevision(app.id, { revisionFieldsJson: JSON.stringify(fields), days: revisionDeadlineDays }, conn);
    await appRepo.insertStatusHistory(
      history(app.id, S.NEED_REVISION, verifierId, note ?? `Perbaiki: ${fields.join(', ')}`),
      conn,
    );
  });

/** POST /decision — APPROVE / REJECT / REQUEST_REVISION (BC-06/09). */
export const decide = async (verifierId, applicationId, body) => {
  const app = await getReviewable(applicationId);
  assertReviewer(app, verifierId);

  if (body.decision === 'APPROVE') await approve(app, verifierId, body.note);
  else if (body.decision === 'REJECT') await reject(app, verifierId, body);
  else await requestRevision(app, verifierId, body);

  // Fire-and-forget: notifikasi ke pemilik aplikasi (NOTIF-03)
  const notifConfig = {
    APPROVE: [NotificationType.APPLICATION_APPROVED, 'Pengajuan Disetujui', 'Selamat! Pengajuan merchant Anda telah disetujui dan akun siap digunakan.'],
    REJECT: [NotificationType.APPLICATION_REJECTED, 'Pengajuan Ditolak', `Pengajuan Anda ditolak: ${body.rejectionReason ?? ''}`],
    REQUEST_REVISION: [NotificationType.APPLICATION_NEED_REVISION, 'Pengajuan Perlu Revisi', `Perbaiki: ${(body.revisionFields ?? []).join(', ')}`],
  };
  const [nType, nTitle, nBody] = notifConfig[body.decision];
  sendNotification(app.ownerUserId, nType, nTitle, nBody).catch(() => {});

  return onboardingService.loadApplicationView(await appRepo.findApplicationById(applicationId));
};

// ---------------- Merchant ----------------

/** GET /backoffice/merchants */
export const listMerchants = async ({ status, page, size }) => {
  const { items, total } = await merchantRepo.listMerchants({ status, ...toOffset({ page, size }) });
  return { items: items.map(toMerchantListItem), pageInfo: { page, size, total } };
};

/**
 * PATCH /backoffice/merchants/{id}/status (BC-04, BC-33). SUSPENDED → sesi kasir dicabut (kasir tak bisa login);
 * OWNER tetap bisa masuk untuk melihat data.
 */
/** GET /backoffice/merchants/{merchantId} — profil merchant (header halaman outlet backoffice). */
export const getMerchant = async (merchantId) => {
  const merchant = await merchantRepo.findMerchantById(merchantId);
  if (!merchant) throw AppError.notFound('Merchant tidak ditemukan');
  return toMerchant(merchant, await outletRepo.listByMerchant(merchantId));
};

export const setMerchantStatus = async (actorId, merchantId, { status, reason }) => {
  await withTransaction(async (conn) => {
    const merchant = await merchantRepo.findMerchantById(merchantId, conn, { forUpdate: true });
    if (!merchant) throw AppError.notFound('Merchant tidak ditemukan');
    if (merchant.status === status) throw invalidTransition(`Merchant sudah berstatus ${status}`);
    await merchantRepo.updateMerchantStatus(merchantId, status, conn);
    await merchantRepo.insertMerchantStatusHistory(
      { id: randomUUID(), merchantId, status, reason: reason ?? null, actor: actorId },
      conn,
    );
  });

  if (status === MerchantStatus.SUSPENDED) {
    for (const cashierId of await merchantRepo.listCashierUserIds(merchantId)) {
      await authService.revokeAllSessions(cashierId, RevokeReason.ACCOUNT_DISABLED);
    }
  }
  return toMerchant(await merchantRepo.findMerchantById(merchantId), await outletRepo.listByMerchant(merchantId));
};
