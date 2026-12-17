import { getRedis } from '../../lib/redis.js';

/**
 * Penyimpanan perubahan outlet tertunda di Redis (OUT-07). TTL 5 menit, sama dengan OTP-nya.
 * - outlet-change:{changeId}            = payload perubahan (menunggu konfirmasi OTP)
 * - outlet-change-active:{merchantId}:{outletId|new} = changeId aktif → permintaan baru menggantikan lama
 */

export const PENDING_TTL_SEC = 5 * 60;

const changeKey = (changeId) => `outlet-change:${changeId}`;
const activeKey = (merchantId, outletId) => `outlet-change-active:${merchantId}:${outletId ?? 'new'}`;

export const putPendingChange = async (changeId, payload) => {
  await getRedis().set(changeKey(changeId), JSON.stringify(payload), { EX: PENDING_TTL_SEC });
};

export const getPendingChange = async (changeId) => {
  const raw = await getRedis().get(changeKey(changeId));
  return raw ? JSON.parse(raw) : null;
};

export const deletePendingChange = (changeId) => getRedis().del(changeKey(changeId));

export const getActiveChangeId = (merchantId, outletId) => getRedis().get(activeKey(merchantId, outletId));

export const setActiveChangeId = async (merchantId, outletId, changeId) => {
  await getRedis().set(activeKey(merchantId, outletId), changeId, { EX: PENDING_TTL_SEC });
};

export const deleteActiveChangeId = (merchantId, outletId) => getRedis().del(activeKey(merchantId, outletId));
