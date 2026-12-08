import { exec } from '../../utils/sql.js';

/**
 * Baca data QRIS merchant: MERCHANTS + QRIS_STATIC (dibuat sekali saat QR-01).
 * Dipakai QRIS statis, QRIS dinamis (nmid/mcc/kota sama), dan routing callback QRIS statis via NMID.
 */

const COLUMNS = `m.id AS merchant_id, m.owner_user_id, m.status, m.business_name, m.display_name_qris, m.scale,
  q.qr_string, q.nmid, q.mid, q.mcc, q.city`;

const toMerchantQris = (r) =>
  r && {
    merchantId: r.MERCHANT_ID,
    ownerUserId: r.OWNER_USER_ID,
    status: r.STATUS,
    businessName: r.BUSINESS_NAME,
    displayNameQris: r.DISPLAY_NAME_QRIS,
    scale: r.SCALE,
    qrString: r.QR_STRING,
    nmid: r.NMID,
    mid: r.MID,
    mcc: r.MCC,
    city: r.CITY,
  };

export const findMerchantQrisById = async (merchantId, conn) => {
  const { rows } = await exec(
    conn,
    `SELECT ${COLUMNS} FROM merchants m JOIN qris_static q ON q.merchant_id = m.id WHERE m.id = :merchantId`,
    { merchantId },
  );
  return toMerchantQris(rows[0]) ?? null;
};

/** Merchant milik OWNER (users.merchant_id atau merchants.owner_user_id). */
export const findMerchantQrisByOwner = async (ownerUserId, conn) => {
  const { rows } = await exec(
    conn,
    `SELECT ${COLUMNS} FROM merchants m JOIN qris_static q ON q.merchant_id = m.id
     WHERE m.owner_user_id = :ownerUserId OR m.id = (SELECT u.merchant_id FROM users u WHERE u.id = :ownerUserId)`,
    { ownerUserId },
  );
  return toMerchantQris(rows[0]) ?? null;
};

/** Routing callback QRIS statis (QR-07): NMID → merchant. */
export const findMerchantQrisByNmid = async (nmid, conn) => {
  const { rows } = await exec(
    conn,
    `SELECT ${COLUMNS} FROM merchants m JOIN qris_static q ON q.merchant_id = m.id WHERE q.nmid = :nmid`,
    { nmid },
  );
  return toMerchantQris(rows[0]) ?? null;
};
