import { randomUUID } from 'node:crypto';
import { env } from '../../config/env.js';
import {
  MerchantStatus,
  NotificationType,
  SettlementStatus,
  SimAccountStatus,
  SimMutationType,
} from '../../constants/enums.js';
import { ErrorCode, FieldErrorCode } from '../../constants/error-codes.js';
import { sendMail } from '../../lib/mailer.js';
import { withTransaction } from '../../lib/oracle.js';
import { AppError } from '../../utils/app-error.js';
import { earliestFilterDate, toJakartaIso, wibDateRange } from '../../utils/datetime.js';
import { toOffset } from '../../utils/pagination.js';
import { decryptField, maskEncrypted } from '../../utils/sensitive.js';
import * as merchantRepo from '../merchant/merchant.repository.js';
import { sendNotification } from '../notifications/notifications.service.js';
import * as wondrRepo from '../wondr/wondr.repository.js';
import {
  formatWindows,
  isSettlementDue,
  latestWindowAt,
  nextWindowAt,
  summarizePayments,
  SYSTEM_ACTOR,
} from './settlement.constants.js';
import { buildSettlementEmail } from './settlement.mail.js';
import { toSettlement, toSettlementListItem } from './settlement.mapper.js';
import * as repo from './settlement.repository.js';

/**
 * Settlement simulasi (PRD 3.14): 5x sehari (jadwal WIB, STL-01) per merchant, dana bersih pembayaran QRIS SUCCESS dikreditkan ke
 * rekening simulasi wondr merchant. Satu transaksi DB per merchant: catatan settlement + tandai pembayaran +
 * kredit saldo + mutasi + jejak siklus. Kunci baris merchant (SKIP LOCKED) + `payments.settlement_id IS NULL`
 * + unique mutasi per settlement menjamin tidak ada kredit ganda (BC-42). Email & notifikasi setelah commit.
 */

export const Outcome = Object.freeze({ SUCCESS: 'SUCCESS', FAILED: 'FAILED', SKIPPED: 'SKIPPED' });

const failureReasonFor = (account) =>
  !account
    ? 'Merchant belum memiliki rekening pencairan simulasi wondr'
    : 'Rekening pencairan simulasi wondr tidak aktif';

/**
 * Proses settlement satu merchant (STL-02/03).
 * @param {{ actor: string, force: boolean, now?: Date }} opts force = manual (STL-05), abaikan jadwal.
 * Batas pembayaran (`cutoff`): otomatis = jam jadwal terakhir yang sudah lewat (mis. 11:00 WIB), sehingga tiap
 * settlement berisi transaksi sejak jadwal sebelumnya; manual = waktu tombol ditekan.
 * @returns {Promise<{ outcome: string, settlementId?: string, report?: object }>}
 */
export const settleMerchant = async (merchantId, { actor, force, now = new Date() }) => {
  const windows = env.settlement.windows;
  const cutoff = (force ? now : latestWindowAt(now, windows)).toISOString();
  const result = await withTransaction(async (conn) => {
    const merchant = await repo.lockMerchant(merchantId, conn);
    if (!merchant) return { outcome: Outcome.SKIPPED }; // sedang diproses instance/tombol lain
    if (merchant.status !== MerchantStatus.ACTIVE) return { outcome: Outcome.SKIPPED }; // BC-44
    if (
      !force &&
      !isSettlementDue({
        lastRunAt: merchant.lastRunAt,
        activatedAt: merchant.activatedAt,
        now,
        windows,
      })
    ) {
      return { outcome: Outcome.SKIPPED };
    }

    const periodStart = merchant.lastRunAt ?? merchant.activatedAt ?? cutoff;
    const payments = await repo.listUnsettledPayments(merchantId, cutoff, conn);
    if (!payments.length) {
      // STL-03: siklus tanpa pembayaran tidak membuat catatan, tapi siklus tetap bergeser.
      await repo.updateMerchantLastRun(merchantId, cutoff, conn);
      return { outcome: Outcome.SKIPPED };
    }

    const totals = summarizePayments(payments);
    const account = merchant.settlementAccountId
      ? await wondrRepo.findAccountById(merchant.settlementAccountId, conn, { forUpdate: true })
      : null;
    const settlementId = randomUUID();
    const base = {
      id: settlementId,
      merchantId,
      accountId: account?.id ?? null,
      periodStart,
      periodEnd: cutoff,
      ...totals,
      accountNoEnc: account?.accountNoEnc ?? null,
      accountHolderName: account?.holderName ?? null,
      actor,
    };

    if (!account || account.status !== SimAccountStatus.ACTIVE) {
      // STL-03: dicatat FAILED; pembayaran tetap belum disettle → ikut siklus berikutnya.
      await repo.insertSettlement({ ...base, status: SettlementStatus.FAILED, failureReason: failureReasonFor(account) }, conn);
      await repo.updateMerchantLastRun(merchantId, cutoff, conn);
      return { outcome: Outcome.FAILED, settlementId };
    }

    await repo.insertSettlement({ ...base, status: SettlementStatus.SUCCESS }, conn);
    const marked = await repo.markPaymentsSettled(
      payments.map((p) => p.id),
      settlementId,
      conn,
    );
    if (marked !== payments.length) {
      // Tidak boleh terjadi (baris sudah dikunci); batalkan seluruh transaksi daripada mengkredit salah.
      throw new Error(`Settlement ${merchantId}: ${marked}/${payments.length} pembayaran tertandai`);
    }
    if (totals.net > 0) {
      const balanceAfter = await wondrRepo.creditBalance(account.id, totals.net, conn);
      await wondrRepo.insertMutation(
        {
          id: randomUUID(),
          accountId: account.id,
          type: SimMutationType.SETTLEMENT,
          amount: totals.net,
          balanceAfter,
          description: `Settlement ${merchant.businessName} (${totals.count} transaksi QRIS)`,
          settlementId,
        },
        conn,
      );
    }
    await repo.updateMerchantLastRun(merchantId, cutoff, conn);

    return {
      outcome: Outcome.SUCCESS,
      settlementId,
      report: {
        ownerUserId: merchant.ownerUserId,
        businessName: merchant.businessName,
        accountNumber: decryptField(account.accountNoEnc),
        accountHolderName: account.holderName,
        periodStart,
        periodEnd: cutoff,
        settledAt: cutoff,
        ...totals,
      },
    };
  });

  if (result.outcome === Outcome.SUCCESS) {
    // Fire-and-forget: kegagalan email/notifikasi tidak membatalkan settlement (NOTIF-06).
    notifySettlement(result.settlementId, result.report).catch((err) =>
      console.error('[settlement] gagal mengirim laporan:', err.message),
    );
  }
  return result;
};

/** NOTIF-06: notifikasi in-app + email laporan ke OWNER. */
export const notifySettlement = async (settlementId, report) => {
  const rupiah = `Rp${report.net.toLocaleString('id-ID')}`;
  sendNotification(
    report.ownerUserId,
    NotificationType.SETTLEMENT_SUCCESS,
    'Dana Berhasil Dicairkan',
    `Dana bersih ${rupiah} dari ${report.count} transaksi QRIS telah dicairkan ke rekening wondr Anda`,
    `/settlements/${settlementId}`,
  ).catch(() => {});

  const owner = await repo.findOwnerContact(report.ownerUserId);
  if (!owner?.email) return;
  await sendMail({ to: owner.email, toName: owner.name, ...buildSettlementEmail({ ...report, ownerName: owner.name }) });
  await repo.markEmailSent(settlementId);
};

/**
 * Jalankan settlement untuk banyak merchant (job STL-01 / manual STL-05). Merchant diproses berurutan;
 * kegagalan satu merchant dicatat di log dan tidak menghentikan yang lain.
 */
export const runSettlements = async ({ merchantId = null, force = false, actor = SYSTEM_ACTOR, now = new Date() } = {}) => {
  const ids = await repo.listCandidateMerchantIds({
    merchantId,
    force,
    dueBeforeIso: latestWindowAt(now, env.settlement.windows).toISOString(),
  });
  const summary = { merchantsChecked: ids.length, succeeded: 0, failed: 0, skipped: 0, settlementIds: [] };
  for (const id of ids) {
    try {
      const { outcome, settlementId } = await settleMerchant(id, { actor, force, now });
      if (outcome === Outcome.SUCCESS) summary.succeeded += 1;
      else if (outcome === Outcome.FAILED) summary.failed += 1;
      else summary.skipped += 1;
      if (settlementId) summary.settlementIds.push(settlementId);
    } catch (err) {
      summary.skipped += 1;
      console.error(`[settlement] merchant ${id} gagal diproses:`, err.message);
    }
  }
  return summary;
};

// ---------------- Admin (SUPER_ADMIN) ----------------

/** POST /backoffice/settlements/run (STL-05). */
export const runManual = async (actorId, { merchantId } = {}) => {
  if (merchantId && !(await repo.merchantExists(merchantId))) throw AppError.notFound('Merchant tidak ditemukan');
  return runSettlements({ merchantId: merchantId ?? null, force: true, actor: actorId });
};

/** GET /backoffice/settlements (STL-05). */
export const listAll = async ({ merchantId, status, dateFrom, dateTo, page, size }) => {
  const { items, total } = await repo.listSettlements({
    merchantId,
    status,
    ...wibDateRange({ dateFrom, dateTo }),
    ...toOffset({ page, size }),
  });
  return { items: items.map(toSettlementListItem), pageInfo: { page, size, total } };
};

// ---------------- OWNER (STL-04) ----------------

const requireMerchantId = async (authUser) => {
  const merchant = authUser.merchantId
    ? { id: authUser.merchantId }
    : await merchantRepo.findMerchantByOwner(authUser.userId);
  if (!merchant) throw AppError.notFound('Merchant belum aktif');
  return merchant.id;
};

/** GET /settlements — rentang maks 6 bulan (BC-39). */
export const listMine = async (authUser, { status, dateFrom, dateTo, page, size }) => {
  const merchantId = await requireMerchantId(authUser);
  const earliest = earliestFilterDate(new Date());
  const range = wibDateRange({ dateFrom, dateTo });
  if (dateFrom && dateFrom < toJakartaIso(earliest).slice(0, 10)) {
    throw AppError.validation([
      { field: 'dateFrom', code: FieldErrorCode.TOO_SMALL, message: 'Filter paling jauh 6 bulan ke belakang (BC-39)' },
    ]);
  }
  const { items, total } = await repo.listSettlements({
    merchantId,
    status,
    fromIso: range.fromIso ?? earliest.toISOString(),
    toIso: range.toIso,
    ...toOffset({ page, size }),
  });
  return { items: items.map(toSettlementListItem), pageInfo: { page, size, total } };
};

/** GET /settlements/upcoming (STL-01/04): dana belum dicairkan, jadwal berikutnya (5x sehari), rekening tujuan. */
export const getUpcoming = async (authUser) => {
  const merchantId = await requireMerchantId(authUser);
  const [pending, info] = await Promise.all([repo.pendingSummary(merchantId), repo.findMerchantSettlementInfo(merchantId)]);
  if (!info) throw AppError.notFound('Merchant belum aktif');
  const now = new Date();
  // Jadwal terakhir sudah lewat tapi belum diproses (job tiap SETTLEMENT_JOB_INTERVAL_SEC) → itu yang berikutnya.
  const pendingWindow = isSettlementDue({ lastRunAt: info.lastRunAt, activatedAt: info.activatedAt, now, windows: env.settlement.windows });
  const next = pendingWindow ? latestWindowAt(now, env.settlement.windows) : nextWindowAt(now, env.settlement.windows);
  return {
    pendingCount: pending.count,
    pendingGross: pending.gross,
    pendingMdr: pending.mdr,
    pendingNet: pending.gross - pending.mdr,
    scheduleWib: formatWindows(env.settlement.windows),
    nextSettlementAt: toJakartaIso(next),
    lastSettlementRunAt: info.lastRunAt ? toJakartaIso(info.lastRunAt) : null,
    account: info.account
      ? {
          accountNumberMasked: maskEncrypted(info.account.accountNoEnc),
          holderName: info.account.holderName,
          status: info.account.status,
        }
      : null,
  };
};

/** GET /settlements/{id} — milik merchant lain → 404 (BC-31). */
export const getMine = async (authUser, settlementId) => {
  const merchantId = await requireMerchantId(authUser);
  const settlement = await repo.findSettlement(settlementId, merchantId);
  if (!settlement) throw AppError.notFound('Settlement tidak ditemukan', ErrorCode.NOT_FOUND);
  return toSettlement(settlement, await repo.listSettlementPayments(settlementId));
};
