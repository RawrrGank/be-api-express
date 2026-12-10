import { z } from 'zod';

export const businessTypeBody = z.strictObject({
  code: z.string().trim().min(1).max(20),
  name: z.string().trim().min(1).max(100),
  mcc: z.string().trim().min(4).max(4),
});

export const cityBody = z.strictObject({
  code: z.string().trim().min(1).max(20),
  name: z.string().trim().min(1).max(100),
  qrisLabel: z.string().trim().min(1).max(15),
});

export const mdrTariffBody = z.strictObject({
  scale: z.enum(['MIKRO', 'KECIL', 'MENENGAH']),
  thresholdAmount: z.number().int().min(0),
  belowRate: z.number().min(0).max(100),
  aboveRate: z.number().min(0).max(100),
  effectiveFrom: z.iso.date('Format tanggal harus YYYY-MM-DD'),
});
