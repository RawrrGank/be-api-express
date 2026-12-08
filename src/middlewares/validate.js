import { AppError } from '../utils/app-error.js';
import { zodIssuesToDetails } from '../utils/validation.js';

/**
 * Validasi request dengan skema zod. Hasil parse disimpan di req.validated.{body,query,params}
 * (req.query di Express 5 bersifat read-only, jadi tidak ditimpa).
 * Semua field yang gagal (params, query, body) dikumpulkan lalu dilempar sekaligus sebagai 422 VALIDATION_ERROR.
 *
 * Contoh: router.post('/', validate({ body: createSchema }), controller.create)
 */
export const validate = (schemas) => (req, res, next) => {
  req.validated ??= {};
  const details = [];
  for (const key of ['params', 'query', 'body']) {
    if (!schemas[key]) continue;
    const input = req[key] ?? {};
    const result = schemas[key].safeParse(input);
    if (result.success) req.validated[key] = result.data;
    else details.push(...zodIssuesToDetails(result.error.issues, input, key));
  }
  if (details.length) throw AppError.validation(details);
  next();
};
