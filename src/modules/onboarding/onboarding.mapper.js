import { toJakartaIso } from '../../utils/datetime.js';
import { maskEncrypted } from '../../utils/sensitive.js';
import { SYSTEM_ACTOR } from './onboarding.constants.js';

// Baris repository → bentuk respons kontrak. NIK & rekening SELALU termasking (BC-32).
// Field yang belum diisi pada draft tidak dikirim (properti opsional di kontrak); field nullable dikirim null.

const iso = (v) => (v ? toJakartaIso(v) : null);
const opt = (v) => (v == null ? undefined : v);

/** components.schemas.ApplicationDocument */
export const toDocument = (d) => ({
  id: d.id,
  type: d.type,
  fileName: d.fileName,
  contentType: d.contentType,
  sizeBytes: d.sizeBytes,
  uploadedAt: iso(d.uploadedAt),
  reviewStatus: d.reviewStatus,
  reviewNote: d.reviewNote ?? null,
});

/** components.schemas.ApplicationStatusEvent — actor: SYSTEM atau peran pelaku (tanpa membocorkan id). */
const toStatusEvent = (h) => ({
  status: h.status,
  at: iso(h.at),
  note: h.note ?? null,
  actor: h.actor === SYSTEM_ACTOR ? SYSTEM_ACTOR : (h.actorRole ?? null),
});

const toConsents = (c) => ({
  agreeTerms: c?.agreeTerms ?? false,
  agreeDataPrivacy: c?.agreeDataPrivacy ?? false,
  termsVersion: c?.termsVersion ?? null,
  privacyVersion: c?.privacyVersion ?? null,
  agreedAt: iso(c?.agreedAt),
});

/** components.schemas.Application */
export const toApplication = (app, { documents = [], history = [] } = {}) => ({
  id: app.id,
  status: app.status,
  applicationNumber: app.applicationNumber ?? null,
  owner: {
    name: opt(app.ownerName),
    nik: opt(maskEncrypted(app.ownerNikEnc)),
    address: opt(app.ownerAddress),
  },
  business: {
    businessName: opt(app.businessName),
    displayNameQris: opt(app.displayNameQris),
    businessType: opt(app.businessTypeCode),
    city: opt(app.cityCode),
    address: opt(app.businessAddress),
    location: app.locationLat == null || app.locationLng == null ? undefined : { lat: app.locationLat, lng: app.locationLng },
    monthlyTurnover: opt(app.monthlyTurnover),
    npwp: app.npwp ?? null,
    nib: app.nib ?? null,
  },
  bankAccount: {
    accountNumber: opt(maskEncrypted(app.bankAccountEnc)),
    accountHolderName: opt(app.accountHolderName),
  },
  documents: documents.map(toDocument),
  consents: toConsents(app.consents),
  statusHistory: history.map(toStatusEvent),
  revisionFields: app.revisionFields ?? [],
  revisionDeadline: iso(app.revisionDeadline),
  draftExpiresAt: iso(app.draftExpiresAt),
  submittedAt: iso(app.submittedAt),
  decidedAt: iso(app.decidedAt),
  createdAt: iso(app.createdAt),
  updatedAt: iso(app.updatedAt),
});

/** components.schemas.ApplicationListItem — lockedBy = id verifikator pengunci. */
export const toApplicationListItem = (app) => ({
  id: app.id,
  applicationNumber: app.applicationNumber ?? null,
  status: app.status,
  ownerName: opt(app.ownerName),
  businessName: opt(app.businessName),
  submittedAt: iso(app.submittedAt),
  lockedBy: app.lockedBy ?? null,
  revisionDeadline: iso(app.revisionDeadline),
});
