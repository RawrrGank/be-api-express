import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { env } from '../../config/env.js';
import { ApplicationStatus as S, NotificationType } from '../../constants/enums.js';
import { ErrorCode, FieldErrorCode } from '../../constants/error-codes.js';
import { withTransaction } from '../../lib/oracle.js';
import { deleteFile, putFile, signedFileUrl } from '../../lib/storage.js';
import { AppError } from '../../utils/app-error.js';
import { toJakartaIso } from '../../utils/datetime.js';
import { decryptField, encryptField, nikHash } from '../../utils/sensitive.js';
import { isUniqueViolation } from '../../utils/sql.js';
import {
  APPLICATION_FIELDS,
  canTransition,
  documentPath,
  MAX_DOCUMENT_BYTES,
  normalizeName,
  PRIVACY_VERSION_DEFAULT,
  requiredDocumentTypes,
  REVIEW_ETA_NOTE,
  REVISION_EXPIRED_NOTE,
  sniffDocumentType,
  SYSTEM_ACTOR,
  TERMS_VERSION_DEFAULT,
} from './onboarding.constants.js';
import { sendNotification } from '../notifications/notifications.service.js';
import { toApplication, toDocument } from './onboarding.mapper.js';
import * as repo from './onboarding.repository.js';
import { resolveSettlementAccount } from '../wondr/wondr.service.js';

const kycBucket = () => env.storage.buckets.kyc;

// ---------------- Galat ----------------

const notFound = () => AppError.notFound('Pengajuan tidak ditemukan', ErrorCode.APPLICATION_NOT_FOUND);
const documentNotFound = () => AppError.notFound('Berkas tidak ditemukan');
const invalidTransition = (message) => AppError.conflict(ErrorCode.INVALID_STATUS_TRANSITION, message);
const notRevisable = (message = 'Berkas tidak dapat diubah pada status pengajuan saat ini (BC-07)') =>
  AppError.conflict(ErrorCode.DOCUMENT_NOT_REVISABLE, message);

// ---------------- Pemetaan field kontrak ⇄ kolom ----------------

/** path kontrak → { kolom: nilai } (nilai sensitif dienkripsi; BC-35). */
const FIELD_TO_COLUMNS = {
  'owner.name': (v) => ({ owner_name: v }),
  'owner.nik': (v) => ({ owner_nik_enc: encryptField(v), owner_nik_hash: nikHash(v) }),
  'owner.address': (v) => ({ owner_address: v }),
  'business.businessName': (v) => ({ business_name: v }),
  'business.displayNameQris': (v) => ({ display_name_qris: v }),
  'business.businessType': (v) => ({ business_type_code: v }),
  'business.city': (v) => ({ city_code: v }),
  'business.address': (v) => ({ business_address: v }),
  'business.location': (v) => ({ location_lat: v.lat, location_lng: v.lng }),
  'business.monthlyTurnover': (v) => ({ monthly_turnover: v }),
  'business.npwp': (v) => ({ npwp: v }),
  'business.nib': (v) => ({ nib: v }),
  'bankAccount.accountNumber': (v) => ({ bank_account_enc: encryptField(v) }),
  'bankAccount.accountHolderName': (v) => ({ account_holder_name: v }),
};

/** path kontrak → apakah sudah terisi pada baris pengajuan. */
const FIELD_PRESENT = {
  'owner.name': (a) => a.ownerName,
  'owner.nik': (a) => a.ownerNikEnc,
  'owner.address': (a) => a.ownerAddress,
  'business.businessName': (a) => a.businessName,
  'business.displayNameQris': (a) => a.displayNameQris,
  'business.businessType': (a) => a.businessTypeCode,
  'business.city': (a) => a.cityCode,
  'business.address': (a) => a.businessAddress,
  'business.location': (a) => (a.locationLat != null && a.locationLng != null ? true : null),
  'business.monthlyTurnover': (a) => a.monthlyTurnover,
  'business.npwp': (a) => a.npwp,
  'business.nib': (a) => a.nib,
  'bankAccount.accountNumber': (a) => a.bankAccountEnc,
  'bankAccount.accountHolderName': (a) => a.accountHolderName,
};

/**
 * Data pemilik dari rekening simulasi wondr (SIM-01, ONB-12): nama pemegang → nama pemilik & nama pemilik rekening
 * (BC-03 otomatis cocok), NIK & alamat KTP bila tercatat. NIK disalin terenkripsi apa adanya (kunci & hash sama).
 * Data bank menimpa isian manual pada request yang sama — sumber KYC yang dipercaya.
 */
const ownerColumnsFromAccount = (account) => ({
  owner_name: account.holderName,
  account_holder_name: account.holderName,
  ...(account.nikHash ? { owner_nik_enc: account.nikEnc, owner_nik_hash: account.nikHash } : {}),
  ...(account.address ? { owner_address: account.address } : {}),
});

/** { owner: { name } } → [{ path: 'owner.name', value }] */
const flattenBody = (body) =>
  Object.entries(body).flatMap(([section, fields]) =>
    Object.entries(fields ?? {})
      .filter(([, value]) => value !== undefined)
      .map(([field, value]) => ({ path: `${section}.${field}`, value })),
  );

// ---------------- Siklus hidup ----------------

/** Bentuk respons lengkap (berkas + linimasa). */
export const loadApplicationView = async (app) => {
  const [documents, history] = await Promise.all([repo.listDocuments(app.id), repo.listStatusHistory(app.id)]);
  return toApplication(app, { documents, history });
};

/** ONB-06: NEED_REVISION lewat batas → REJECTED otomatis (dicatat SYSTEM). true bila berubah. */
export const autoRejectOverdueRevision = (applicationId) =>
  withTransaction(async (conn) => {
    const changed = await repo.rejectIfRevisionOverdue(applicationId, conn);
    if (changed) {
      await repo.insertStatusHistory(
        { id: randomUUID(), applicationId, status: S.REJECTED, note: REVISION_EXPIRED_NOTE, actor: SYSTEM_ACTOR },
        conn,
      );
    }
    return changed;
  });

/** Ambil pengajuan by id; jalankan auto-reject revisi kedaluwarsa secara malas (tanpa menunggu job). */
export const getApplicationFresh = async (id) => {
  const app = await repo.findApplicationById(id);
  if (app?.revisionOverdue && (await autoRejectOverdueRevision(app.id))) return repo.findApplicationById(id);
  return app;
};

const getLatestApplication = async (ownerUserId) => {
  const id = await repo.findLatestApplicationIdByOwner(ownerUserId);
  return id ? getApplicationFresh(id) : null;
};

const createDraft = async (ownerUserId) => {
  const id = randomUUID();
  await withTransaction(async (conn) => {
    await repo.insertDraft({ id, ownerUserId }, conn);
    await repo.insertStatusHistory({ id: randomUUID(), applicationId: id, status: S.DRAFT, actor: ownerUserId }, conn);
  });
  return repo.findApplicationById(id);
};

/**
 * Pengajuan yang boleh diubah OWNER: DRAFT atau NEED_REVISION (BC-07). Bila belum ada / sudah ditolak > 30 hari,
 * draft baru dibuat (ONB-10). `lockedError` membentuk galat saat pengajuan terkunci.
 */
const getEditableApplication = async (ownerUserId, lockedError = invalidTransition) => {
  const app = await getLatestApplication(ownerUserId);
  if (!app) return createDraft(ownerUserId);

  switch (app.status) {
    case S.DRAFT:
    case S.NEED_REVISION:
      return app;
    case S.REJECTED:
      if (!app.inResubmitCooldown) return createDraft(ownerUserId);
      throw lockedError(
        `Pengajuan ditolak; pengajuan ulang dapat dilakukan mulai ${toJakartaIso(app.resubmitAvailableAt)} (ONB-10)`,
      );
    case S.APPROVED:
      throw lockedError('Pengajuan sudah disetujui; data tidak dapat diubah');
    default:
      throw lockedError('Pengajuan terkunci selama proses verifikasi (BC-07)');
  }
};

/** Saat NEED_REVISION hanya field yang ditandai verifikator yang boleh diubah (ONB-06). */
const assertFieldsRevisable = (app, paths) => {
  if (app.status !== S.NEED_REVISION) return;
  const allowed = new Set(app.revisionFields);
  const details = paths
    .filter((p) => !allowed.has(p))
    .map((field) => ({ field, code: FieldErrorCode.NOT_ALLOWED, message: 'Field tidak ditandai untuk revisi' }));
  if (details.length) throw AppError.validation(details, 'Hanya field yang ditandai verifikator yang bisa diubah');
};

const assertNikAvailable = async (hash, applicationId) => {
  if (await repo.existsBlockingNik(hash, applicationId)) {
    throw AppError.conflict(
      ErrorCode.ACTIVE_APPLICATION_EXISTS,
      'NIK ini masih memiliki pengajuan berjalan atau baru ditolak kurang dari 30 hari (BC-08)',
    );
  }
};

/** ONB-09: data & berkas wajib yang belum lengkap. */
export const computeSummary = (app, documents) => {
  const missing = [];
  for (const [fieldPath, meta] of Object.entries(APPLICATION_FIELDS)) {
    if (meta.required && !FIELD_PRESENT[fieldPath](app)) {
      const [section, field] = fieldPath.split('.');
      missing.push({ section, field, message: `${meta.label} belum diisi.` });
    }
  }
  if (app.ownerName && app.accountHolderName && normalizeName(app.ownerName) !== normalizeName(app.accountHolderName)) {
    missing.push({
      section: 'bankAccount',
      field: 'accountHolderName',
      message: 'Nama pemilik rekening harus sama dengan nama di KTP (BC-03).',
    });
  }
  for (const type of requiredDocumentTypes(app)) {
    const docs = documents.filter((d) => d.type === type);
    if (!docs.length) missing.push({ section: 'documents', field: type, message: 'Berkas belum diunggah.' });
    else if (docs.every((d) => d.reviewStatus === 'INVALID')) {
      missing.push({ section: 'documents', field: type, message: 'Berkas ditandai tidak valid; unggah ulang.' });
    }
  }
  return { complete: missing.length === 0, missing };
};

// ---------------- Endpoint OWNER ----------------

/** GET /onboarding/application (ONB-05). */
export const getMyApplication = async (authUser) => {
  const app = await getLatestApplication(authUser.userId);
  if (!app) throw notFound();
  return loadApplicationView(app);
};

/** PUT /onboarding/application (ONB-01/02, BC-07/08). */
export const upsertMyApplication = async (authUser, body) => {
  const app = await getEditableApplication(authUser.userId);
  const entries = flattenBody(body);
  assertFieldsRevisable(app, entries.map((e) => e.path));

  const values = Object.fromEntries(entries.map((e) => [e.path, e.value]));
  const details = [];
  if (values['business.businessType'] && !(await repo.findBusinessType(values['business.businessType']))) {
    details.push({ field: 'business.businessType', code: FieldErrorCode.INVALID_VALUE, message: 'Jenis usaha tidak dikenal' });
  }
  if (values['business.city'] && !(await repo.findCity(values['business.city']))) {
    details.push({ field: 'business.city', code: FieldErrorCode.INVALID_VALUE, message: 'Kota/kabupaten tidak dikenal' });
  }
  if (details.length) throw AppError.validation(details);

  // ONB-12: nomor rekening harus rekening simulasi wondr yang terdaftar, aktif, dan belum dipakai merchant lain.
  // Data pemilik (nama, NIK, alamat) lalu diisi otomatis dari rekening itu, jadi OWNER tidak perlu mengetik ulang.
  // Kecocokan nama/NIK tetap dicek saat ringkasan/submit (isian manual bisa menyusul sesudah nomor).
  const fromAccount = values['bankAccount.accountNumber']
    ? ownerColumnsFromAccount(await resolveSettlementAccount({ accountNumber: values['bankAccount.accountNumber'] }))
    : {};
  const newNikHash = fromAccount.owner_nik_hash ?? (values['owner.nik'] ? nikHash(values['owner.nik']) : null);
  if (newNikHash) await assertNikAvailable(newNikHash, app.id);

  const columns = Object.assign({}, ...entries.map((e) => FIELD_TO_COLUMNS[e.path](e.value)), fromAccount);
  if (entries.length) await repo.updateApplicationData(app.id, columns);
  else await repo.touchApplication(app.id);

  return loadApplicationView(await repo.findApplicationById(app.id));
};

/**
 * ONB-12: cek rekening pencairan ke rekening simulasi wondr (terdaftar, aktif, belum dipakai, nama & NIK sama).
 * `conn`+`forUpdate` dipakai di dalam transaksi APPROVE. Melempar AppError BANK_ACCOUNT_*.
 */
export const assertSettlementAccount = (app, conn, opts) =>
  resolveSettlementAccount(
    {
      accountNumber: decryptField(app.bankAccountEnc),
      holderName: app.accountHolderName ?? '',
      ownerNikHash: app.ownerNikHash ?? undefined, // NIK kosong → dilaporkan ringkasan sebagai "belum diisi"
    },
    conn,
    opts,
  );

/** Masalah rekening sebagai item ringkasan (null bila aman / data rekening belum lengkap). */
const settlementAccountIssue = async (app) => {
  if (!app.bankAccountEnc || !app.accountHolderName) return null;
  try {
    await assertSettlementAccount(app);
    return null;
  } catch (err) {
    if (!(err instanceof AppError)) throw err;
    const [section, field] = (err.details?.[0]?.field ?? 'bankAccount.accountNumber').split('.');
    return { section, field, message: err.message };
  }
};

/** GET /onboarding/application/summary (ONB-09, ONB-12). */
export const getMySummary = async (authUser) => {
  const app = await getLatestApplication(authUser.userId);
  if (!app) throw notFound();
  const summary = computeSummary(app, await repo.listDocuments(app.id));
  const issue = await settlementAccountIssue(app);
  return issue ? { complete: false, missing: [...summary.missing, issue] } : summary;
};

const MAX_NUMBER_ATTEMPTS = 5;

/** POST /onboarding/application/submit (ONB-04/06, BC-06/08/11). Submit & resubmit. */
export const submitMyApplication = async (authUser, { termsVersion, privacyVersion }) => {
  const app = await getLatestApplication(authUser.userId);
  if (!app) throw AppError.conflict(ErrorCode.APPLICATION_INCOMPLETE, 'Belum ada data pengajuan');
  if (!canTransition(app.status, S.SUBMITTED)) {
    throw invalidTransition(
      app.status === S.REJECTED && app.decidedAt
        ? 'Pengajuan sudah ditolak; tidak dapat dikirim'
        : `Pengajuan berstatus ${app.status} tidak dapat dikirim`,
    );
  }

  const summary = computeSummary(app, await repo.listDocuments(app.id));
  if (!summary.complete) {
    throw new AppError(
      409,
      ErrorCode.APPLICATION_INCOMPLETE,
      'Data atau berkas wajib belum lengkap',
      summary.missing.map((m) => ({ field: `${m.section}.${m.field}`, code: FieldErrorCode.REQUIRED, message: m.message })),
    );
  }
  await assertNikAvailable(app.ownerNikHash, app.id);
  await assertSettlementAccount(app); // ONB-12

  const consentsJson = JSON.stringify({
    agreeTerms: true,
    agreeDataPrivacy: true,
    termsVersion: termsVersion ?? TERMS_VERSION_DEFAULT,
    privacyVersion: privacyVersion ?? PRIVACY_VERSION_DEFAULT,
    agreedAt: new Date().toISOString(),
  });
  const isResubmit = app.status === S.NEED_REVISION;
  const prefix = `REG-${toJakartaIso(new Date()).slice(0, 10).replaceAll('-', '')}-`;

  for (let attempt = 1; ; attempt += 1) {
    try {
      await withTransaction(async (conn) => {
        const locked = await repo.findApplicationById(app.id, conn, { forUpdate: true });
        if (locked.status !== app.status || locked.revisionOverdue) {
          throw invalidTransition('Status pengajuan berubah; muat ulang lalu coba lagi');
        }
        const applicationNumber = locked.applicationNumber ?? (await repo.nextApplicationNumber(prefix, conn));
        await repo.markSubmitted(app.id, { applicationNumber, consentsJson }, conn);
        await repo.insertStatusHistory(
          {
            id: randomUUID(),
            applicationId: app.id,
            status: S.SUBMITTED,
            note: isResubmit ? `Revisi dikirim ulang. ${REVIEW_ETA_NOTE}` : REVIEW_ETA_NOTE,
            actor: authUser.userId,
          },
          conn,
        );
      });
      break;
    } catch (err) {
      if (isUniqueViolation(err, 'UX_APPLICATIONS_NUMBER') && attempt < MAX_NUMBER_ATTEMPTS) continue;
      throw err;
    }
  }

  // Fire-and-forget: konfirmasi ke pemilik bahwa pengajuan terkirim (NOTIF-01).
  sendNotification(
    authUser.userId,
    NotificationType.APPLICATION_SUBMITTED,
    'Pengajuan Terkirim',
    isResubmit
      ? 'Revisi pengajuan Anda telah dikirim dan sedang menunggu verifikasi.'
      : 'Pengajuan merchant Anda telah dikirim dan sedang menunggu verifikasi.',
  ).catch(() => {});

  return loadApplicationView(await repo.findApplicationById(app.id));
};

// ---------------- Berkas ----------------

const safeFileName = (original, fallback) => {
  const base = [...path.basename(String(original ?? ''))]
    .filter((ch) => ch.charCodeAt(0) > 0x1f && ch.charCodeAt(0) !== 0x7f)
    .join('')
    .trim();
  return (base || fallback).slice(0, 255);
};

/** POST /onboarding/application/documents (ONB-03). Satu berkas per jenis; unggah ulang menggantikan. */
export const uploadMyDocument = async (authUser, { type, file }) => {
  if (!file) {
    throw AppError.validation([{ field: 'file', code: FieldErrorCode.REQUIRED, message: 'Berkas wajib diunggah' }]);
  }
  if (file.size > MAX_DOCUMENT_BYTES) throw new AppError(413, ErrorCode.FILE_TOO_LARGE, 'Ukuran berkas maksimal 5 MB');
  const sniffed = sniffDocumentType(file.buffer);
  if (!sniffed) throw new AppError(415, ErrorCode.UNSUPPORTED_FILE_TYPE, 'Tipe berkas harus JPG, PNG, atau PDF');

  const app = await getEditableApplication(authUser.userId, notRevisable);
  if (app.status === S.NEED_REVISION && !app.revisionFields.includes(documentPath(type))) {
    throw notRevisable('Berkas ini tidak ditandai untuk revisi (ONB-06)');
  }

  const id = randomUUID();
  const fileKey = `applications/${app.id}/${type}-${id}.${sniffed.ext}`;
  await putFile({ bucket: kycBucket(), key: fileKey, body: file.buffer, contentType: sniffed.contentType });

  let replaced;
  try {
    replaced = await withTransaction(async (conn) => {
      const previous = await repo.findDocumentsByType(app.id, type, conn);
      for (const doc of previous) await repo.deleteDocument(doc.id, conn);
      await repo.insertDocument(
        {
          id,
          applicationId: app.id,
          type,
          fileKey,
          fileName: safeFileName(file.originalname, `${type}.${sniffed.ext}`),
          contentType: sniffed.contentType,
          sizeBytes: file.size,
        },
        conn,
      );
      await repo.touchApplication(app.id, conn);
      return previous;
    });
  } catch (err) {
    await deleteFile({ bucket: kycBucket(), key: fileKey });
    throw err;
  }
  await Promise.all(replaced.map((d) => deleteFile({ bucket: kycBucket(), key: d.fileKey })));

  return toDocument(await repo.findDocument(app.id, id));
};

const findMyDocument = async (authUser, documentId) => {
  const app = await getLatestApplication(authUser.userId);
  const doc = app ? await repo.findDocument(app.id, documentId) : null;
  if (!doc) throw documentNotFound();
  return { app, doc };
};

/** DELETE /onboarding/application/documents/{documentId} — hanya DRAFT / berkas yang ditandai revisi. */
export const deleteMyDocument = async (authUser, documentId) => {
  const { app, doc } = await findMyDocument(authUser, documentId);
  const revisable =
    app.status === S.DRAFT ||
    (app.status === S.NEED_REVISION && app.revisionFields.includes(documentPath(doc.type)));
  if (!revisable) throw notRevisable();

  await withTransaction(async (conn) => {
    await repo.deleteDocument(doc.id, conn);
    await repo.touchApplication(app.id, conn);
  });
  await deleteFile({ bucket: kycBucket(), key: doc.fileKey });
};

/** GET /onboarding/application/documents/{documentId}/signed-url (ONB-11, BC-32). */
export const getMyDocumentUrl = async (authUser, documentId) => {
  const { doc } = await findMyDocument(authUser, documentId);
  return signedFileUrl({ bucket: kycBucket(), key: doc.fileKey });
};

/** Signed URL berkas untuk verifikator (dipakai modul backoffice). */
export const signedUrlForDocument = (doc) => signedFileUrl({ bucket: kycBucket(), key: doc.fileKey });

// ---------------- Pemeliharaan (job) ----------------

/** ONB-06: auto-REJECTED semua revisi yang lewat batas. Mengembalikan jumlah. */
export const expireOverdueRevisions = async () => {
  let count = 0;
  for (const id of await repo.findOverdueRevisionIds()) {
    if (await autoRejectOverdueRevision(id)) count += 1;
  }
  return count;
};

/** ONB-01: hapus draft yang tidak dilanjutkan 30 hari beserta berkasnya. Mengembalikan jumlah. */
export const purgeExpiredDrafts = async () => {
  let count = 0;
  for (const id of await repo.findExpiredDraftIds()) {
    const files = await withTransaction(async (conn) => {
      const app = await repo.findApplicationById(id, conn, { forUpdate: true });
      if (app?.status !== S.DRAFT || new Date(app.draftExpiresAt) > new Date()) return null;
      const docs = await repo.listDocuments(id, conn);
      await repo.deleteDocumentsOfApplication(id, conn);
      await repo.deleteDraftHistory(id, conn);
      await repo.deleteDraftCascade(id, conn);
      return docs.map((d) => d.fileKey);
    });
    if (files) {
      count += 1;
      await Promise.all(files.map((key) => deleteFile({ bucket: kycBucket(), key })));
    }
  }
  return count;
};
