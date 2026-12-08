import { z } from 'zod';
import { ApplicationStatus, MerchantStatus } from '../../constants/enums.js';
import { paginationQuery } from '../../utils/pagination.js';
import { DEFAULT_REVISION_DAYS, MAX_REVISION_DAYS, REVISABLE_PATHS } from '../onboarding/onboarding.constants.js';

// Skema request Backoffice (components.schemas.DocumentReviewRequest, VerifierDecisionRequest,
// MerchantStatusRequest + parameter daftar).

export const listApplicationsQuery = paginationQuery
  .extend({
    status: z.enum(Object.values(ApplicationStatus)).optional(),
    dateFrom: z.iso.date('Format tanggal harus YYYY-MM-DD').optional(),
    dateTo: z.iso.date('Format tanggal harus YYYY-MM-DD').optional(),
  })
  .refine((q) => !q.dateFrom || !q.dateTo || q.dateFrom <= q.dateTo, {
    path: ['dateTo'],
    message: 'dateTo tidak boleh sebelum dateFrom',
  });

export const listMerchantsQuery = paginationQuery.extend({
  status: z.enum(Object.values(MerchantStatus)).optional(),
});

export const documentReviewBody = z
  .strictObject({
    reviewStatus: z.enum(['VALID', 'INVALID']),
    note: z.string().trim().min(1).max(1000).optional(),
  })
  .refine((b) => b.reviewStatus !== 'INVALID' || b.note, {
    path: ['note'],
    message: 'Catatan wajib diisi bila berkas INVALID',
  });

export const decisionBody = z
  .strictObject({
    decision: z.enum(['APPROVE', 'REJECT', 'REQUEST_REVISION']),
    note: z.string().trim().min(1).max(1000).optional(),
    rejectionReason: z.string().trim().min(1).max(1000).optional(),
    revisionFields: z
      .array(z.enum(REVISABLE_PATHS, { error: `Nilai harus salah satu dari: ${REVISABLE_PATHS.join(', ')}` }))
      .min(1)
      .max(REVISABLE_PATHS.length)
      .optional(),
    revisionDeadlineDays: z.number().int().min(1).max(MAX_REVISION_DAYS).default(DEFAULT_REVISION_DAYS),
  })
  .superRefine((b, ctx) => {
    if (b.decision === 'REJECT' && !b.rejectionReason) {
      ctx.addIssue({ code: 'custom', path: ['rejectionReason'], message: 'Alasan penolakan wajib diisi (ONB-10)' });
    }
    if (b.decision === 'REQUEST_REVISION' && !b.revisionFields?.length) {
      ctx.addIssue({ code: 'custom', path: ['revisionFields'], message: 'Field revisi wajib diisi (ONB-06)' });
    }
  });

export const merchantStatusBody = z.strictObject({
  status: z.enum(Object.values(MerchantStatus)),
  reason: z.string().trim().min(1).max(500).optional(),
});
