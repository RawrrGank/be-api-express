import { ok, paged } from '../../utils/response.js';
import * as backofficeService from './backoffice.service.js';

export const listApplications = async (req, res) => {
  const { items, pageInfo } = await backofficeService.listApplications(req.validated.query);
  return paged(res, items, pageInfo);
};

export const getApplication = async (req, res) =>
  ok(res, await backofficeService.getApplication(req.params.applicationId));

export const claimApplication = async (req, res) =>
  ok(res, await backofficeService.claimApplication(req.user.userId, req.params.applicationId));

export const getDocumentUrl = async (req, res) =>
  ok(res, await backofficeService.getDocumentUrl(req.params.applicationId, req.params.documentId));

export const reviewDocument = async (req, res) =>
  ok(
    res,
    await backofficeService.reviewDocument(
      req.user.userId,
      req.params.applicationId,
      req.params.documentId,
      req.validated.body,
    ),
  );

export const decide = async (req, res) =>
  ok(res, await backofficeService.decide(req.user.userId, req.params.applicationId, req.validated.body));

export const listMerchants = async (req, res) => {
  const { items, pageInfo } = await backofficeService.listMerchants(req.validated.query);
  return paged(res, items, pageInfo);
};

export const getMerchant = async (req, res) => ok(res, await backofficeService.getMerchant(req.params.merchantId));

export const setMerchantStatus = async (req, res) =>
  ok(res, await backofficeService.setMerchantStatus(req.user.userId, req.params.merchantId, req.validated.body));
