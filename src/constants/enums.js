// Nilai enum sesuai components.schemas di docs/openapi.yaml.
const values = (...v) => Object.freeze(Object.fromEntries(v.map((x) => [x, x])));

export const Role = values('OWNER', 'CASHIER', 'VERIFIER', 'SUPER_ADMIN', 'NASABAH');
export const ApplicationStatus = values('DRAFT', 'SUBMITTED', 'IN_REVIEW', 'NEED_REVISION', 'APPROVED', 'REJECTED');
export const DocumentType = values('KTP', 'SELFIE_KTP', 'NPWP', 'NIB', 'STORE_FRONT', 'PRODUCT_PHOTO');
export const DocumentReviewStatus = values('PENDING', 'VALID', 'INVALID');
export const MerchantStatus = values('ACTIVE', 'SUSPENDED');
export const OrderStatus = values('PENDING', 'PAID', 'EXPIRED', 'CANCELLED', 'REFUNDED');
export const OrderSource = values('POS');
export const PaymentSource = values('STATIC_QRIS', 'TERIMA_PEMBAYARAN', 'POS');
export const PaymentMethod = values('CASH', 'QRIS');
export const PaymentStatus = values('PENDING', 'SUCCESS', 'EXPIRED', 'CANCELLED', 'NEEDS_REVIEW', 'FAILED');
// Sebab pembayaran NEEDS_REVIEW (QR-03/13/14, BC-16).
export const PaymentReviewReason = values('LATE', 'AMOUNT_MISMATCH', 'DOUBLE_PAYMENT');
// Mode QRIS: MPM (merchant menampilkan QR) atau CPM (merchant memindai QR pelanggan, QR-16).
export const QrMode = values('MPM', 'CPM');
export const StockMovementType = values('IN', 'SALE', 'ADJUSTMENT', 'RELEASE', 'REFUND');
export const ProductType = values('SINGLE', 'BUNDLE');
// Jenis baris order_items (internal; API hanya menampilkan SINGLE/BUNDLE, COMPONENT bersarang di paketnya).
export const OrderItemType = values('SINGLE', 'BUNDLE', 'COMPONENT');
export const OtpPurpose = values('REGISTRATION', 'PASSWORD_RESET');
// OUTLET_CHANGE sengaja TIDAK masuk OtpPurpose publik (dipakai validasi /auth/otp/*):
// OTP perubahan outlet (OUT-07) terikat changeId & hanya diverifikasi di /outlets/changes/{changeId}/confirm.
export const OtpPurposeInternal = values('OUTLET_CHANGE');
export const NotificationType = values(
  'APPLICATION_SUBMITTED',
  'APPLICATION_IN_REVIEW',
  'APPLICATION_NEED_REVISION',
  'APPLICATION_APPROVED',
  'APPLICATION_REJECTED',
  'PAYMENT_RECEIVED',
  'PAYMENT_NEEDS_REVIEW',
  'LOW_STOCK',
  'SETTLEMENT_SUCCESS',
  'OUTLET_CHANGED',
);
export const OutletStatus = values('ACTIVE', 'INACTIVE');
export const OutletChangeType = values('CREATE', 'UPDATE', 'CHANGE_ACCOUNT', 'DEACTIVATE', 'ACTIVATE');
export const SettlementStatus = values('SUCCESS', 'FAILED');
export const SimAccountStatus = values('ACTIVE', 'INACTIVE');
export const SimMutationType = values('OPENING_BALANCE', 'SETTLEMENT');
export const BankAccountCheckStatus = values('VALID', 'NOT_FOUND', 'ALREADY_LINKED');

export const ROLE_GROUPS = Object.freeze({
  MERCHANT: [Role.OWNER, Role.CASHIER],
  BACKOFFICE: [Role.VERIFIER, Role.SUPER_ADMIN],
});
