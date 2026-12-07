import { randomUUID } from 'node:crypto';

// Setiap respons membawa header X-Request-Id.
export const requestId = (req, res, next) => {
  const incoming = req.get('X-Request-Id');
  req.id = incoming && incoming.length <= 100 ? incoming : randomUUID();
  res.set('X-Request-Id', req.id);
  next();
};
