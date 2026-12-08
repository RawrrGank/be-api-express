import { randomUUID } from 'node:crypto';

// ID dari klien/gateway hanya dipakai bila aman (dicetak ke header & log): 1–100 karakter [A-Za-z0-9._:-].
const SAFE_ID = /^[A-Za-z0-9._:-]{1,100}$/;

// Setiap respons (sukses maupun galat) membawa header X-Request-Id; nilainya = error.requestId.
export const requestId = (req, res, next) => {
  const incoming = req.get('X-Request-Id');
  req.id = incoming && SAFE_ID.test(incoming) ? incoming : randomUUID();
  res.set('X-Request-Id', req.id);
  next();
};
