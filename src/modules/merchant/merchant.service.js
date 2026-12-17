import { AppError } from '../../utils/app-error.js';
import { toMerchant } from './merchant.mapper.js';
import * as merchantRepo from './merchant.repository.js';
import * as outletRepo from '../outlets/outlets.repository.js';

/** GET /merchant (WEB-05) — profil read-only + ringkasan outlet (v2.2); 404 sebelum pengajuan disetujui. */
export const getMyMerchant = async (authUser) => {
  const merchant = await merchantRepo.findMerchantByOwner(authUser.userId);
  if (!merchant) throw AppError.notFound('Merchant belum aktif');
  return toMerchant(merchant, await outletRepo.listByMerchant(merchant.id));
};
