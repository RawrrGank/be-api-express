import { query } from '../../lib/oracle.js';
import { exec, isoUtc, NOW_UTC } from '../../utils/sql.js';

/**
 * Akses data merchant: MERCHANTS, MERCHANT_STATUS_HISTORY (append-only, BC-33), QRIS_STATIC (dibuat saat QR-01),
 * dan tautan USERS.merchant_id. Tanpa aturan bisnis & tanpa AppError.
 */

const MERCHANT_COLUMNS = `
  m.id, m.owner_user_id, m.status, m.business_name, m.display_name_qris, m.merchant_code, m.mid, m.nmid, m.mcc,
  m.business_type_code, m.city_code, c.name AS city_name, m.bank_account_enc, m.account_holder_name, m.scale,
  m.pos_active, ${isoUtc('m.created_at')} AS created_at, ${isoUtc('m.activated_at')} AS activated_at`;

const MERCHANT_FROM = 'FROM merchants m LEFT JOIN ref_cities c ON c.code = m.city_code';

const toMerchant = (r) =>
  r && {
    id: r.ID,
    ownerUserId: r.OWNER_USER_ID,
    status: r.STATUS,
    businessName: r.BUSINESS_NAME,
    displayNameQris: r.DISPLAY_NAME_QRIS,
    merchantCode: r.MERCHANT_CODE,
    mid: r.MID,
    nmid: r.NMID,
    mcc: r.MCC,
    businessTypeCode: r.BUSINESS_TYPE_CODE,
    cityCode: r.CITY_CODE,
    cityName: r.CITY_NAME,
    bankAccountEnc: r.BANK_ACCOUNT_ENC,
    accountHolderName: r.ACCOUNT_HOLDER_NAME,
    scale: r.SCALE,
    posActive: r.POS_ACTIVE === 1,
    createdAt: r.CREATED_AT,
    activatedAt: r.ACTIVATED_AT,
  };

export const findMerchantById = async (id, conn, { forUpdate = false } = {}) => {
  const { rows } = await exec(
    conn,
    `SELECT ${MERCHANT_COLUMNS} ${MERCHANT_FROM} WHERE m.id = :id${forUpdate ? ' FOR UPDATE OF m.status' : ''}`,
    { id },
  );
  return toMerchant(rows[0]) ?? null;
};

/** Merchant milik OWNER (lewat users.merchant_id atau merchants.owner_user_id). */
export const findMerchantByOwner = async (ownerUserId, conn) => {
  const { rows } = await exec(
    conn,
    `SELECT ${MERCHANT_COLUMNS} ${MERCHANT_FROM}
     WHERE m.owner_user_id = :ownerUserId
        OR m.id = (SELECT u.merchant_id FROM users u WHERE u.id = :ownerUserId)`,
    { ownerUserId },
  );
  return toMerchant(rows[0]) ?? null;
};

export const listMerchants = async ({ status, offset, limit }) => {
  const where = status ? 'WHERE m.status = :status' : '';
  const binds = status ? { status } : {};
  const [{ rows }, count] = await Promise.all([
    query(
      `SELECT ${MERCHANT_COLUMNS} ${MERCHANT_FROM} ${where}
       ORDER BY m.created_at DESC OFFSET :offset ROWS FETCH NEXT :limit ROWS ONLY`,
      { ...binds, offset, limit },
    ),
    query(`SELECT COUNT(*) AS n FROM merchants m ${where}`, binds),
  ]);
  return { items: rows.map(toMerchant), total: count.rows[0].N };
};

export const identifierTaken = async ({ merchantCode, mid, nmid }, conn) => {
  const { rows } = await exec(
    conn,
    'SELECT COUNT(*) AS n FROM merchants WHERE merchant_code = :merchantCode OR mid = :mid OR nmid = :nmid',
    { merchantCode, mid, nmid },
  );
  return rows[0].N > 0;
};

/** Merchant baru ACTIVE (QR-01). */
export const insertMerchant = async (m, conn) => {
  await exec(
    conn,
    `INSERT INTO merchants (id, owner_user_id, status, business_name, display_name_qris, merchant_code, mid, nmid, mcc,
       business_type_code, city_code, bank_account_enc, account_holder_name, scale, settlement_account_id, activated_at)
     VALUES (:id, :ownerUserId, 'ACTIVE', :businessName, :displayNameQris, :merchantCode, :mid, :nmid, :mcc,
       :businessTypeCode, :cityCode, :bankAccountEnc, :accountHolderName, :scale, :settlementAccountId, ${NOW_UTC})`,
    {
      id: m.id,
      ownerUserId: m.ownerUserId,
      businessName: m.businessName,
      displayNameQris: m.displayNameQris,
      merchantCode: m.merchantCode,
      mid: m.mid,
      nmid: m.nmid,
      mcc: m.mcc,
      businessTypeCode: m.businessTypeCode,
      cityCode: m.cityCode,
      bankAccountEnc: m.bankAccountEnc,
      accountHolderName: m.accountHolderName,
      scale: m.scale,
      settlementAccountId: m.settlementAccountId ?? null,
    },
  );
};

export const updateMerchantStatus = async (id, status, conn) => {
  await exec(conn, `UPDATE merchants SET status = :status, updated_at = ${NOW_UTC} WHERE id = :id`, { id, status });
};

export const insertMerchantStatusHistory = async ({ id, merchantId, status, reason = null, actor }, conn) => {
  await exec(
    conn,
    `INSERT INTO merchant_status_history (id, merchant_id, status, reason, actor)
     VALUES (:id, :merchantId, :status, :reason, :actor)`,
    { id, merchantId, status, reason, actor },
  );
};

/** Tautkan OWNER ke merchant-nya (dibaca token/guard sebagai merchantId). */
export const linkUserToMerchant = async (userId, merchantId, conn) => {
  await exec(conn, `UPDATE users SET merchant_id = :merchantId, updated_at = ${NOW_UTC} WHERE id = :userId`, {
    userId,
    merchantId,
  });
};

/** QRIS statis merchant (QR-01) — tepat satu per merchant (ux_qris_merchant). */
export const insertStaticQris = async ({ id, merchantId, qrString, nmid, mid, mcc, city, outletId = null }, conn) => {
  await exec(
    conn,
    `INSERT INTO qris_static (id, merchant_id, qr_string, nmid, mid, mcc, city, outlet_id)
     VALUES (:id, :merchantId, :qrString, :nmid, :mid, :mcc, :city, :outletId)`,
    { id, merchantId, qrString, nmid, mid, mcc, city, outletId },
  );
};

export const listCashierUserIds = async (merchantId) => {
  const { rows } = await query("SELECT id FROM users WHERE merchant_id = :merchantId AND role = 'CASHIER'", {
    merchantId,
  });
  return rows.map((r) => r.ID);
};
