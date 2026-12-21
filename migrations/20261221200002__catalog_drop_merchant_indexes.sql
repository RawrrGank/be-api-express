-- migrate:up
-- Uniqueness katalog kini murni per-outlet (PRD-11): buang ikatan per-merchant lama.
-- outlet_id sengaja DIBIARKAN nullable (konsisten dengan M9: kolom outlet_id tabel transaksi juga belum
-- di-NOT NULL-kan sampai cutover). Produk/kategori legacy sebelum punya outlet (lihat scripts/backfill-outlets.js)
-- boleh ber-outlet_id NULL sementara; index per-outlet active-scoped tidak mengikat baris NULL.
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
