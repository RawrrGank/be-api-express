-- migrate:up
-- Uniqueness katalog kini murni per-outlet (PRD-11): buang ikatan per-merchant lama.
-- outlet_id sengaja DIBIARKAN nullable (konsisten dengan M9: kolom outlet_id tabel transaksi juga belum
-- di-NOT NULL-kan sampai cutover). scripts/backfill-outlets.js menautkan kategori/produk legacy ke outlet
-- utama, jadi jalankan backfill SEBELUM migrasi ini. PERINGATAN: index per-outlet name/SKU tetap mengikat
-- baris ber-outlet_id NULL (kuncinya (NULL, name) non-NULL, jadi terindeks) — dua merchant dengan produk
-- aktif ber-outlet_id NULL & nama sama akan bentrok lintas-merchant. Aman selama backfill tidak menyisakan NULL.
DROP INDEX ux_categories_merchant_name;
DROP INDEX ux_products_merchant_name;
DROP INDEX ux_products_merchant_sku;

-- migrate:down
CREATE UNIQUE INDEX ux_products_merchant_sku ON products (
  CASE WHEN sku IS NULL THEN NULL ELSE merchant_id END,
  CASE WHEN sku IS NULL THEN NULL ELSE sku END
);
CREATE UNIQUE INDEX ux_products_merchant_name ON products (merchant_id, name);
CREATE UNIQUE INDEX ux_categories_merchant_name ON categories (merchant_id, name);
