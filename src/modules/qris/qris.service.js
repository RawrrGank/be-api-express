import { Role } from '../../constants/enums.js';
import { ErrorCode } from '../../constants/error-codes.js';
import { AppError } from '../../utils/app-error.js';
import { buildStaticQrisPdf } from '../../utils/qris-pdf.js';
import { resolveMerchantId } from '../payments/payments.service.js';
import * as qrisRepo from './qris.repository.js';

/**
 * QRIS statis per outlet (QR-02, QR-12, BC-48). outletId kosong = outlet utama. Tetap bisa dilihat saat
 * merchant SUSPENDED (BC-04: hanya lihat data; pembayaran ke QRIS statis tetap tercatat & disettle).
 * CASHIER selalu mendapat QRIS outlet penempatannya (klaim JWT menang atas outletId dari request).
 */
const findOwnStaticQris = async (authUser, requestedOutletId) => {
  let outletId = requestedOutletId;
  if (authUser.role === Role.CASHIER) {
    if (!authUser.outletId) throw AppError.forbidden('Outlet kasir tidak ditemukan', ErrorCode.OUTLET_INACTIVE);
    outletId = authUser.outletId;
  }
  const merchantId = await resolveMerchantId(authUser);
  const m = !merchantId
    ? null
    : outletId
      ? await qrisRepo.findOutletQrisForMerchant(merchantId, outletId)
      : await qrisRepo.findMerchantQrisById(merchantId);
  if (!m) {
    throw outletId
      ? AppError.notFound('Outlet tidak ditemukan', ErrorCode.OUTLET_NOT_FOUND)
      : AppError.notFound('QRIS belum tersedia; merchant belum aktif');
  }
  return m;
};

/** components.schemas.QrisStatic */
export const getStaticQris = async (authUser, outletId) => {
  const m = await findOwnStaticQris(authUser, outletId);
  return {
    qrString: m.qrString,
    merchantName: m.displayNameQris ?? m.businessName,
    displayNameQris: m.displayNameQris,
    nmid: m.nmid,
    mid: m.mid,
    city: m.city,
    outlet: { id: m.outletId, code: m.outletCode, name: m.outletName },
  };
};

/** PDF siap cetak → { fileName, buffer } */
export const getStaticQrisPdf = async (authUser, outletId) => {
  const m = await findOwnStaticQris(authUser, outletId);
  const buffer = buildStaticQrisPdf({
    qrString: m.qrString,
    merchantName: m.displayNameQris ?? m.businessName,
    nmid: m.nmid,
    city: m.city,
  });
  return { fileName: `qris-${m.nmid}.pdf`, buffer };
};
