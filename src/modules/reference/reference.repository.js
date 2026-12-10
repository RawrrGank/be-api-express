import { randomUUID } from 'node:crypto';
import { query } from '../../lib/oracle.js';

export const listBusinessTypes = async () => {
  const { rows } = await query('SELECT code, name, mcc FROM ref_business_types ORDER BY name', {});
  return rows.map((r) => ({ code: r.CODE, name: r.NAME, mcc: r.MCC }));
};

export const insertBusinessType = async ({ code, name, mcc }) => {
  await query(
    'INSERT INTO ref_business_types (code, name, mcc) VALUES (:code, :name, :mcc)',
    { code, name, mcc },
  );
};

export const listCities = async () => {
  const { rows } = await query('SELECT code, name, qris_label FROM ref_cities ORDER BY name', {});
  return rows.map((r) => ({ code: r.CODE, name: r.NAME, qrisLabel: r.QRIS_LABEL }));
};

export const insertCity = async ({ code, name, qrisLabel }) => {
  await query(
    'INSERT INTO ref_cities (code, name, qris_label) VALUES (:code, :name, :qrisLabel)',
    { code, name, qrisLabel },
  );
};

export const listMdrTariffs = async () => {
  const { rows } = await query(
    `SELECT id, scale, threshold_amount, below_rate, above_rate,
            TO_CHAR(effective_from, 'YYYY-MM-DD') AS effective_from
     FROM ref_mdr_tariffs ORDER BY scale, effective_from DESC`,
    {},
  );
  return rows.map((r) => ({
    scale: r.SCALE,
    thresholdAmount: Number(r.THRESHOLD_AMOUNT),
    belowRate: Number(r.BELOW_RATE),
    aboveRate: Number(r.ABOVE_RATE),
    effectiveFrom: r.EFFECTIVE_FROM,
  }));
};

export const insertMdrTariff = async ({ scale, thresholdAmount, belowRate, aboveRate, effectiveFrom }) => {
  const id = randomUUID();
  await query(
    `INSERT INTO ref_mdr_tariffs (id, scale, threshold_amount, below_rate, above_rate, effective_from)
     VALUES (:id, :scale, :thresholdAmount, :belowRate, :aboveRate, TO_DATE(:effectiveFrom, 'YYYY-MM-DD'))`,
    { id, scale, thresholdAmount, belowRate, aboveRate, effectiveFrom },
  );
  return id;
};

export const getNominalLimits = async () => {
  const { rows } = await query('SELECT min_amount, max_amount FROM ref_nominal_limits WHERE id = 1', {});
  if (!rows[0]) return null;
  return { min: Number(rows[0].MIN_AMOUNT), max: Number(rows[0].MAX_AMOUNT) };
};
