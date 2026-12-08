import { z } from 'zod';

// Query paginasi standar: page mulai dari 1, size default 20 maks. 100.
export const paginationQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  size: z.coerce.number().int().min(1).max(100).default(20),
});

export const toOffset = ({ page, size }) => ({ offset: (page - 1) * size, limit: size });

/** Bentuk `meta` respons daftar (components.schemas.PaginationMeta). */
export const toPageMeta = ({ page, size, total }) => ({
  page,
  perPage: size,
  total,
  totalPages: Math.ceil(total / size),
});
