/**
 * Validasi request dengan skema zod. Hasil parse disimpan di req.validated.{body,query,params}
 * (req.query di Express 5 bersifat read-only, jadi tidak ditimpa).
 *
 * Contoh: router.post('/', validate({ body: createSchema }), controller.create)
 */
export const validate = (schemas) => (req, res, next) => {
  req.validated ??= {};
  for (const key of ['params', 'query', 'body']) {
    if (!schemas[key]) continue;
    // ZodError diteruskan ke error-handler dan diubah menjadi 400 VALIDATION_ERROR.
    req.validated[key] = schemas[key].parse(req[key] ?? {});
  }
  next();
};
