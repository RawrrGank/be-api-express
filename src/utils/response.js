// Envelope sukses: { success: true, data, message, errors: null }
export const ok = (res, data = null, message = 'OK', status = 200) =>
  res.status(status).json({ success: true, data, message, errors: null });

export const created = (res, data = null, message = 'OK') => ok(res, data, message, 201);

// Data daftar: { items, page, size, totalItems, totalPages } di dalam `data`.
export const paged = (res, { items, page, size, totalItems }, message = 'OK', extra = {}) =>
  ok(res, { items, page, size, totalItems, totalPages: Math.ceil(totalItems / size), ...extra }, message);
