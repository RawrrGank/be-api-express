import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  CsvRowError,
  parseCsvRows,
  parseProductCsv,
  parseProductCsvRow,
} from '../../src/modules/pos/pos.csv.js';
import { cashierUsername } from '../../src/modules/pos/pos.service.js';
import { productBody, productUpdateBody, stockAdjustBody } from '../../src/modules/pos/pos.schema.js';

describe('M4 POS schema', () => {
  it('menerima produk valid dan menolak nilai uang/stok di luar batas tabel', () => {
    const valid = productBody.safeParse({
      categoryId: '00000000-0000-4000-8000-000000000001',
      name: 'Kopi',
      sellPrice: 10_000,
      unit: 'pcs',
    });
    assert.equal(valid.success, true);
    assert.equal(valid.data.unlimitedStock, false);

    const invalid = productBody.safeParse({
      categoryId: '00000000-0000-4000-8000-000000000001',
      name: 'Kopi',
      sellPrice: 1,
      unit: 'pcs',
      initialStock: 10_000_000_000,
    });
    assert.equal(invalid.success, false);
  });

  it('IN harus positif dan ADJUSTMENT tidak boleh nol', () => {
    assert.equal(stockAdjustBody.safeParse({ type: 'IN', quantity: 1 }).success, true);
    assert.equal(stockAdjustBody.safeParse({ type: 'IN', quantity: -1 }).success, false);
    assert.equal(stockAdjustBody.safeParse({ type: 'ADJUSTMENT', quantity: 0 }).success, false);
    assert.equal(stockAdjustBody.safeParse({ type: 'ADJUSTMENT', quantity: -1 }).success, false);
    assert.equal(
      stockAdjustBody.safeParse({ type: 'ADJUSTMENT', quantity: -1, note: 'Stok rusak' }).success,
      true,
    );
  });

  it('menerima PATCH parsial tetapi tidak menerima initialStock atau body kosong', () => {
    assert.equal(productUpdateBody.safeParse({ description: 'Kopi robusta' }).success, true);
    assert.equal(productUpdateBody.safeParse({}).success, false);
    assert.equal(productUpdateBody.safeParse({ initialStock: 5 }).success, false);
  });
});

describe('M4 CSV import parser', () => {
  it('membaca koma dan tanda kutip escaped dalam sel, termasuk BOM dan CRLF', () => {
    assert.deepEqual(parseCsvRows('\uFEFFname,description\r\n"Kopi, susu","Ukuran ""besar"""\r\n'), [
      ['name', 'description'],
      ['Kopi, susu', 'Ukuran "besar"'],
    ]);
  });

  it('menolak format kutip rusak dan header wajib yang hilang', () => {
    assert.throws(() => parseCsvRows('name,description\nKopi,"rusak"x'), /kutip CSV/);
    assert.throws(() => parseProductCsv('name,sellPrice\nKopi,1000'), /Kolom wajib CSV/);
    assert.throws(
      () => parseProductCsv('categoryId,name,sellPrice,unit,typo\ncat-1,Kopi,1000,pcs,x'),
      /Kolom CSV tidak dikenal/,
    );
  });

  it('menghasilkan nomor baris data CSV untuk laporan baris gagal', () => {
    assert.deepEqual(parseProductCsv('categoryId,name,sellPrice,unit\ncat-1,Kopi,1000,pcs'), [
      {
        row: 2,
        values: { categoryId: 'cat-1', name: 'Kopi', sellPrice: '1000', unit: 'pcs' },
      },
    ]);
    assert.equal(
      parseProductCsv('categoryId,name,sellPrice,unit\ncat-1,Kopi,1000,pcs,extra')[0].error,
      'Jumlah kolom baris tidak sesuai header CSV',
    );
  });

  it('mengubah kesalahan validasi satu baris menjadi error yang bisa dilaporkan tanpa menghentikan file', () => {
    assert.throws(
      () => parseProductCsvRow({ categoryId: '00000000-0000-4000-8000-000000000001', name: 'Kopi', sellPrice: 'x', unit: 'pcs' }),
      CsvRowError,
    );
    assert.throws(
      () =>
        parseProductCsvRow({
          categoryId: '00000000-0000-4000-8000-000000000001',
          name: 'Kopi',
          sellPrice: '1000',
          unit: 'pcs',
          unlimitedStock: 'yes',
        }),
      CsvRowError,
    );
    assert.throws(
      () =>
        parseProductCsvRow({
          categoryId: '00000000-0000-4000-8000-000000000001',
          name: 'Kopi',
          sellPrice: '1000',
          unit: 'pcs',
          initialStock: '-1',
        }),
      /initialStock harus bilangan bulat >= 0/,
    );
  });
});

describe('M4 username kasir', () => {
  it('membuat username ASCII unik global dengan nama yang dinormalisasi dan suffix', () => {
    assert.equal(cashierUsername('a1b2', 'Dewi Sari'), 'a1b2.dewi.sari');
    assert.equal(cashierUsername('a1b2', 'Dewi Sari', 2), 'a1b2.dewi.sari.2');
    assert.equal(cashierUsername('a1b2', 'Éka', 1), 'a1b2.eka');
    assert.ok(cashierUsername('a1b2', 'Nama '.repeat(20)).length <= 50);
  });
});
