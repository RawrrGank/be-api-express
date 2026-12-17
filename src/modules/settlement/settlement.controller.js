import { ok, paged } from '../../utils/response.js';
import * as settlementService from './settlement.service.js';

// OWNER — /settlements (STL-04)
export const listMine = async (req, res) => {
  const { items, pageInfo } = await settlementService.listMine(req.user, req.validated.query);
  return paged(res, items, pageInfo);
};

export const getUpcoming = async (req, res) =>
  ok(res, await settlementService.getUpcoming(req.user, req.validated.query));

export const getMine = async (req, res) => ok(res, await settlementService.getMine(req.user, req.params.settlementId));

// SUPER_ADMIN — /backoffice/settlements (STL-05)
export const listAll = async (req, res) => {
  const { items, pageInfo } = await settlementService.listAll(req.validated.query);
  return paged(res, items, pageInfo);
};

export const run = async (req, res) => ok(res, await settlementService.runManual(req.user.userId, req.validated.body));
