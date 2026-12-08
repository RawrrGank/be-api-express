import { toJakartaIso } from '../../utils/datetime.js';
import { maskEncrypted } from '../../utils/sensitive.js';

const iso = (v) => (v ? toJakartaIso(v) : null);

/** components.schemas.Merchant — rekening selalu termasking (BC-32). */
export const toMerchant = (m) => ({
  id: m.id,
  status: m.status,
  businessName: m.businessName,
  displayNameQris: m.displayNameQris,
  merchantCode: m.merchantCode,
  mid: m.mid,
  nmid: m.nmid,
  mcc: m.mcc,
  bankAccountMasked: maskEncrypted(m.bankAccountEnc),
  accountHolderName: m.accountHolderName,
  city: m.cityName ?? m.cityCode,
  posActive: m.posActive,
  createdAt: iso(m.createdAt),
  activatedAt: iso(m.activatedAt),
});

/** components.schemas.MerchantListItem */
export const toMerchantListItem = (m) => ({
  id: m.id,
  merchantCode: m.merchantCode,
  businessName: m.businessName,
  status: m.status,
  posActive: m.posActive,
  createdAt: iso(m.createdAt),
});
