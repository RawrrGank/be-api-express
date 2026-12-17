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
import { resolveOutletId } from '../../middlewares/auth.js';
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
 * Settlement simulasi (PRD 3.14 v2.2): satu siklus dan rekening tujuan per outlet. Baris outlet dan pembayaran
 * dikunci dalam satu transaksi agar perubahan rekening tidak berlomba dengan kredit; notifikasi dikirim per merchant.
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
const settleOutlet = async (outletId, { actor, force, now = new Date() }) => {
  const windows = env.settlement.windows;
  const cutoff = (force ? now : latestWindowAt(now, windows)).toISOString();
  const result = await withTransaction(async (conn) => {
    const outlet = await repo.lockOutlet(outletId, conn);
    if (!outlet) return { outcome: Outcome.SKIPPED };
    if (outlet.merchantStatus !== MerchantStatus.ACTIVE) return { outcome: Outcome.SKIPPED };
    if (
      !force &&
      !isSettlementDue({
        lastRunAt: outlet.lastRunAt,
        activatedAt: outlet.activatedAt,
        now,
        windows,
      })
    ) {
      return { outcome: Outcome.SKIPPED };
    }

    const periodStart = outlet.lastRunAt ?? outlet.activatedAt ?? cutoff;
    const payments = await repo.listUnsettledPayments(outlet.merchantId, outlet.id, cutoff, conn);
    if (!payments.length) {
      // STL-03: siklus tanpa pembayaran tidak membuat catatan, tapi siklus tetap bergeser.
      await repo.updateOutletLastRun(outlet, cutoff, conn);
      return { outcome: Outcome.SKIPPED };
    }

    const totals = summarizePayments(payments);
    const account = outlet.settlementAccountId
      ? await wondrRepo.findAccountById(outlet.settlementAccountId, conn, { forUpdate: true })
      : null;
    const settlementId = randomUUID();
    const base = {
      id: settlementId,
      merchantId: outlet.merchantId,
      outletId: outlet.id,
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
      await repo.updateOutletLastRun(outlet, cutoff, conn);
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
      throw new Error(`Settlement ${outlet.merchantId}: ${marked}/${payments.length} pembayaran tertandai`);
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
          description: `Settlement ${outlet.name} (${totals.count} transaksi QRIS)`,
          settlementId,
        },
        conn,
      );
    }
    await repo.updateOutletLastRun(outlet, cutoff, conn);

    return {
      outcome: Outcome.SUCCESS,
      settlementId,
      report: {
        merchantId: outlet.merchantId,
        ownerUserId: outlet.ownerUserId,
        businessName: outlet.businessName,
        outlet: { id: outlet.id, code: outlet.code, name: outlet.name },
        accountNumber: decryptField(account.accountNoEnc),
        accountHolderName: account.holderName,
        periodStart,
        periodEnd: cutoff,
        settledAt: cutoff,
        ...totals,
      },
    };
  });

  return result;
};

/** Proses semua outlet merchant; kegagalan satu outlet tidak menghalangi outlet lain. */
export const settleMerchant = async (merchantId, options) => {
  const outletIds = await repo.listOutletIds(merchantId);
  const results = [];
  for (const outletId of outletIds) {
    try {
      results.push(await settleOutlet(outletId, options));
    } catch (err) {
      console.error(`[settlement] outlet ${outletId} gagal diproses:`, err.message);
      results.push({ outcome: Outcome.SKIPPED });
    }
  }
  const successes = results.filter((r) => r.outcome === Outcome.SUCCESS);
  if (successes.length) {
    notifySettlement(
      successes[0].settlementId,
      successes.map((r) => ({ ...r.report, settlementId: r.settlementId })),
    ).catch((err) => console.error('[settlement] gagal mengirim laporan:', err.message));
  }
  if (results.length === 1) return results[0];
  return {
    outcome: successes.length ? Outcome.SUCCESS : results.some((r) => r.outcome === Outcome.FAILED) ? Outcome.FAILED : Outcome.SKIPPED,
    settlementIds: successes.map((r) => r.settlementId),
    reports: successes.map((r) => r.report),
  };
};

/** NOTIF-06: satu digest in-app + email per merchant per jadwal, dengan rincian tiap outlet. */
export const notifySettlement = async (settlementId, reports) => {
  const items = Array.isArray(reports) ? reports : [reports];
  const first = items[0];
  const totals = items.reduce(
    (sum, report) => ({
      count: sum.count + report.count,
      gross: sum.gross + report.gross,
      mdr: sum.mdr + report.mdr,
      net: sum.net + report.net,
    }),
    { count: 0, gross: 0, mdr: 0, net: 0 },
  );
  const report = {
    ...first,
    ...totals,
    outlets: items.map((item) => ({
      outlet: item.outlet,
      accountNumber: item.accountNumber,
      accountHolderName: item.accountHolderName,
      count: item.count,
      gross: item.gross,
      mdr: item.mdr,
      net: item.net,
    })),
  };
  const rupiah = `Rp${report.net.toLocaleString('id-ID')}`;
  sendNotification(
    report.ownerUserId,
    NotificationType.SETTLEMENT_SUCCESS,
    'Dana Berhasil Dicairkan',
    `Dana bersih ${rupiah} dari ${report.count} transaksi QRIS telah dicairkan di ${items.length} outlet`,
    `/settlements/${settlementId}`,
  ).catch(() => {});

  const owner = await repo.findOwnerContact(report.ownerUserId);
  if (!owner?.email) return;
  await sendMail({ to: owner.email, toName: owner.name, ...buildSettlementEmail({ ...report, ownerName: owner.name }) });
  await Promise.all(items.map((item) => repo.markEmailSent(item.settlementId)));
};

/**
 * Jalankan settlement untuk banyak merchant (job STL-01 / manual STL-05). Merchant diproses berurutan;
 * kegagalan satu merchant dicatat di log dan tidak menghentikan yang lain.
 */
export const runSettlements = async ({ merchantId = null, force = false, actor = SYSTEM_ACTOR, now = new Date() } = {}) => {
  const candidates = await repo.listCandidateOutletIds({
    merchantId,
    force,
    dueBeforeIso: latestWindowAt(now, env.settlement.windows).toISOString(),
  });
  const summary = {
    merchantsChecked: new Set(candidates.map((item) => item.merchantId)).size,
    outletsChecked: candidates.length,
    succeeded: 0,
    failed: 0,
    skipped: 0,
    settlementIds: [],
  };
  const successfulByMerchant = new Map();
  for (const { outletId, merchantId: candidateMerchantId } of candidates) {
    try {
      const { outcome, settlementId, report } = await settleOutlet(outletId, { actor, force, now });
      if (outcome === Outcome.SUCCESS) summary.succeeded += 1;
      else if (outcome === Outcome.FAILED) summary.failed += 1;
      else summary.skipped += 1;
      if (settlementId) summary.settlementIds.push(settlementId);
      if (report) {
        const reports = successfulByMerchant.get(candidateMerchantId) ?? [];
        reports.push({ ...report, settlementId });
        successfulByMerchant.set(candidateMerchantId, reports);
      }
    } catch (err) {
      summary.skipped += 1;
      console.error(`[settlement] outlet ${outletId} gagal diproses:`, err.message);
    }
  }
  for (const reports of successfulByMerchant.values()) {
    notifySettlement(reports[0].settlementId, reports).catch((err) =>
      console.error('[settlement] gagal mengirim laporan:', err.message),
    );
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
export const listAll = async ({ merchantId, outletId, status, dateFrom, dateTo, page, size }) => {
  const { items, total } = await repo.listSettlements({
    merchantId,
    outletId,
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
export const listMine = async (authUser, { outletId: requestedOutletId, status, dateFrom, dateTo, page, size }) => {
  const merchantId = await requireMerchantId(authUser);
  const outletId = requestedOutletId
    ? await resolveOutletId({ ...authUser, merchantId }, requestedOutletId, null, { requireActive: false })
    : null;
  const earliest = earliestFilterDate(new Date());
  const range = wibDateRange({ dateFrom, dateTo });
  if (dateFrom && dateFrom < toJakartaIso(earliest).slice(0, 10)) {
    throw AppError.validation([
      { field: 'dateFrom', code: FieldErrorCode.TOO_SMALL, message: 'Filter paling jauh 6 bulan ke belakang (BC-39)' },
    ]);
  }
  const { items, total } = await repo.listSettlements({
    merchantId,
    outletId,
    status,
    fromIso: range.fromIso ?? earliest.toISOString(),
    toIso: range.toIso,
    ...toOffset({ page, size }),
  });
  return { items: items.map(toSettlementListItem), pageInfo: { page, size, total } };
};

/** GET /settlements/upcoming (STL-01/04): dana belum dicairkan, jadwal berikutnya (5x sehari), rekening tujuan. */
export const getUpcoming = async (authUser, { outletId: requestedOutletId } = {}) => {
  const merchantId = await requireMerchantId(authUser);
  const outletId = requestedOutletId
    ? await resolveOutletId({ ...authUser, merchantId }, requestedOutletId, null, { requireActive: false })
    : null;
  const infos = await repo.listOutletSettlementInfo(merchantId);
  const selected = outletId ? infos.filter((item) => item.outlet.id === outletId) : infos;
  if (!selected.length) throw AppError.notFound('Outlet tidak ditemukan', ErrorCode.OUTLET_NOT_FOUND);
  const rows = await Promise.all(
    selected.map(async (info) => ({ ...info, pending: await repo.pendingSummary(merchantId, info.outlet.id) })),
  );
  const primary = rows.find((item) => item.outlet.id === outletId) ?? rows.find((item) => item.isPrimary) ?? rows[0];
  const pending = rows.reduce(
    (sum, item) => ({
      count: sum.count + item.pending.count,
      gross: sum.gross + item.pending.gross,
      mdr: sum.mdr + item.pending.mdr,
    }),
    { count: 0, gross: 0, mdr: 0 },
  );
  const now = new Date();
  // Jadwal terakhir sudah lewat tapi belum diproses (job tiap SETTLEMENT_JOB_INTERVAL_SEC) → itu yang berikutnya.
  const pendingWindow = isSettlementDue({
    lastRunAt: primary.lastRunAt,
    activatedAt: primary.activatedAt,
    now,
    windows: env.settlement.windows,
  });
  const next = pendingWindow ? latestWindowAt(now, env.settlement.windows) : nextWindowAt(now, env.settlement.windows);
  return {
    pendingCount: pending.count,
    pendingGross: pending.gross,
    pendingMdr: pending.mdr,
    pendingNet: pending.gross - pending.mdr,
    scheduleWib: formatWindows(env.settlement.windows),
    nextSettlementAt: toJakartaIso(next),
    lastSettlementRunAt: primary.lastRunAt ? toJakartaIso(primary.lastRunAt) : null,
    account: primary.account
      ? { accountNumberMasked: maskEncrypted(primary.account.accountNoEnc), holderName: primary.account.holderName, status: primary.account.status }
      : null,
    byOutlet: rows.map((item) => ({
      outlet: item.outlet,
      pendingCount: item.pending.count,
      pendingGross: item.pending.gross,
      pendingMdr: item.pending.mdr,
      pendingNet: item.pending.gross - item.pending.mdr,
      account: item.account
        ? { accountNumberMasked: maskEncrypted(item.account.accountNoEnc), holderName: item.account.holderName, status: item.account.status }
        : null,
    })),
  };
};

/** GET /settlements/{id} — milik merchant lain → 404 (BC-31). */
export const getMine = async (authUser, settlementId) => {
  const merchantId = await requireMerchantId(authUser);
  const settlement = await repo.findSettlement(settlementId, merchantId);
  if (!settlement) throw AppError.notFound('Settlement tidak ditemukan', ErrorCode.NOT_FOUND);
  return toSettlement(settlement, await repo.listSettlementPayments(settlementId));
};
