import { env } from '../../config/env.js';
import { accepted, created, noContent, ok, paged } from '../../utils/response.js';
import * as outletsService from './outlets.service.js';

// OWNER — /outlets (OUT-02/05/08).

export const listOutlets = async (req, res) => ok(res, await outletsService.listOutlets(req.user, req.validated.query));

export const getOutlet = async (req, res) => ok(res, await outletsService.getOutlet(req.user, req.params.outletId));

export const listHistory = async (req, res) => {
  const { items, pageInfo } = await outletsService.listHistory(req.user, req.params.outletId, req.validated.query);
  return paged(res, items, pageInfo);
};

export const listEligibleAccounts = async (req, res) =>
  ok(res, await outletsService.listEligibleAccounts(req.user));

// Perubahan outlet via OTP (OUT-07).

export const requestChange = async (req, res) =>
  accepted(res, await outletsService.requestChange(req.user, req.validated.body));

export const resendOtp = async (req, res) =>
  accepted(res, await outletsService.resendOtp(req.user, req.params.changeId));

export const confirmChange = async (req, res) => {
  const { outlet, created: isCreated } = await outletsService.confirmChange(req.user, req.params.changeId, req.validated.body);
  return isCreated ? created(res, outlet, `${env.apiPrefix}/outlets/${outlet.id}`) : ok(res, outlet);
};

export const cancelChange = async (req, res) => {
  await outletsService.cancelChange(req.user, req.params.changeId);
  return noContent(res);
};

// Backoffice — /backoffice/merchants/{merchantId}/outlets (VERIFIER & SUPER_ADMIN; ubah status: SUPER_ADMIN).

export const adminListOutlets = async (req, res) =>
  ok(res, await outletsService.adminListOutlets(req.validated.params.merchantId, req.validated.query));

export const adminGetOutlet = async (req, res) =>
  ok(res, await outletsService.adminGetOutlet(req.validated.params.merchantId, req.validated.params.outletId));

export const adminListHistory = async (req, res) => {
  const { merchantId, outletId } = req.validated.params;
  const { items, pageInfo } = await outletsService.adminListHistory(merchantId, outletId, req.validated.query);
  return paged(res, items, pageInfo);
};

export const adminSetOutletStatus = async (req, res) => {
  const { merchantId, outletId } = req.validated.params;
  return ok(res, await outletsService.adminSetOutletStatus(req.user.userId, merchantId, outletId, req.validated.body));
};
