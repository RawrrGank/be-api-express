import { env } from '../../config/env.js';
import { created, noContent, ok } from '../../utils/response.js';
import * as onboardingService from './onboarding.service.js';
import { checkBankAccount as checkSimBankAccount } from '../wondr/wondr.service.js';

// Controller: input tervalidasi → service → respons. Tanpa try/catch (Express 5).

export const getMyApplication = async (req, res) => ok(res, await onboardingService.getMyApplication(req.user));

export const upsertMyApplication = async (req, res) =>
  ok(res, await onboardingService.upsertMyApplication(req.user, req.validated.body));

export const getMySummary = async (req, res) => ok(res, await onboardingService.getMySummary(req.user));

export const submitMyApplication = async (req, res) =>
  ok(res, await onboardingService.submitMyApplication(req.user, req.validated.body));

export const uploadMyDocument = async (req, res) => {
  const doc = await onboardingService.uploadMyDocument(req.user, { type: req.validated.body.type, file: req.file });
  return created(res, doc, `${env.apiPrefix}/onboarding/application/documents/${doc.id}/signed-url`);
};

export const deleteMyDocument = async (req, res) => {
  await onboardingService.deleteMyDocument(req.user, req.params.documentId);
  return noContent(res);
};

export const getMyDocumentUrl = async (req, res) =>
  ok(res, await onboardingService.getMyDocumentUrl(req.user, req.params.documentId));

/** POST /onboarding/bank-account/check (ONB-13) — publik, sebelum registrasi. */
export const checkBankAccount = async (req, res) => ok(res, await checkSimBankAccount(req.validated.body));
