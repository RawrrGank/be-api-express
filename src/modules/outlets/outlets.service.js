import { createHash, randomInt, randomUUID } from 'node:crypto';
import { NotificationType, OutletChangeType, OutletStatus, SimAccountStatus } from '../../constants/enums.js';
import { OtpPurposeInternal } from '../../constants/enums.js';
import { ErrorCode } from '../../constants/error-codes.js';
import { sendMail } from '../../lib/mailer.js';
import { RevokeReason } from '../../lib/session-revocation.js';
import { withTransaction } from '../../lib/oracle.js';
import { AppError } from '../../utils/app-error.js';
import { toJakartaIso } from '../../utils/datetime.js';
import { toOffset } from '../../utils/pagination.js';
import { decryptField, maskEncrypted } from '../../utils/sensitive.js';
import { isUniqueViolation } from '../../utils/sql.js';
import { buildStaticEmv } from '../../utils/qris.js';
import * as otpStore from '../auth/auth.otp.js';
import { findUserById } from '../auth/auth.repository.js';
import * as authService from '../auth/auth.service.js';
import * as merchantRepo from '../merchant/merchant.repository.js';
import { sendNotification } from '../notifications/notifications.service.js';
import {
  maskEmail,
  toEligibleSettlementAccount,
  toOutlet,
  toOutletChangeHistoryItem,
  toOutletListItem,
} from './outlets.mapper.js';
import * as repo from './outlets.repository.js';
import * as store from './outlets.store.js';

/**
 * Outlet merchant (OUT-02/05/08) + mesin perubahan-OTP (OUT-07). Perubahan outlet dua langkah:
 * POST /outlets/changes (validasi penuh → OTP email, perubahan tertunda di Redis 5 menit) lalu
 * confirm dengan OTP → terapkan dalam satu transaksi (kunci baris + cek version) → riwayat + email/notif.
 */

const PURPOSE = OtpPurposeInternal.OUTLET_CHANGE;
const MAX_OUTLETS = 10;

const outletNotFound = () => AppError.notFound('Outlet tidak ditemukan', ErrorCode.OUTLET_NOT_FOUND);
const changeNotFound = () => AppError.notFound('Perubahan outlet tidak ditemukan', ErrorCode.OUTLET_CHANGE_NOT_FOUND);
const nameUsed = () => AppError.conflict(ErrorCode.OUTLET_NAME_ALREADY_USED, 'Nama outlet sudah dipakai di merchant ini');

const randomDigits = (n) => Array.from({ length: n }, () => randomInt(10)).join('');
const payloadHashOf = (type, outletId, data) =>
  createHash('sha256').update(JSON.stringify({ type, outletId: outletId ?? null, data: data ?? null })).digest('hex');

const requireMerchantId = async (authUser) => {
  const merchant = authUser.merchantId
    ? { id: authUser.merchantId }
    : await merchantRepo.findMerchantByOwner(authUser.userId);
  if (!merchant) throw AppError.notFound('Merchant belum aktif');
  return merchant.id;
};

const loadOutlet = async (outletId, merchantId) => {
  const outlet = await repo.findByIdForMerchant(outletId, merchantId);
  if (!outlet) throw outletNotFound();
  return toOutlet(outlet, await repo.listCashiers(outletId));
};

// ---------------- Baca (OUT-02/05/08) ----------------

export const listOutlets = async (authUser, { status }) => {
  const merchantId = await requireMerchantId(authUser);
  return (await repo.listByMerchant(merchantId, status)).map(toOutletListItem);
};

export const getOutlet = async (authUser, outletId) => loadOutlet(outletId, await requireMerchantId(authUser));

export const listHistory = async (authUser, outletId, { page, size }) => {
  const merchantId = await requireMerchantId(authUser);
  if (!(await repo.findByIdForMerchant(outletId, merchantId))) throw outletNotFound();
  const { items, total } = await repo.listHistory(outletId, toOffset({ page, size }));
  return { items: items.map(toOutletChangeHistoryItem), pageInfo: { page, size, total } };
};

export const listEligibleAccounts = async (authUser) => {
  const merchantId = await requireMerchantId(authUser);
  // nikHash boleh null (merchant lama tanpa NIK di pengajuan): rekening nasabah yang sama tetap bisa dipilih.
  const nikHash = await repo.findOwnerNikHash(merchantId);
  const [accounts, refs] = await Promise.all([
    repo.listEligibleAccounts(merchantId, nikHash),
    repo.listOutletAccountRefs(merchantId),
  ]);
  return accounts.map((a) =>
    toEligibleSettlementAccount(
      a,
      refs.filter((r) => r.accountId === a.id).map((r) => ({ id: r.id, code: r.code, name: r.name })),
    ),
  );
};

// ---------------- Validasi rekening (OUT-05) ----------------

/**
 * Rekening harus terdaftar, aktif, milik OWNER (BC-03), dan tak dipakai merchant lain (BC-45). Boleh sudah dipakai
 * outlet lain di merchant yang sama. Milik OWNER = NIK sama; rekening lama tanpa NIK cukup milik nasabah yang
 * rekeningnya sudah terpasang di merchant ini (NIK berbeda tetap ditolak).
 */
const assertEligibleAccount = async (merchantId, accountId, nikHash, conn) => {
  const acc = await repo.findAccountForValidation(merchantId, accountId, conn);
  if (!acc) throw AppError.validation(null, 'Nomor rekening tidak terdaftar di wondr', ErrorCode.BANK_ACCOUNT_NOT_FOUND);
  if (acc.usedByOther)
    throw AppError.conflict(ErrorCode.BANK_ACCOUNT_ALREADY_LINKED, 'Rekening sudah dipakai merchant lain');
  const ownedByOwner = acc.nikHash ? Boolean(nikHash) && acc.nikHash === nikHash : acc.sameNasabah;
  if (acc.status !== SimAccountStatus.ACTIVE || !acc.userActive || !ownedByOwner)
    throw AppError.validation(
      null,
      'Rekening harus aktif dan atas nama pemilik merchant (NIK sama)',
      ErrorCode.BANK_ACCOUNT_NOT_OWNED,
    );
  return acc;
};

// ---------------- Minta perubahan (OUT-07, langkah 1) ----------------

/** Jalankan validasi penuh SEBELUM OTP (galat tampil di form) & siapkan ringkasan + versi outlet. */
const validateChange = async (merchantId, body) => {
  const nikHash = await repo.findOwnerNikHash(merchantId);
  if (body.type === OutletChangeType.CREATE) {
    const { data } = body;
    if (await repo.nameExists(merchantId, data.name, null)) throw nameUsed();
    if ((await repo.countOutlets(merchantId)) >= MAX_OUTLETS)
      throw AppError.conflict(ErrorCode.OUTLET_LIMIT_REACHED, `Maksimal ${MAX_OUTLETS} outlet per merchant (BC-47)`);
    await assertEligibleAccount(merchantId, data.settlementAccountId, nikHash);
    return { outletId: null, outletVersion: null, summary: `Tambah outlet "${data.name}"` };
  }

  const outlet = await repo.findByIdForMerchant(body.outletId, merchantId);
  if (!outlet) throw outletNotFound();
  const base = { outletId: outlet.id, outletVersion: outlet.version };

  if (body.type === OutletChangeType.UPDATE) {
    if (body.data.name !== undefined && (await repo.nameExists(merchantId, body.data.name, outlet.id))) throw nameUsed();
    return { ...base, summary: `Ubah outlet "${outlet.name}"` };
  }
  if (body.type === OutletChangeType.CHANGE_ACCOUNT) {
    const acc = await assertEligibleAccount(merchantId, body.data.settlementAccountId, nikHash);
    return { ...base, summary: `Ganti rekening outlet "${outlet.name}" ke ••${decryptField(acc.enc)?.slice(-4) ?? ''}` };
  }
  if (body.type === OutletChangeType.DEACTIVATE) {
    if (outlet.status !== OutletStatus.ACTIVE) throw AppError.conflict(ErrorCode.CONFLICT, 'Outlet sudah nonaktif');
    if ((await repo.countActiveOutlets(merchantId)) <= 1)
      throw AppError.conflict(ErrorCode.LAST_ACTIVE_OUTLET, 'Minimal satu outlet aktif (BC-47)');
    if (await repo.hasPendingTransactions(outlet.id))
      throw AppError.conflict(ErrorCode.OUTLET_HAS_PENDING_PAYMENTS, 'Masih ada transaksi PENDING di outlet ini');
    return { ...base, summary: `Nonaktifkan outlet "${outlet.name}"` };
  }
  // ACTIVATE
  if (outlet.status !== OutletStatus.INACTIVE) throw AppError.conflict(ErrorCode.CONFLICT, 'Outlet sudah aktif');
  return { ...base, summary: `Aktifkan outlet "${outlet.name}"` };
};

const sendOtpEmail = (owner, otp, ttlSec, summary) =>
  sendMail({
    to: owner.email,
    toName: owner.name,
    subject: 'Kode verifikasi perubahan outlet wondr Merchant',
    text: `Kode OTP untuk mengonfirmasi perubahan outlet: ${otp}. ${summary}. Berlaku ${ttlSec / 60} menit. Jangan bagikan kode ini kepada siapa pun.`,
  }).catch(() => {});

const pendingResponse = (changeId, payload, ttlSec) => ({
  changeId,
  type: payload.type,
  outletId: payload.outletId ?? null,
  expiresAt: toJakartaIso(new Date(Date.now() + ttlSec * 1000).toISOString()),
  emailMasked: maskEmail(payload.ownerEmail),
  summary: payload.summary,
});

export const requestChange = async (authUser, body) => {
  const merchantId = await requireMerchantId(authUser);
  const { outletId, outletVersion, summary } = await validateChange(merchantId, body);

  const sendQuotaId = `${merchantId}:${outletId ?? 'new'}`;
  const quota = await otpStore.registerSend(PURPOSE, sendQuotaId);
  if (!quota.allowed)
    throw AppError.tooManyRequests(quota.retryAfterSec, 'Batas kirim OTP tercapai, coba lagi nanti', ErrorCode.OTP_RESEND_LIMIT);

  // Permintaan baru untuk outlet (atau CREATE) yang sama menggantikan yang lama.
  const oldId = await store.getActiveChangeId(merchantId, outletId);
  if (oldId) {
    await store.deletePendingChange(oldId);
    await otpStore.deleteOtp(PURPOSE, oldId);
  }

  const owner = await findUserById(authUser.userId);
  const changeId = randomUUID();
  const payload = {
    merchantId,
    ownerUserId: authUser.userId,
    ownerEmail: owner.email,
    ownerName: owner.name,
    type: body.type,
    outletId,
    data: body.data ?? null,
    summary,
    outletVersion,
    payloadHash: payloadHashOf(body.type, outletId, body.data),
  };
  await store.putPendingChange(changeId, payload);
  await store.setActiveChangeId(merchantId, outletId, changeId);

  const otp = otpStore.generateOtp();
  const ttl = await otpStore.storeOtp(PURPOSE, changeId, otp);
  sendOtpEmail(owner, otp, ttl, summary);
  return pendingResponse(changeId, payload, ttl);
};

export const resendOtp = async (authUser, changeId) => {
  const merchantId = await requireMerchantId(authUser);
  const pending = await store.getPendingChange(changeId);
  if (!pending || pending.merchantId !== merchantId) throw changeNotFound();

  const quota = await otpStore.registerSend(PURPOSE, `${merchantId}:${pending.outletId ?? 'new'}`);
  if (!quota.allowed)
    throw AppError.tooManyRequests(quota.retryAfterSec, 'Batas kirim ulang OTP tercapai', ErrorCode.OTP_RESEND_LIMIT);

  const otp = otpStore.generateOtp();
  const ttl = await otpStore.storeOtp(PURPOSE, changeId, otp);
  sendOtpEmail({ email: pending.ownerEmail, name: pending.ownerName }, otp, ttl, pending.summary);
  return pendingResponse(changeId, pending, ttl);
};

export const cancelChange = async (authUser, changeId) => {
  const merchantId = await requireMerchantId(authUser);
  const pending = await store.getPendingChange(changeId);
  if (!pending || pending.merchantId !== merchantId) throw changeNotFound();
  await store.deletePendingChange(changeId);
  await store.deleteActiveChangeId(merchantId, pending.outletId);
  await otpStore.deleteOtp(PURPOSE, changeId);
};

// ---------------- Konfirmasi perubahan (OUT-07, langkah 2) ----------------

const applyCreate = async (pending, now, conn) => {
  const { data } = pending;
  // Cek ulang batas outlet saat konfirmasi (jendela 5 menit sejak validasi; tanpa constraint DB).
  if ((await repo.countOutlets(pending.merchantId, conn)) >= MAX_OUTLETS)
    throw AppError.conflict(ErrorCode.OUTLET_LIMIT_REACHED, `Maksimal ${MAX_OUTLETS} outlet per merchant (BC-47)`);
  const meta = await repo.findMerchantMeta(pending.merchantId, conn);
  const nikHash = await repo.findOwnerNikHash(pending.merchantId);
  const acc = await assertEligibleAccount(pending.merchantId, data.settlementAccountId, nikHash, conn);
  const cityLabel = await repo.cityQrisLabel(data.cityCode, conn);
  let suffix = (await repo.maxOutletSuffix(pending.merchantId, conn)) + 1;

  for (let attempt = 0; attempt < 10; attempt += 1) {
    const outletId = randomUUID();
    const code = `${meta.merchantCode}-${String(suffix).padStart(2, '0')}`;
    const nmid = `ID10${randomDigits(11)}`;
    try {
      await repo.insertOutlet(
        {
          id: outletId,
          merchantId: pending.merchantId,
          code,
          name: data.name,
          displayNameQris: data.displayNameQris,
          address: data.address,
          cityCode: data.cityCode,
          latitude: data.location.lat,
          longitude: data.location.lng,
          nmid,
          settlementAccountId: data.settlementAccountId,
          status: OutletStatus.ACTIVE,
          isPrimary: 0,
        },
        conn,
      );
      await merchantRepo.insertStaticQris(
        {
          id: randomUUID(),
          merchantId: pending.merchantId,
          qrString: buildStaticEmv({ nmid, merchantName: data.displayNameQris, city: cityLabel, mcc: meta.mcc }),
          nmid,
          mid: meta.mid,
          mcc: meta.mcc,
          city: cityLabel,
          outletId,
        },
        conn,
      );
      await repo.insertOutletHistory(
        {
          id: randomUUID(),
          outletId,
          changeType: OutletChangeType.CREATE,
          afterJson: JSON.stringify({
            name: data.name,
            displayNameQris: data.displayNameQris,
            cityCode: data.cityCode,
            settlementAccount: maskEncrypted(acc.enc),
          }),
          actor: pending.ownerUserId,
          otpVerifiedAt: now,
        },
        conn,
      );
      return outletId;
    } catch (err) {
      if (isUniqueViolation(err, 'UX_OUTLETS_NMID')) continue; // nmid bentrok → ulang nmid
      if (isUniqueViolation(err, 'UX_OUTLETS_CODE')) {
        suffix += 1; // kode bentrok (race) → naikkan nomor urut
        continue;
      }
      throw err;
    }
  }
  throw AppError.conflict(ErrorCode.CONFLICT, 'Gagal mengalokasikan kode/NMID outlet, coba lagi');
};

const applyUpdate = async (pending, outlet, now, conn) => {
  const { data } = pending;
  const before = {};
  const after = {};
  const fields = {};
  for (const key of ['name', 'displayNameQris', 'address', 'cityCode']) {
    if (data[key] !== undefined && data[key] !== outlet[key]) {
      fields[key] = data[key];
      before[key] = outlet[key];
      after[key] = data[key];
    }
  }
  if (data.location !== undefined) {
    fields.latitude = data.location.lat;
    fields.longitude = data.location.lng;
    before.location = { lat: outlet.latitude, lng: outlet.longitude };
    after.location = data.location;
  }
  await repo.updateOutlet(outlet.id, fields, conn);

  // QRIS dibangun ulang (NMID sama) bila nama tampilan atau kota berubah (OUT-04).
  if (fields.displayNameQris !== undefined || fields.cityCode !== undefined) {
    const meta = await repo.findMerchantMeta(pending.merchantId, conn);
    const cityLabel = await repo.cityQrisLabel(fields.cityCode ?? outlet.cityCode, conn);
    const qr = buildStaticEmv({
      nmid: outlet.nmid,
      merchantName: fields.displayNameQris ?? outlet.displayNameQris,
      city: cityLabel,
      mcc: meta.mcc,
    });
    await repo.updateOutletQrString(outlet.id, qr, conn);
  }
  await repo.insertOutletHistory(
    {
      id: randomUUID(),
      outletId: outlet.id,
      changeType: OutletChangeType.UPDATE,
      beforeJson: JSON.stringify(before),
      afterJson: JSON.stringify(after),
      actor: pending.ownerUserId,
      otpVerifiedAt: now,
    },
    conn,
  );
  return outlet.id;
};

const applyChangeAccount = async (pending, outlet, now, conn) => {
  const nikHash = await repo.findOwnerNikHash(pending.merchantId);
  const acc = await assertEligibleAccount(pending.merchantId, pending.data.settlementAccountId, nikHash, conn);
  await repo.updateOutlet(outlet.id, { settlementAccountId: acc.id }, conn);
  await repo.insertOutletHistory(
    {
      id: randomUUID(),
      outletId: outlet.id,
      changeType: OutletChangeType.CHANGE_ACCOUNT,
      beforeJson: JSON.stringify({
        settlementAccount: outlet.settlementAccountEnc ? maskEncrypted(outlet.settlementAccountEnc) : null,
      }),
      afterJson: JSON.stringify({ settlementAccount: maskEncrypted(acc.enc) }),
      actor: pending.ownerUserId,
      otpVerifiedAt: now,
    },
    conn,
  );
  return outlet.id;
};

const applyStatus = async (pending, outlet, newStatus, now, conn) => {
  await repo.updateOutlet(outlet.id, { status: newStatus }, conn);
  await repo.insertOutletHistory(
    {
      id: randomUUID(),
      outletId: outlet.id,
      changeType: pending.type,
      beforeJson: JSON.stringify({ status: outlet.status }),
      afterJson: JSON.stringify({ status: newStatus }),
      actor: pending.ownerUserId,
      otpVerifiedAt: now,
    },
    conn,
  );
  return outlet.id;
};

const applyChange = (pending) =>
  withTransaction(async (conn) => {
    const now = new Date().toISOString();
    if (pending.type === OutletChangeType.CREATE) return applyCreate(pending, now, conn);

    const outlet = await repo.lockOutlet(pending.outletId, pending.merchantId, conn);
    if (!outlet) throw outletNotFound();
    if (outlet.version !== pending.outletVersion)
      throw AppError.conflict(ErrorCode.OUTLET_CHANGE_CONFLICT, 'Data outlet berubah sejak OTP dibuat');

    if (pending.type === OutletChangeType.UPDATE) return applyUpdate(pending, outlet, now, conn);
    if (pending.type === OutletChangeType.CHANGE_ACCOUNT) return applyChangeAccount(pending, outlet, now, conn);
    if (pending.type === OutletChangeType.DEACTIVATE) {
      // Cek ulang di bawah lock (jendela 5 menit): jangan sampai menyisakan 0 outlet aktif / nonaktif saat ada PENDING.
      if ((await repo.countActiveOutlets(pending.merchantId, conn)) <= 1)
        throw AppError.conflict(ErrorCode.LAST_ACTIVE_OUTLET, 'Minimal satu outlet aktif (BC-47)');
      if (await repo.hasPendingTransactions(outlet.id, conn))
        throw AppError.conflict(ErrorCode.OUTLET_HAS_PENDING_PAYMENTS, 'Masih ada transaksi PENDING di outlet ini');
      return applyStatus(pending, outlet, OutletStatus.INACTIVE, now, conn);
    }
    return applyStatus(pending, outlet, OutletStatus.ACTIVE, now, conn);
  });

export const confirmChange = async (authUser, changeId, { otp }) => {
  const merchantId = await requireMerchantId(authUser);
  const pending = await store.getPendingChange(changeId);
  if (!pending || pending.merchantId !== merchantId) throw changeNotFound();

  const check = await otpStore.checkOtp(PURPOSE, changeId, otp, { consume: true });
  if (check === otpStore.OtpCheck.EXPIRED)
    throw AppError.validation(null, 'OTP kedaluwarsa atau salah 5x, kirim ulang', ErrorCode.OTP_EXPIRED);
  if (check !== otpStore.OtpCheck.VALID) throw AppError.validation(null, 'OTP salah', ErrorCode.OTP_INVALID);

  let outletId;
  try {
    outletId = await applyChange(pending);
  } catch (err) {
    if (isUniqueViolation(err, 'UX_OUTLETS_MERCHANT_NAME')) throw nameUsed();
    throw err;
  }

  await store.deletePendingChange(changeId);
  await store.deleteActiveChangeId(merchantId, pending.outletId);

  // Pemberitahuan setelah commit (fire-and-forget).
  sendMail({
    to: pending.ownerEmail,
    toName: pending.ownerName,
    subject: 'Perubahan outlet wondr Merchant berhasil',
    text: `${pending.summary} telah dikonfirmasi dan diterapkan.`,
  }).catch(() => {});
  sendNotification(pending.ownerUserId, NotificationType.OUTLET_CHANGED, 'Outlet diperbarui', pending.summary, `/outlets/${outletId}`).catch(
    () => {},
  );

  return { outlet: await loadOutlet(outletId, merchantId), created: pending.type === OutletChangeType.CREATE };
};

// ---------------- Backoffice (M9 lanjutan) ----------------
//
// VERIFIER & SUPER_ADMIN melihat outlet merchant mana pun; SUPER_ADMIN bisa menonaktifkan/mengaktifkan outlet TANPA OTP
// (penanganan fraud/operasional). Ini pengecualian dari OUT-06/07 & BC-50 (status outlet diatur OWNER); aturan bisnis
// tetap sama (BC-47 min 1 aktif, tolak bila ada PENDING) dan dicatat di riwayat dengan otpVerifiedAt = null + alasan.

const requireMerchant = async (merchantId) => {
  const merchant = await merchantRepo.findMerchantById(merchantId);
  if (!merchant) throw AppError.notFound('Merchant tidak ditemukan');
  return merchant;
};

export const adminListOutlets = async (merchantId, { status }) => {
  await requireMerchant(merchantId);
  return (await repo.listByMerchant(merchantId, status)).map(toOutletListItem);
};

export const adminGetOutlet = async (merchantId, outletId) => {
  await requireMerchant(merchantId);
  return loadOutlet(outletId, merchantId);
};

export const adminListHistory = async (merchantId, outletId, { page, size }) => {
  await requireMerchant(merchantId);
  if (!(await repo.findByIdForMerchant(outletId, merchantId))) throw outletNotFound();
  const { items, total } = await repo.listHistory(outletId, toOffset({ page, size }));
  return { items: items.map(toOutletChangeHistoryItem), pageInfo: { page, size, total } };
};

/** PATCH /backoffice/merchants/{merchantId}/outlets/{outletId}/status — SUPER_ADMIN, tanpa OTP. */
export const adminSetOutletStatus = async (actorId, merchantId, outletId, { status, reason }) => {
  const merchant = await requireMerchant(merchantId);
  const changeType = status === OutletStatus.INACTIVE ? OutletChangeType.DEACTIVATE : OutletChangeType.ACTIVATE;
  let outletName;

  await withTransaction(async (conn) => {
    const outlet = await repo.lockOutlet(outletId, merchantId, conn);
    if (!outlet) throw outletNotFound();
    outletName = outlet.name;
    if (outlet.status === status)
      throw AppError.conflict(ErrorCode.CONFLICT, status === OutletStatus.ACTIVE ? 'Outlet sudah aktif' : 'Outlet sudah nonaktif');
    if (status === OutletStatus.INACTIVE) {
      if ((await repo.countActiveOutlets(merchantId, conn)) <= 1)
        throw AppError.conflict(ErrorCode.LAST_ACTIVE_OUTLET, 'Minimal satu outlet aktif (BC-47)');
      if (await repo.hasPendingTransactions(outlet.id, conn))
        throw AppError.conflict(ErrorCode.OUTLET_HAS_PENDING_PAYMENTS, 'Masih ada transaksi PENDING di outlet ini');
    }
    await repo.updateOutlet(outlet.id, { status }, conn);
    await repo.insertOutletHistory(
      {
        id: randomUUID(),
        outletId: outlet.id,
        changeType,
        beforeJson: JSON.stringify({ status: outlet.status }),
        afterJson: JSON.stringify({ status, reason, source: 'BACKOFFICE' }),
        actor: actorId,
        otpVerifiedAt: null,
      },
      conn,
    );
  });

  // Setelah commit (fire-and-forget): cabut sesi kasir outlet yang dinonaktifkan (OUT-06) & beri tahu OWNER (NOTIF-07).
  if (status === OutletStatus.INACTIVE) {
    for (const cashier of await repo.listCashiers(outletId)) {
      await authService.revokeAllSessions(cashier.id, RevokeReason.ACCOUNT_DISABLED).catch(() => {});
    }
  }
  const summary = `Outlet "${outletName}" ${status === OutletStatus.INACTIVE ? 'dinonaktifkan' : 'diaktifkan kembali'} oleh admin wondr. Alasan: ${reason}`;
  const owner = merchant.ownerUserId ? await findUserById(merchant.ownerUserId) : null;
  if (owner?.email) {
    sendMail({ to: owner.email, toName: owner.name, subject: 'Status outlet wondr Merchant berubah', text: summary }).catch(() => {});
  }
  if (merchant.ownerUserId) {
    sendNotification(merchant.ownerUserId, NotificationType.OUTLET_CHANGED, 'Status outlet berubah', summary, `/outlets/${outletId}`).catch(
      () => {},
    );
  }
  return loadOutlet(outletId, merchantId);
};
