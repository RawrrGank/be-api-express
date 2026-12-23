import { env } from '../../config/env.js';
import { ErrorCode } from '../../constants/error-codes.js';
import { AppError } from '../../utils/app-error.js';
import { isUniqueViolation } from '../../utils/sql.js';
import * as repo from './reference.repository.js';

const conflict = (msg) => AppError.conflict(ErrorCode.CONFLICT, msg);

export const listBusinessTypes = () => repo.listBusinessTypes();

export const createBusinessType = async (body) => {
  try {
    await repo.insertBusinessType(body);
  } catch (err) {
    if (isUniqueViolation(err, 'SYS_C') || (err.errorNum === 1 && String(err.message).includes('REF_BUSINESS_TYPES'))) {
      throw conflict('Kode jenis usaha sudah ada');
    }
    throw err;
  }
  return repo.listBusinessTypes().then((list) => list.find((bt) => bt.code === body.code));
};

export const listCities = () => repo.listCities();

export const createCity = async (body) => {
  try {
    await repo.insertCity(body);
  } catch (err) {
    if (err.errorNum === 1) throw conflict('Kode kota sudah ada');
    throw err;
  }
  return repo.listCities().then((list) => list.find((c) => c.code === body.code));
};

export const listMdrTariffs = () => repo.listMdrTariffs();

export const createMdrTariff = async (body) => {
  await repo.insertMdrTariff(body);
  return repo.listMdrTariffs().then((list) => list.find((t) => t.scale === body.scale && t.effectiveFrom === body.effectiveFrom));
};

export const getNominalLimits = async () => {
  const limits = await repo.getNominalLimits();
  if (!limits) throw AppError.notFound('Data batas nominal belum dikonfigurasi');
  return { ...limits, cpmMax: Math.min(limits.max, env.qris.cpmMaxAmount) }; // batas QRIS CPM (QR-16)
};
