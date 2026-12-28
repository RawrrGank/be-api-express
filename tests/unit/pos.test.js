import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  CsvRowError,
  parseCsvRows,
  parseProductCsv,
  parseProductCsvRow,
} from '../../src/modules/pos/pos.csv.js';
import { toLowStockItem } from '../../src/modules/pos/pos.mapper.js';
import { cashierUsername } from '../../src/modules/pos/pos.service.js';
import { cartValidateBody, checkoutCashBody, checkoutQrisBody, listOrdersQuery, productBody, productUpdateBody, refundBody, reportRangeQuery, stockAdjustBody } from '../../src/modules/pos/pos.schema.js';
import { withinDaysWib } from '../../src/utils/datetime.js';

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

describe('stok menipis (S8)', () => {
  it('batas minimum kosong dikirim null, bukan 0', () => {
    const item = { productId: 'p1', name: 'Kopi', stockCurrent: 0 };
    assert.equal(toLowStockItem({ ...item, minStockThreshold: null }).minStockThreshold, null);
    assert.equal(toLowStockItem({ ...item, minStockThreshold: 3 }).minStockThreshold, 3);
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

  it('menerima header template dashboard dan nama kategori (PRD-09)', () => {
    const template =
      'nama,kategori,harga_jual,harga_modal,satuan,sku,stok_awal,stok_minimum\nKopi Susu Gula Aren,Kopi,22000,9000,gelas,KSGA-01,40,5\n';
    const [row] = parseProductCsv(template);
    assert.deepEqual(parseProductCsvRow(row.values), {
      category: 'Kopi', name: 'Kopi Susu Gula Aren', sellPrice: 22000, costPrice: 9000, unit: 'gelas', sku: 'KSGA-01',
      unlimitedStock: false, initialStock: 40, minStockThreshold: 5,
    });
  });

  it('kategori wajib diisi lewat nama atau categoryId; kolom kembar ditolak', () => {
    assert.throws(() => parseProductCsv('nama,harga_jual,satuan\nKopi,1000,pcs'), /Kolom wajib CSV/);
    assert.throws(() => parseProductCsv('nama,name,kategori,harga_jual,satuan\nKopi,Kopi,Minuman,1000,pcs'), /lebih dari sekali/);
    const [row] = parseProductCsv('nama,kategori,harga_jual,satuan\nKopi, ,1000,pcs');
    assert.throws(() => parseProductCsvRow(row.values), /[Kk]ategori wajib/);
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

// ---------------- M5 Order Tests ----------------

describe('M5 checkout schema', () => {
  it('menerima checkout tunai valid dan menolak tanpa items atau cashReceived negatif', () => {
    const valid = checkoutCashBody.safeParse({
      items: [{ productId: '00000000-0000-4000-8000-000000000001', quantity: 2 }],
      cashReceived: 50_000,
    });
    assert.equal(valid.success, true);
    assert.equal(valid.data.discount, undefined);

    assert.equal(checkoutCashBody.safeParse({ items: [], cashReceived: 10_000 }).success, false, 'items kosong ditolak');
    assert.equal(checkoutCashBody.safeParse({ items: [{ productId: '00000000-0000-4000-8000-000000000001', quantity: 1 }] }).success, false, 'cashReceived wajib');
  });

  it('menerima checkout QRIS valid; discount dan orderNote opsional', () => {
    const valid = checkoutQrisBody.safeParse({
      items: [{ productId: '00000000-0000-4000-8000-000000000001', quantity: 1 }],
      discount: { type: 'NOMINAL', value: 5_000 },
      orderNote: 'Tanpa gula',
    });
    assert.equal(valid.success, true);
    assert.deepEqual(valid.data.discount, { type: 'NOMINAL', value: 5_000 });
    assert.equal(valid.data.orderNote, 'Tanpa gula');

    // discount PERCENT juga valid
    assert.equal(checkoutQrisBody.safeParse({
      items: [{ productId: '00000000-0000-4000-8000-000000000001', quantity: 1 }],
      discount: { type: 'PERCENT', value: 10 },
    }).success, true);

    // discount flat integer ditolak (kontrak baru: wajib object)
    assert.equal(checkoutQrisBody.safeParse({
      items: [{ productId: '00000000-0000-4000-8000-000000000001', quantity: 1 }],
      discount: 5_000,
    }).success, false, 'discount flat integer ditolak');

    assert.equal(checkoutQrisBody.safeParse({ items: [{ productId: '00000000-0000-4000-8000-000000000001', quantity: 0 }] }).success, false, 'quantity 0 ditolak');
  });

  it('catatan per item: opsional, di-trim, maksimal 40 karakter', () => {
    const parse = (extra) => checkoutCashBody.safeParse({
      items: [{ productId: '00000000-0000-4000-8000-000000000001', quantity: 1, ...extra }],
      cashReceived: 10_000,
    });
    assert.equal(parse({}).success, true);
    assert.equal(parse({ note: '  less sugar  ' }).data.items[0].note, 'less sugar');
    assert.equal(parse({ note: 'a'.repeat(40) }).success, true);
    assert.equal(parse({ note: 'a'.repeat(41) }).success, false);
    assert.equal(parse({ note: null }).success, false);
  });

  it('validasi refundBody: reason wajib min 1 char', () => {
    assert.equal(refundBody.safeParse({ reason: 'Barang rusak' }).success, true);
    assert.equal(refundBody.safeParse({ reason: '' }).success, false, 'alasan kosong ditolak');
    assert.equal(refundBody.safeParse({}).success, false, 'reason wajib ada');
  });

  it('listOrdersQuery menolak dateTo sebelum dateFrom', () => {
    const invalid = listOrdersQuery.safeParse({ dateFrom: '2026-12-10', dateTo: '2026-12-01' });
    assert.equal(invalid.success, false);
    const valid = listOrdersQuery.safeParse({ dateFrom: '2026-12-01', dateTo: '2026-12-10' });
    assert.equal(valid.success, true);
  });
});

describe('M5 validasi keranjang dan laporan', () => {
  it('cartValidateBody menerima items dan menolak quantity 0', () => {
    const valid = cartValidateBody.safeParse({
      items: [{ productId: '00000000-0000-4000-8000-000000000001', quantity: 2 }],
    });
    assert.equal(valid.success, true);
    assert.equal(cartValidateBody.safeParse({ items: [] }).success, false, 'items kosong ditolak');
    assert.equal(cartValidateBody.safeParse({ items: [{ productId: '00000000-0000-4000-8000-000000000001', quantity: 0 }] }).success, false, 'quantity 0 ditolak');
  });

  it('checkoutCashBody menerima discount NOMINAL dan PERCENT', () => {
    const base = { items: [{ productId: '00000000-0000-4000-8000-000000000001', quantity: 1 }], cashReceived: 50_000 };
    assert.equal(checkoutCashBody.safeParse({ ...base, discount: { type: 'NOMINAL', value: 1_000 } }).success, true);
    assert.equal(checkoutCashBody.safeParse({ ...base, discount: { type: 'PERCENT', value: 10 } }).success, true);
    assert.equal(checkoutCashBody.safeParse({ ...base, discount: 1_000 }).success, false, 'flat integer ditolak');
    assert.equal(checkoutCashBody.safeParse({ ...base, discount: { type: 'INVALID', value: 10 } }).success, false, 'tipe tidak valid ditolak');
  });

  it('reportRangeQuery menolak dateTo sebelum dateFrom', () => {
    assert.equal(reportRangeQuery.safeParse({ dateFrom: '2026-12-01', dateTo: '2026-12-10' }).success, true);
    assert.equal(reportRangeQuery.safeParse({}).success, true, 'tanpa parameter valid');
    assert.equal(reportRangeQuery.safeParse({ dateFrom: '2026-12-10', dateTo: '2026-12-01' }).success, false, 'dateTo < dateFrom ditolak');
  });
});

describe('M5 jendela refund WIB (POS-10)', () => {
  it('memperbolehkan refund dalam 7 hari kalender WIB', () => {
    // completedAt = hari ini WIB, refund sekarang → masih boleh
    const now = new Date();
    assert.equal(withinDaysWib(now, now, 7), true, 'hari yang sama boleh');

    // completedAt = 7 hari yang lalu (awal hari WIB) → masih dalam batas
    const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
    assert.equal(withinDaysWib(sevenDaysAgo, now, 7), true, '7 hari masih boleh');

    // completedAt = 8 hari yang lalu → sudah melewati batas
    const eightDaysAgo = new Date(now.getTime() - 8 * 24 * 60 * 60 * 1000);
    assert.equal(withinDaysWib(eightDaysAgo, now, 7), false, '8 hari sudah terlambat');
  });
});
