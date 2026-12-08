import { ApplicationStatus as S, DocumentType } from '../../constants/enums.js';

// Aturan domain onboarding (ONB-01..11, BC-06..11). Murni (tanpa I/O) agar mudah diuji unit.

export const DRAFT_TTL_DAYS = 30; // ONB-01: draft tak dilanjut 30 hari dihapus
export const RESUBMIT_COOLDOWN_DAYS = 30; // ONB-10 / BC-08: ajukan ulang 30 hari setelah ditolak
export const DEFAULT_REVISION_DAYS = 14; // ONB-06
export const MAX_REVISION_DAYS = 30;
export const MAX_DOCUMENT_BYTES = 5 * 1024 * 1024; // ONB-03
export const REVIEW_ETA_NOTE = 'Biasanya ditinjau dalam 1–2 hari kerja'; // ONB-05
export const REVISION_EXPIRED_NOTE = 'Batas waktu revisi terlewati'; // ONB-06
export const TERMS_VERSION_DEFAULT = 'v1';
export const PRIVACY_VERSION_DEFAULT = 'v1';
export const SYSTEM_ACTOR = 'SYSTEM';

/**
 * Bracket omzet per bulan → skala usaha untuk tarif MDR (QR-08). ASUMSI mengikuti batas PP 7/2021
 * (omzet tahunan mikro ≤ Rp2 M, kecil ≤ Rp15 M, menengah ≤ Rp50 M) dibagi 12.
 */
export const TURNOVER_BRACKETS = Object.freeze({
  UP_TO_5JT: 'MIKRO',
  '5JT_TO_50JT': 'MIKRO',
  '50JT_TO_167JT': 'MIKRO',
  '167JT_TO_1250JT': 'KECIL',
  '1250JT_TO_4170JT': 'MENENGAH',
});

/**
 * Field data pengajuan: path kontrak (dipakai di revisionFields & ringkasan) → kolom.
 * `required` = wajib sebelum submit (ONB-04/09).
 */
export const APPLICATION_FIELDS = Object.freeze({
  'owner.name': { required: true, label: 'Nama sesuai KTP' },
  'owner.nik': { required: true, label: 'NIK' },
  'owner.address': { required: true, label: 'Alamat pemilik' },
  'business.businessName': { required: true, label: 'Nama usaha' },
  'business.displayNameQris': { required: true, label: 'Nama tampilan QRIS' },
  'business.businessType': { required: true, label: 'Jenis usaha' },
  'business.city': { required: true, label: 'Kota/kabupaten usaha' },
  'business.address': { required: true, label: 'Alamat usaha' },
  'business.location': { required: true, label: 'Titik lokasi usaha' },
  'business.monthlyTurnover': { required: true, label: 'Omzet per bulan' },
  'business.npwp': { required: false, label: 'NPWP' },
  'business.nib': { required: false, label: 'NIB' },
  'bankAccount.accountNumber': { required: true, label: 'Nomor rekening BNI' },
  'bankAccount.accountHolderName': { required: true, label: 'Nama pemilik rekening' },
});

export const documentPath = (type) => `documents.${type}`;

/** Semua nilai sah untuk revisionFields (ONB-06): field data + `documents.<TYPE>`. */
export const REVISABLE_PATHS = Object.freeze([
  ...Object.keys(APPLICATION_FIELDS),
  ...Object.values(DocumentType).map(documentPath),
]);

/** Berkas wajib (ONB-03): KTP, selfie, tampak depan, produk; NPWP/NIB hanya bila nomornya diisi. */
export const requiredDocumentTypes = ({ npwp, nib }) => [
  DocumentType.KTP,
  DocumentType.SELFIE_KTP,
  DocumentType.STORE_FRONT,
  DocumentType.PRODUCT_PHOTO,
  ...(npwp ? [DocumentType.NPWP] : []),
  ...(nib ? [DocumentType.NIB] : []),
];

/** BC-06: transisi status pengajuan yang sah. APPROVED & REJECTED final. */
const TRANSITIONS = Object.freeze({
  [S.DRAFT]: [S.SUBMITTED],
  [S.SUBMITTED]: [S.IN_REVIEW],
  [S.IN_REVIEW]: [S.APPROVED, S.NEED_REVISION, S.REJECTED],
  [S.NEED_REVISION]: [S.SUBMITTED, S.REJECTED],
  [S.APPROVED]: [],
  [S.REJECTED]: [],
});

export const canTransition = (from, to) => TRANSITIONS[from]?.includes(to) ?? false;

/** Status yang dihitung "pengajuan berjalan" untuk satu NIK (BC-08/ONB-07). */
export const NIK_BLOCKING_STATUSES = Object.freeze([S.SUBMITTED, S.IN_REVIEW, S.NEED_REVISION, S.APPROVED]);

/** Hanya angka, huruf, spasi, titik, koma, tanda hubung; ≤25 (ONB-02, QR-01 tag 59). */
export const DISPLAY_NAME_QRIS_REGEX = /^[A-Za-z0-9 .,-]{1,25}$/;

/** Normalisasi nama untuk mencocokkan nama rekening dengan nama KTP (BC-03). */
export const normalizeName = (name) =>
  String(name ?? '')
    .trim()
    .replace(/\s+/g, ' ')
    .toUpperCase();

/** Kenali tipe berkas dari magic bytes (jangan percaya Content-Type klien). */
export const sniffDocumentType = (buf) => {
  if (!buf || buf.length < 4) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { contentType: 'image/jpeg', ext: 'jpg' };
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return { contentType: 'image/png', ext: 'png' };
  if (buf.subarray(0, 5).toString('latin1') === '%PDF-') return { contentType: 'application/pdf', ext: 'pdf' };
  return null;
};
