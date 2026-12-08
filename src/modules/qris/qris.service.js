import { AppError } from '../../utils/app-error.js';
import { buildStaticQrisPdf } from '../../utils/qris-pdf.js';
import { resolveMerchantId } from '../payments/payments.service.js';
import * as qrisRepo from './qris.repository.js';

/**
 * QRIS statis merchant (QR-02, QR-12). Tetap bisa dilihat saat SUSPENDED (BC-04: hanya lihat data;
 * pembayaran ke QRIS statis tetap tercatat).
 */
const findOwnStaticQris = async (authUser) => {
  const merchantId = await resolveMerchantId(authUser);
  const merchant = merchantId ? await qrisRepo.findMerchantQrisById(merchantId) : null;
  if (!merchant) throw AppError.notFound('QRIS belum tersedia; merchant belum aktif');
  return merchant;
};

/** components.schemas.QrisStatic */
export const getStaticQris = async (authUser) => {
  const m = await findOwnStaticQris(authUser);
  return { qrString: m.qrString, merchantName: m.displayNameQris ?? m.businessName, nmid: m.nmid, mid: m.mid, city: m.city };
};

/** PDF siap cetak → { fileName, buffer } */
export const getStaticQrisPdf = async (authUser) => {
  const m = await findOwnStaticQris(authUser);
  const buffer = buildStaticQrisPdf({
    qrString: m.qrString,
    merchantName: m.displayNameQris ?? m.businessName,
    nmid: m.nmid,
    city: m.city,
  });
  return { fileName: `qris-${m.nmid}.pdf`, buffer };
};
