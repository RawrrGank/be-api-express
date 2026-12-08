// Helper respons sukses (Panduan API Response). Status code = penentu sukses; TANPA success/message.
//   ok(res, data, meta?)        -> 200 { data, meta? }
//   created(res, data, location)-> 201 { data } + header Location
//   accepted(res, data)         -> 202 { data }
//   noContent(res)              -> 204 tanpa body
//   paged(res, items, pageInfo) -> 200 { data: [...], meta: { page, perPage, total, totalPages } }
import { toPageMeta } from './pagination.js';

export const ok = (res, data = null, meta = null) =>
  res.status(200).json(meta ? { data, meta } : { data });

export const created = (res, data, location) => {
  if (location) res.location(location);
  return res.status(201).json({ data });
};

export const accepted = (res, data) => res.status(202).json({ data });

export const noContent = (res) => res.status(204).end();

/** @param {{page:number, size:number, total:number}} pageInfo */
export const paged = (res, items, pageInfo) => ok(res, items ?? [], toPageMeta(pageInfo));
