import { ok, paged } from '../../utils/response.js';
import * as service from './notifications.service.js';

export const listNotifications = async (req, res) => {
  const { items, pageInfo } = await service.listNotifications(req.user.userId, req.validated.query);
  return paged(res, items, pageInfo);
};

export const markAllRead = async (req, res) => ok(res, await service.markAllRead(req.user.userId));

export const markOneRead = async (req, res) =>
  ok(res, await service.markOneRead(req.user.userId, req.params.notificationId));
