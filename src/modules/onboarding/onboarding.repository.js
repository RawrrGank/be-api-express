import { query } from '../../lib/oracle.js';
import { exec, isoUtc, NOW_UTC, utcParam } from '../../utils/sql.js';
import { DRAFT_TTL_DAYS, NIK_BLOCKING_STATUSES, RESUBMIT_COOLDOWN_DAYS } from './onboarding.constants.js';

/**
 * Akses data pengajuan: APPLICATIONS, APPLICATION_STATUS_HISTORY (append-only, BC-33),
 * APPLICATION_DOCUMENTS, dan baca REF_BUSINESS_TYPES / REF_CITIES.
 * Tanpa aturan bisnis & tanpa AppError. Fungsi tulis menerima `conn` (transaksi) opsional.
 */

const DRAFT_EXPIRY = `${NOW_UTC} + NUMTODSINTERVAL(${DRAFT_TTL_DAYS}, 'DAY')`;

const APP_COLUMNS = `
  a.id, a.owner_user_id, a.status, a.application_number,
  a.owner_name, a.owner_nik_enc, a.owner_nik_hash, a.owner_address,
  a.business_name, a.display_name_qris, a.business_type_code, a.city_code, a.business_address,
  a.location_lat, a.location_lng, a.monthly_turnover, a.npwp, a.nib,
  a.bank_account_enc, a.account_holder_name, a.consents_json, a.revision_fields_json, a.locked_by,
  ${isoUtc('a.revision_deadline')} AS revision_deadline,
  ${isoUtc('a.draft_expires_at')} AS draft_expires_at,
  ${isoUtc('a.submitted_at')} AS submitted_at,
  ${isoUtc('a.decided_at')} AS decided_at,
  ${isoUtc('a.created_at')} AS created_at,
  ${isoUtc('a.updated_at')} AS updated_at,
  CASE WHEN a.status = 'NEED_REVISION' AND a.revision_deadline <= ${NOW_UTC} THEN 1 ELSE 0 END AS revision_overdue,
  ${isoUtc(`a.decided_at + NUMTODSINTERVAL(${RESUBMIT_COOLDOWN_DAYS}, 'DAY')`)} AS resubmit_available_at,
  CASE WHEN a.status = 'REJECTED' AND a.decided_at + NUMTODSINTERVAL(${RESUBMIT_COOLDOWN_DAYS}, 'DAY') > ${NOW_UTC}
       THEN 1 ELSE 0 END AS in_resubmit_cooldown`;

const parseJson = (raw, fallback) => {
  if (raw == null) return fallback;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
};

const toApplication = (r) =>
  r && {
    id: r.ID,
    ownerUserId: r.OWNER_USER_ID,
    status: r.STATUS,
    applicationNumber: r.APPLICATION_NUMBER,
    ownerName: r.OWNER_NAME,
    ownerNikEnc: r.OWNER_NIK_ENC,
    ownerNikHash: r.OWNER_NIK_HASH,
    ownerAddress: r.OWNER_ADDRESS,
    businessName: r.BUSINESS_NAME,
    displayNameQris: r.DISPLAY_NAME_QRIS,
    businessTypeCode: r.BUSINESS_TYPE_CODE,
    cityCode: r.CITY_CODE,
    businessAddress: r.BUSINESS_ADDRESS,
    locationLat: r.LOCATION_LAT,
    locationLng: r.LOCATION_LNG,
    monthlyTurnover: r.MONTHLY_TURNOVER,
    npwp: r.NPWP,
    nib: r.NIB,
    bankAccountEnc: r.BANK_ACCOUNT_ENC,
    accountHolderName: r.ACCOUNT_HOLDER_NAME,
    consents: parseJson(r.CONSENTS_JSON, null),
    revisionFields: parseJson(r.REVISION_FIELDS_JSON, []),
    lockedBy: r.LOCKED_BY,
    revisionDeadline: r.REVISION_DEADLINE,
    draftExpiresAt: r.DRAFT_EXPIRES_AT,
    submittedAt: r.SUBMITTED_AT,
    decidedAt: r.DECIDED_AT,
    createdAt: r.CREATED_AT,
    updatedAt: r.UPDATED_AT,
    revisionOverdue: r.REVISION_OVERDUE === 1,
    inResubmitCooldown: r.IN_RESUBMIT_COOLDOWN === 1,
    resubmitAvailableAt: r.RESUBMIT_AVAILABLE_AT,
  };

// ---------------- Applications ----------------

export const findApplicationById = async (id, conn, { forUpdate = false } = {}) => {
  const { rows } = await exec(
    conn,
    `SELECT ${APP_COLUMNS} FROM applications a WHERE a.id = :id${forUpdate ? ' FOR UPDATE OF a.status' : ''}`,
    { id },
  );
  return toApplication(rows[0]) ?? null;
};

/** Pengajuan terbaru milik OWNER (BC-01: satu pemilik satu pengajuan berjalan). */
export const findLatestApplicationIdByOwner = async (ownerUserId, conn) => {
  const { rows } = await exec(
    conn,
    `SELECT id FROM applications WHERE owner_user_id = :ownerUserId
     ORDER BY created_at DESC FETCH FIRST 1 ROWS ONLY`,
    { ownerUserId },
  );
  return rows[0]?.ID ?? null;
};

export const insertDraft = async ({ id, ownerUserId }, conn) => {
  await exec(
    conn,
    `INSERT INTO applications (id, owner_user_id, status, draft_expires_at)
     VALUES (:id, :ownerUserId, 'DRAFT', ${DRAFT_EXPIRY})`,
    { id, ownerUserId },
  );
};

// Kolom yang boleh diubah lewat updateApplicationData (whitelist; nama kolom tidak pernah dari input).
const DATA_COLUMNS = new Set([
  'owner_name', 'owner_nik_enc', 'owner_nik_hash', 'owner_address',
  'business_name', 'display_name_qris', 'business_type_code', 'city_code', 'business_address',
  'location_lat', 'location_lng', 'monthly_turnover', 'npwp', 'nib',
  'bank_account_enc', 'account_holder_name',
]);

/** Perbarui data draft/revisi. `columns` = { kolom_db: nilai }. Draft diperpanjang 30 hari (ONB-01). */
export const updateApplicationData = async (id, columns, conn) => {
  const entries = Object.entries(columns).filter(([col]) => DATA_COLUMNS.has(col));
  const sets = entries.map(([col], i) => `${col} = :v${i}`);
  const binds = Object.fromEntries(entries.map(([, value], i) => [`v${i}`, value]));
  await exec(
    conn,
    `UPDATE applications SET ${[...sets, `updated_at = ${NOW_UTC}`].join(', ')},
       draft_expires_at = CASE WHEN status = 'DRAFT' THEN ${DRAFT_EXPIRY} ELSE draft_expires_at END
     WHERE id = :id`,
    { ...binds, id },
  );
};

export const touchApplication = async (id, conn) => {
  await exec(
    conn,
    `UPDATE applications SET updated_at = ${NOW_UTC},
       draft_expires_at = CASE WHEN status = 'DRAFT' THEN ${DRAFT_EXPIRY} ELSE draft_expires_at END
     WHERE id = :id`,
    { id },
  );
};

/** Nomor urut berikutnya untuk prefix harian REG-YYYYMMDD- (unik dijaga index; ONB-04). */
export const nextApplicationNumber = async (prefix, conn) => {
  const { rows } = await exec(
    conn,
    `SELECT NVL(MAX(TO_NUMBER(SUBSTR(application_number, :seqStart))), 0) + 1 AS next
     FROM applications WHERE application_number LIKE :pattern`,
    { seqStart: prefix.length + 1, pattern: `${prefix}%` },
  );
  return `${prefix}${String(rows[0].NEXT).padStart(4, '0')}`;
};

export const markSubmitted = async (id, { applicationNumber, consentsJson }, conn) => {
  await exec(
    conn,
    `UPDATE applications SET status = 'SUBMITTED', application_number = :applicationNumber,
       consents_json = :consentsJson, submitted_at = ${NOW_UTC}, updated_at = ${NOW_UTC},
       revision_fields_json = NULL, revision_deadline = NULL, draft_expires_at = NULL, locked_by = NULL
     WHERE id = :id`,
    { id, applicationNumber, consentsJson },
  );
};

/** Klaim atomik SUBMITTED → IN_REVIEW. true bila berhasil. */
export const claimApplication = async (id, verifierId, conn) => {
  const { rowsAffected } = await exec(
    conn,
    `UPDATE applications SET status = 'IN_REVIEW', locked_by = :verifierId, updated_at = ${NOW_UTC}
     WHERE id = :id AND status = 'SUBMITTED'`,
    { id, verifierId },
  );
  return rowsAffected === 1;
};

export const markNeedRevision = async (id, { revisionFieldsJson, days }, conn) => {
  await exec(
    conn,
    `UPDATE applications SET status = 'NEED_REVISION', revision_fields_json = :revisionFieldsJson,
       revision_deadline = ${NOW_UTC} + NUMTODSINTERVAL(:days, 'DAY'), locked_by = NULL, updated_at = ${NOW_UTC}
     WHERE id = :id`,
    { id, revisionFieldsJson, days },
  );
};

/** Keputusan final APPROVED / REJECTED (BC-06). */
export const markDecided = async (id, status, conn) => {
  await exec(
    conn,
    `UPDATE applications SET status = :status, decided_at = ${NOW_UTC}, locked_by = NULL,
       revision_deadline = NULL, updated_at = ${NOW_UTC}
     WHERE id = :id`,
    { id, status },
  );
};

/** Auto-REJECTED bila revisi lewat batas (ONB-06). Kondisional agar aman dipanggil paralel. */
export const rejectIfRevisionOverdue = async (id, conn) => {
  const { rowsAffected } = await exec(
    conn,
    `UPDATE applications SET status = 'REJECTED', decided_at = ${NOW_UTC}, revision_deadline = NULL,
       updated_at = ${NOW_UTC}
     WHERE id = :id AND status = 'NEED_REVISION' AND revision_deadline <= ${NOW_UTC}`,
    { id },
  );
  return rowsAffected === 1;
};

/**
 * Apakah NIK sudah dipakai pengajuan lain yang berjalan / disetujui, atau ditolak < 30 hari (BC-08, ONB-07).
 */
export const existsBlockingNik = async (nikHash, excludeApplicationId) => {
  const statuses = NIK_BLOCKING_STATUSES.map((s) => `'${s}'`).join(',');
  const { rows } = await query(
    `SELECT COUNT(*) AS n FROM applications
     WHERE owner_nik_hash = :nikHash AND id <> :excludeId
       AND (status IN (${statuses})
            OR (status = 'REJECTED'
                AND decided_at + NUMTODSINTERVAL(${RESUBMIT_COOLDOWN_DAYS}, 'DAY') > ${NOW_UTC}))`,
    { nikHash, excludeId: excludeApplicationId ?? '-' },
  );
  return rows[0].N > 0;
};

/** Daftar pengajuan untuk verifikator (tanpa DRAFT). */
export const listApplications = async ({ status, fromIso, toIso, offset, limit }) => {
  const where = ["a.status <> 'DRAFT'"];
  const binds = {};
  if (status) {
    where.push('a.status = :status');
    binds.status = status;
  }
  if (fromIso) {
    where.push(`a.submitted_at >= ${utcParam('fromIso')}`);
    binds.fromIso = fromIso;
  }
  if (toIso) {
    where.push(`a.submitted_at < ${utcParam('toIso')}`);
    binds.toIso = toIso;
  }
  const whereSql = where.join(' AND ');
  const [{ rows }, count] = await Promise.all([
    query(
      `SELECT ${APP_COLUMNS} FROM applications a WHERE ${whereSql}
       ORDER BY a.submitted_at ASC NULLS LAST, a.created_at ASC
       OFFSET :offset ROWS FETCH NEXT :limit ROWS ONLY`,
      { ...binds, offset, limit },
    ),
    query(`SELECT COUNT(*) AS n FROM applications a WHERE ${whereSql}`, binds),
  ]);
  return { items: rows.map(toApplication), total: count.rows[0].N };
};

/** Pengajuan NEED_REVISION yang lewat batas (job ONB-06). */
export const findOverdueRevisionIds = async () => {
  const { rows } = await query(
    `SELECT id FROM applications WHERE status = 'NEED_REVISION' AND revision_deadline <= ${NOW_UTC}`,
  );
  return rows.map((r) => r.ID);
};

/** Draft yang tidak dilanjutkan 30 hari (job ONB-01). */
export const findExpiredDraftIds = async () => {
  const { rows } = await query(
    `SELECT id FROM applications WHERE status = 'DRAFT' AND draft_expires_at <= ${NOW_UTC}`,
  );
  return rows.map((r) => r.ID);
};

/** Hapus draft beserta berkas & riwayatnya (hanya untuk DRAFT kedaluwarsa, ONB-01). */
export const deleteDraftCascade = async (id, conn) => {
  const { rowsAffected } = await exec(
    conn,
    `DELETE FROM applications WHERE id = :id AND status = 'DRAFT' AND draft_expires_at <= ${NOW_UTC}`,
    { id },
  );
  return rowsAffected === 1;
};

// ---------------- Status history (append-only) ----------------

export const insertStatusHistory = async ({ id, applicationId, status, note = null, actor }, conn) => {
  await exec(
    conn,
    `INSERT INTO application_status_history (id, application_id, status, note, actor)
     VALUES (:id, :applicationId, :status, :note, :actor)`,
    { id, applicationId, status, note, actor },
  );
};

export const listStatusHistory = async (applicationId) => {
  const { rows } = await query(
    `SELECT h.status, h.note, h.actor, u.role AS actor_role, ${isoUtc('h.changed_at')} AS changed_at
     FROM application_status_history h LEFT JOIN users u ON u.id = h.actor
     WHERE h.application_id = :applicationId ORDER BY h.changed_at ASC, h.id ASC`,
    { applicationId },
  );
  return rows.map((r) => ({
    status: r.STATUS,
    note: r.NOTE,
    actor: r.ACTOR,
    actorRole: r.ACTOR_ROLE,
    at: r.CHANGED_AT,
  }));
};

/** Hapus riwayat hanya untuk draft yang dibuang (ONB-01) — bukan pengajuan yang pernah dikirim. */
export const deleteDraftHistory = async (applicationId, conn) => {
  await exec(
    conn,
    `DELETE FROM application_status_history h WHERE h.application_id = :applicationId
       AND EXISTS (SELECT 1 FROM applications a WHERE a.id = h.application_id AND a.status = 'DRAFT')`,
    { applicationId },
  );
};

// ---------------- Documents ----------------

const DOC_COLUMNS = `d.id, d.application_id, d.doc_type, d.file_key, d.file_name, d.content_type, d.size_bytes,
  d.review_status, d.review_note, ${isoUtc('d.uploaded_at')} AS uploaded_at`;

const toDocument = (r) =>
  r && {
    id: r.ID,
    applicationId: r.APPLICATION_ID,
    type: r.DOC_TYPE,
    fileKey: r.FILE_KEY,
    fileName: r.FILE_NAME,
    contentType: r.CONTENT_TYPE,
    sizeBytes: r.SIZE_BYTES,
    reviewStatus: r.REVIEW_STATUS,
    reviewNote: r.REVIEW_NOTE,
    uploadedAt: r.UPLOADED_AT,
  };

export const listDocuments = async (applicationId, conn) => {
  const { rows } = await exec(
    conn,
    `SELECT ${DOC_COLUMNS} FROM application_documents d WHERE d.application_id = :applicationId
     ORDER BY d.uploaded_at ASC`,
    { applicationId },
  );
  return rows.map(toDocument);
};

export const findDocument = async (applicationId, documentId, conn) => {
  const { rows } = await exec(
    conn,
    `SELECT ${DOC_COLUMNS} FROM application_documents d WHERE d.application_id = :applicationId AND d.id = :documentId`,
    { applicationId, documentId },
  );
  return toDocument(rows[0]) ?? null;
};

export const findDocumentsByType = async (applicationId, type, conn) => {
  const { rows } = await exec(
    conn,
    `SELECT ${DOC_COLUMNS} FROM application_documents d WHERE d.application_id = :applicationId AND d.doc_type = :type`,
    { applicationId, type },
  );
  return rows.map(toDocument);
};

export const insertDocument = async ({ id, applicationId, type, fileKey, fileName, contentType, sizeBytes }, conn) => {
  await exec(
    conn,
    `INSERT INTO application_documents (id, application_id, doc_type, file_key, file_name, content_type, size_bytes)
     VALUES (:id, :applicationId, :type, :fileKey, :fileName, :contentType, :sizeBytes)`,
    { id, applicationId, type, fileKey, fileName, contentType, sizeBytes },
  );
};

export const deleteDocument = async (id, conn) => {
  await exec(conn, 'DELETE FROM application_documents WHERE id = :id', { id });
};

export const deleteDocumentsOfApplication = async (applicationId, conn) => {
  await exec(conn, 'DELETE FROM application_documents WHERE application_id = :applicationId', { applicationId });
};

export const updateDocumentReview = async (id, { reviewStatus, reviewNote }, conn) => {
  await exec(
    conn,
    'UPDATE application_documents SET review_status = :reviewStatus, review_note = :reviewNote WHERE id = :id',
    { id, reviewStatus, reviewNote },
  );
};

// ---------------- Reference (baca) ----------------

export const findBusinessType = async (code, conn) => {
  const { rows } = await exec(conn, 'SELECT code, name, mcc FROM ref_business_types WHERE code = :code', { code });
  return rows[0] ? { code: rows[0].CODE, name: rows[0].NAME, mcc: rows[0].MCC } : null;
};

export const findCity = async (code, conn) => {
  const { rows } = await exec(conn, 'SELECT code, name, qris_label FROM ref_cities WHERE code = :code', { code });
  return rows[0] ? { code: rows[0].CODE, name: rows[0].NAME, qrisLabel: rows[0].QRIS_LABEL } : null;
};
