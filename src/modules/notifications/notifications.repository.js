import { randomUUID } from 'node:crypto';
import { query } from '../../lib/oracle.js';
import { exec, isoUtc, NOW_UTC } from '../../utils/sql.js';

/**
 * Akses data NOTIFICATIONS. Tanpa aturan bisnis & tanpa AppError.
 */

const NOTIF_COLUMNS = `n.id, n.user_id, n.notif_type, n.title, n.body, n.link, n.is_read, ${isoUtc('n.created_at')} AS created_at`;

const toRow = (r) =>
  r && {
    id: r.ID,
    userId: r.USER_ID,
    type: r.NOTIF_TYPE,
    title: r.TITLE,
    body: r.BODY,
    link: r.LINK ?? null,
    read: r.IS_READ === 1,
    createdAt: r.CREATED_AT,
  };

export const insert = async ({ userId, type, title, body, link = null }, conn) =>
  exec(
    conn,
    `INSERT INTO notifications (id, user_id, notif_type, title, body, link, created_at)
     VALUES (:id, :userId, :type, :title, :body, :link, ${NOW_UTC})`,
    { id: randomUUID(), userId, type, title, body: body ?? null, link },
  );

export const list = async ({ userId, unreadOnly, offset, limit }) => {
  const where = unreadOnly ? 'WHERE n.user_id = :userId AND n.is_read = 0' : 'WHERE n.user_id = :userId';
  const [{ rows }, count] = await Promise.all([
    query(
      `SELECT ${NOTIF_COLUMNS} FROM notifications n ${where}
       ORDER BY n.created_at DESC OFFSET :offset ROWS FETCH NEXT :limit ROWS ONLY`,
      { userId, offset, limit },
    ),
    query(`SELECT COUNT(*) AS n FROM notifications n ${where}`, { userId }),
  ]);
  return { items: rows.map(toRow), total: count.rows[0].N };
};

export const markAllRead = async (userId) => {
  const result = await query(
    `UPDATE notifications SET is_read = 1 WHERE user_id = :userId AND is_read = 0`,
    { userId },
  );
  return result.rowsAffected ?? 0;
};

export const markOneRead = async (id, userId) => {
  const result = await query(
    `UPDATE notifications SET is_read = 1 WHERE id = :id AND user_id = :userId AND is_read = 0`,
    { id, userId },
  );
  return result.rowsAffected ?? 0;
};

export const findById = async (id, userId) => {
  const { rows } = await query(
    `SELECT ${NOTIF_COLUMNS} FROM notifications n WHERE n.id = :id AND n.user_id = :userId`,
    { id, userId },
  );
  return toRow(rows[0]) ?? null;
};
