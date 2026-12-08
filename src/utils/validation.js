import { z } from 'zod';
import { FieldErrorCode } from '../constants/error-codes.js';

// Pesan bawaan zod dalam Bahasa Indonesia (pesan kustom di skema tetap diutamakan).
z.config(z.locales.id());

const LENGTH_ORIGINS = new Set(['string', 'array', 'set', 'file']);

// ['items', 0, 'quantity'] -> 'items.0.quantity'
const toField = (path, fallback) => (path.length ? path.map(String).join('.') : fallback);

const valueAt = (input, path) => path.reduce((acc, key) => (acc == null ? undefined : acc[key]), input);

const toFieldCode = (issue, input) => {
  switch (issue.code) {
    case 'invalid_type':
      return valueAt(input, issue.path) === undefined ? FieldErrorCode.REQUIRED : FieldErrorCode.INVALID_TYPE;
    case 'too_small':
      return LENGTH_ORIGINS.has(issue.origin) ? FieldErrorCode.TOO_SHORT : FieldErrorCode.TOO_SMALL;
    case 'too_big':
      return LENGTH_ORIGINS.has(issue.origin) ? FieldErrorCode.TOO_LONG : FieldErrorCode.TOO_LARGE;
    case 'invalid_format':
      return FieldErrorCode.INVALID_FORMAT;
    default:
      return FieldErrorCode.INVALID_VALUE;
  }
};

/**
 * Ubah issue zod menjadi `error.details` (notasi titik, SEMUA field sekaligus).
 * Nilai input tidak pernah disalin ke respons (aman untuk password/token).
 *
 * @param {import('zod').core.$ZodIssue[]} issues
 * @param {unknown} input   data yang divalidasi (untuk membedakan REQUIRED vs INVALID_TYPE)
 * @param {string} rootField nama field bila issue berada di akar (mis. 'body')
 */
export const zodIssuesToDetails = (issues, input, rootField = 'body') =>
  issues.flatMap((issue) => {
    if (issue.code === 'unrecognized_keys') {
      return issue.keys.map((key) => ({
        field: toField([...issue.path, key], key),
        code: FieldErrorCode.NOT_ALLOWED,
        message: 'Field tidak dikenal',
      }));
    }
    return [{ field: toField(issue.path, rootField), code: toFieldCode(issue, input), message: issue.message }];
  });
