import { env } from '../../config/env.js';
import { created, noContent, ok, paged } from '../../utils/response.js';
import * as wondrService from './wondr.service.js';

// ---------------- Admin (SUPER_ADMIN) — /backoffice/sim-accounts ----------------

export const listAccounts = async (req, res) => {
  const { items, pageInfo } = await wondrService.listAccounts(req.validated.query);
  return paged(res, items, pageInfo);
};

export const createAccount = async (req, res) => {
  const account = await wondrService.createAccount(req.user.userId, req.validated.body);
  return created(res, account, `${env.apiPrefix}/backoffice/sim-accounts/${account.id}`);
};

export const getAccount = async (req, res) => ok(res, await wondrService.getAccount(req.params.accountId));

export const updateAccount = async (req, res) =>
  ok(res, await wondrService.updateAccount(req.params.accountId, req.validated.body));

export const resetPassword = async (req, res) => {
  await wondrService.resetPassword(req.params.accountId, req.validated.body);
  return noContent(res);
};

export const listAccountMutations = async (req, res) => {
  const { items, pageInfo } = await wondrService.listAccountMutations(req.params.accountId, req.validated.query);
  return paged(res, items, pageInfo);
};

// ---------------- Nasabah — /wondr ----------------

export const getMyAccount = async (req, res) => ok(res, await wondrService.getMyAccount(req.user));

export const listMyMutations = async (req, res) => {
  const { items, pageInfo } = await wondrService.listMyMutations(req.user, req.validated.query);
  return paged(res, items, pageInfo);
};
