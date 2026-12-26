import { categoryBody, productBody } from './pos.schema.js';

const IMPORT_COLUMNS = ['name', 'sellPrice', 'unit'];
/** Wajib salah satu: nama kategori (dibuat bila belum ada) atau categoryId. */
const CATEGORY_COLUMNS = ['category', 'categoryId'];
const OPTIONAL_COLUMNS = [
  'sku',
  'costPrice',
  'description',
  'unlimitedStock',
  'initialStock',
  'minStockThreshold',
];
const ALLOWED_COLUMNS = new Set([...IMPORT_COLUMNS, ...CATEGORY_COLUMNS, ...OPTIONAL_COLUMNS]);
/** Header berbahasa Indonesia dari template dashboard → nama field API. */
const HEADER_ALIASES = {
  nama: 'name',
  kategori: 'category',
  harga_jual: 'sellPrice',
  harga_modal: 'costPrice',
  satuan: 'unit',
  stok_awal: 'initialStock',
  stok_minimum: 'minStockThreshold',
};

const importRowBody = productBody.extend({
  categoryId: productBody.shape.categoryId.optional(),
  category: categoryBody.shape.name.optional(),
});

export class CsvRowError extends Error {}

export const parseProductCsvRow = (values) => {
  const optionalNumber = (field) => {
    const value = values[field]?.trim();
    if (!value) return undefined;
    if (!/^\d+$/.test(value)) throw new CsvRowError(`${field} harus bilangan bulat >= 0`);
    const number = Number(value);
    if (!Number.isSafeInteger(number)) throw new CsvRowError(`${field} di luar batas`);
    return number;
  };
  const optionalBoolean = (field) => {
    const value = values[field]?.trim().toLowerCase();
    if (!value) return undefined;
    if (['true', '1'].includes(value)) return true;
    if (['false', '0'].includes(value)) return false;
    throw new CsvRowError(`${field} harus true atau false`);
  };
  const sellPrice = values.sellPrice?.trim();
  if (!/^\d+$/.test(sellPrice ?? '')) throw new CsvRowError('sellPrice harus bilangan bulat');
  const categoryId = values.categoryId?.trim();
  const category = values.category?.trim();
  if (!categoryId && !category) throw new CsvRowError('Kategori wajib diisi');
  const result = importRowBody.safeParse({
    ...(categoryId ? { categoryId } : { category }),
    name: values.name?.trim(),
    sellPrice: Number(sellPrice),
    unit: values.unit?.trim(),
    ...(values.sku?.trim() && { sku: values.sku.trim() }),
    ...(values.costPrice?.trim() && { costPrice: optionalNumber('costPrice') }),
    ...(values.description?.trim() && { description: values.description.trim() }),
    ...(values.unlimitedStock?.trim() && { unlimitedStock: optionalBoolean('unlimitedStock') }),
    ...(values.initialStock?.trim() && { initialStock: optionalNumber('initialStock') }),
    ...(values.minStockThreshold?.trim() && { minStockThreshold: optionalNumber('minStockThreshold') }),
  });
  if (!result.success) throw new CsvRowError(result.error.issues[0]?.message ?? 'Data produk tidak valid');
  return result.data;
};

export const parseCsvRows = (input) => {
  const text = String(input).replace(/^\uFEFF/, '');
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  let closedQuote = false;

  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (quoted) {
      if (char === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          quoted = false;
          closedQuote = true;
        }
      } else {
        field += char;
      }
      continue;
    }

    if (closedQuote && ![',', '\n', '\r'].includes(char)) {
      throw new Error('Isi setelah tanda kutip CSV tidak valid');
    }

    if (char === '"' && field.length === 0) {
      quoted = true;
    } else if (char === ',') {
      row.push(field);
      field = '';
      closedQuote = false;
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[i + 1] === '\n') i += 1;
      row.push(field);
      if (row.some((cell) => cell.trim() !== '')) rows.push(row);
      row = [];
      field = '';
      closedQuote = false;
    } else if (char === '"') {
      throw new Error('Tanda kutip CSV tidak valid');
    } else {
      field += char;
    }
  }

  if (quoted) throw new Error('Tanda kutip CSV tidak ditutup');
  row.push(field);
  if (row.some((cell) => cell.trim() !== '')) rows.push(row);
  return rows;
};

export const parseProductCsv = (input) => {
  const rows = parseCsvRows(input);
  if (!rows.length) throw new Error('CSV kosong');

  const headers = rows[0].map((header) => HEADER_ALIASES[header.trim()] ?? header.trim());
  if (new Set(headers).size !== headers.length) throw new Error('Ada kolom CSV yang ditulis lebih dari sekali');
  if (IMPORT_COLUMNS.some((column) => !headers.includes(column)) || !CATEGORY_COLUMNS.some((column) => headers.includes(column))) {
    throw new Error('Kolom wajib CSV: nama, kategori, harga_jual, satuan (atau name, categoryId, sellPrice, unit)');
  }
  const unknown = headers.filter((header) => !ALLOWED_COLUMNS.has(header));
  if (unknown.length) throw new Error(`Kolom CSV tidak dikenal: ${unknown.join(', ')}`);

  return rows.slice(1).map((cells, index) => ({
    row: index + 2,
    values: Object.fromEntries(headers.map((header, i) => [header, cells[i] ?? ''])),
    ...(cells.length > headers.length && { error: 'Jumlah kolom baris tidak sesuai header CSV' }),
  }));
};
