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
export const PaymentStatus = values('PENDING', 'SUCCESS', 'EXPIRED', 'CANCELLED', 'NEEDS_REVIEW');
export const StockMovementType = values('IN', 'SALE', 'ADJUSTMENT', 'RELEASE', 'REFUND');
export const OtpPurpose = values('REGISTRATION', 'PASSWORD_RESET');
export const NotificationType = values(
  'APPLICATION_SUBMITTED',
  'APPLICATION_IN_REVIEW',
  'APPLICATION_NEED_REVISION',
  'APPLICATION_APPROVED',
  'APPLICATION_REJECTED',
  'PAYMENT_RECEIVED',
  'LOW_STOCK',
  'SETTLEMENT_SUCCESS',
);
export const SettlementStatus = values('SUCCESS', 'FAILED');
export const SimAccountStatus = values('ACTIVE', 'INACTIVE');
export const SimMutationType = values('OPENING_BALANCE', 'SETTLEMENT');
export const BankAccountCheckStatus = values('VALID', 'NOT_FOUND', 'ALREADY_LINKED');

export const ROLE_GROUPS = Object.freeze({
  MERCHANT: [Role.OWNER, Role.CASHIER],
  BACKOFFICE: [Role.VERIFIER, Role.SUPER_ADMIN],
});
