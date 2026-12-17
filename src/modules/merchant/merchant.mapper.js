import { toJakartaIso } from '../../utils/datetime.js';
import { maskEncrypted } from '../../utils/sensitive.js';

const iso = (v) => (v ? toJakartaIso(v) : null);

/** components.schemas.OutletSummary — ringkasan outlet di profil merchant (WEB-05 v2.2). */
const toOutletSummary = (o) => ({
  id: o.id,
  code: o.code,
  name: o.name,
  nmid: o.nmid,
  status: o.status,
  isPrimary: o.isPrimary,
  settlementAccount: o.settlementAccountId
    ? {
        id: o.settlementAccountId,
        accountNumberMasked: o.settlementAccountEnc ? maskEncrypted(o.settlementAccountEnc) : null,
        holderName: o.settlementAccountHolder,
        status: o.settlementAccountStatus,
      }
    : null,
});

/**
 * components.schemas.Merchant — rekening selalu termasking (BC-32).
 * `outlets` = baris outlets.repository#listByMerchant. Bila ada, `nmid`/`bankAccountMasked`/`accountHolderName`
 * (deprecated M9) diambil dari outlet utama agar tetap benar setelah OWNER mengganti rekening outlet (OUT-05);
 * kolom lama di `merchants` hanya dipakai untuk merchant yang belum di-backfill.
 */
export const toMerchant = (m, outlets) => {
  const primary = outlets?.find((o) => o.isPrimary);
  return {
    id: m.id,
    status: m.status,
    businessName: m.businessName,
    displayNameQris: m.displayNameQris,
    merchantCode: m.merchantCode,
    mid: m.mid,
    nmid: primary?.nmid ?? m.nmid,
    mcc: m.mcc,
    bankAccountMasked: primary?.settlementAccountEnc
      ? maskEncrypted(primary.settlementAccountEnc)
      : maskEncrypted(m.bankAccountEnc),
    accountHolderName: primary?.settlementAccountHolder ?? m.accountHolderName,
    city: m.cityName ?? m.cityCode,
    posActive: m.posActive,
    createdAt: iso(m.createdAt),
    activatedAt: iso(m.activatedAt),
    ...(outlets && { outlets: outlets.map(toOutletSummary) }),
  };
};

/** components.schemas.MerchantListItem */
export const toMerchantListItem = (m) => ({
  id: m.id,
  merchantCode: m.merchantCode,
  businessName: m.businessName,
  status: m.status,
  posActive: m.posActive,
  createdAt: iso(m.createdAt),
});
