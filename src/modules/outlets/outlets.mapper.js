import { toJakartaIso } from '../../utils/datetime.js';
import { maskEncrypted } from '../../utils/sensitive.js';

// Mapper outlet (components.schemas.Outlet*, PRD v2.2 §3.15). Rekening selalu termasking (BC-32/46).

const iso = (v) => (v ? toJakartaIso(v) : null);

const toSettlementAccount = (o) =>
  o.settlementAccountId
    ? {
        id: o.settlementAccountId,
        accountNumberMasked: o.settlementAccountEnc ? maskEncrypted(o.settlementAccountEnc) : null,
        holderName: o.settlementAccountHolder,
        status: o.settlementAccountStatus,
      }
    : null;

/** components.schemas.OutletListItem */
export const toOutletListItem = (o) => ({
  id: o.id,
  code: o.code,
  name: o.name,
  displayNameQris: o.displayNameQris,
  address: o.address,
  cityCode: o.cityCode,
  cityName: o.cityName ?? null,
  nmid: o.nmid,
  status: o.status,
  isPrimary: o.isPrimary,
  settlementAccount: toSettlementAccount(o),
  cashierCount: o.cashierCount,
  createdAt: iso(o.createdAt),
});

const toOutletCashier = (c) => ({
  id: c.id,
  name: c.name,
  username: c.username,
  active: c.active,
  lastLoginAt: iso(c.lastLoginAt),
});

/** components.schemas.Outlet — detail + lokasi, QRIS statis, kasir. */
export const toOutlet = (o, cashiers) => ({
  ...toOutletListItem(o),
  location: { lat: o.latitude, lng: o.longitude },
  cityQrisLabel: o.cityQrisLabel ?? null,
  qrString: o.qrString ?? null,
  cashiers: cashiers.map(toOutletCashier),
  version: o.version,
  updatedAt: iso(o.updatedAt),
});

/** components.schemas.OutletChangeHistoryItem */
export const toOutletChangeHistoryItem = (h) => ({
  id: h.id,
  changeType: h.changeType,
  before: h.beforeJson ? JSON.parse(h.beforeJson) : null,
  after: h.afterJson ? JSON.parse(h.afterJson) : null,
  actorName: h.actorName ?? null,
  otpVerifiedAt: iso(h.otpVerifiedAt),
  createdAt: iso(h.createdAt),
});

/** "budi@contoh.id" → "bu***@contoh.id" (emailMasked pada OutletChangePending, NOTIF-07). */
export const maskEmail = (email) => {
  const [local = '', domain = ''] = String(email ?? '').split('@');
  if (!domain) return email ?? '';
  const head = local.slice(0, 2);
  return `${head}${'*'.repeat(Math.max(1, local.length - head.length))}@${domain}`;
};

/** components.schemas.EligibleSettlementAccount — saldo disembunyikan (OUT-05). */
export const toEligibleSettlementAccount = (a, usedByOutlets) => ({
  id: a.id,
  accountNumberMasked: a.accountNoEnc ? maskEncrypted(a.accountNoEnc) : null,
  holderName: a.holderName,
  usedByOutlets,
});
