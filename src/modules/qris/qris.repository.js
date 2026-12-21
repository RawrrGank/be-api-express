import { exec } from '../../utils/sql.js';

/**
 * Baca data QRIS per-outlet (M9): OUTLETS + QRIS_STATIC + MERCHANTS. Satu QRIS statis per outlet (BC-48).
 * Dipakai QRIS statis, QRIS dinamis (nmid/mcc/kota outlet), dan routing callback QRIS statis via NMID.
 */

const COLUMNS = `m.id AS merchant_id, m.owner_user_id, m.status, m.business_name, m.scale,
  o.id AS outlet_id, o.code AS outlet_code, o.name AS outlet_name, o.status AS outlet_status, o.is_primary,
  o.display_name_qris, q.qr_string, q.nmid, q.mid, q.mcc, q.city`;

const FROM = `FROM outlets o
  JOIN merchants m ON m.id = o.merchant_id
  JOIN qris_static q ON q.outlet_id = o.id`;

const toMerchantQris = (r) =>
  r && {
    merchantId: r.MERCHANT_ID,
    ownerUserId: r.OWNER_USER_ID,
    status: r.STATUS,
    businessName: r.BUSINESS_NAME,
    scale: r.SCALE,
    outletId: r.OUTLET_ID,
    outletCode: r.OUTLET_CODE,
    outletName: r.OUTLET_NAME,
    outletStatus: r.OUTLET_STATUS,
    isPrimary: r.IS_PRIMARY === 1,
    displayNameQris: r.DISPLAY_NAME_QRIS,
    qrString: r.QR_STRING,
    nmid: r.NMID,
    mid: r.MID,
    mcc: r.MCC,
    city: r.CITY,
  };

/** QRIS outlet utama merchant (default bila outletId tidak disebut). */
export const findMerchantQrisById = async (merchantId, conn) => {
  const { rows } = await exec(
    conn,
    `SELECT ${COLUMNS} ${FROM} WHERE o.merchant_id = :merchantId AND o.is_primary = 1`,
    { merchantId },
  );
  return toMerchantQris(rows[0]) ?? null;
};

/** QRIS outlet utama milik OWNER (users.merchant_id atau merchants.owner_user_id). */
export const findMerchantQrisByOwner = async (ownerUserId, conn) => {
  const { rows } = await exec(
    conn,
    `SELECT ${COLUMNS} ${FROM}
     WHERE (m.owner_user_id = :ownerUserId OR m.id = (SELECT u.merchant_id FROM users u WHERE u.id = :ownerUserId))
       AND o.is_primary = 1`,
    { ownerUserId },
  );
  return toMerchantQris(rows[0]) ?? null;
};

/** QRIS outlet tertentu milik merchant (OUT-02; dipakai saat outletId disebut eksplisit). */
export const findOutletQrisForMerchant = async (merchantId, outletId, conn) => {
  const { rows } = await exec(
    conn,
    `SELECT ${COLUMNS} ${FROM} WHERE o.merchant_id = :merchantId AND o.id = :outletId`,
    { merchantId, outletId },
  );
  return toMerchantQris(rows[0]) ?? null;
};

/** Routing callback QRIS statis (QR-07): NMID → outlet → merchant (BC-48). */
export const findMerchantQrisByNmid = async (nmid, conn, { forUpdate = false } = {}) => {
  const { rows } = await exec(conn, `SELECT ${COLUMNS} ${FROM} WHERE q.nmid = :nmid${forUpdate ? ' FOR UPDATE OF q.id' : ''}`, { nmid });
  return toMerchantQris(rows[0]) ?? null;
};
