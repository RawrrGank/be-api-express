-- migrate:up
-- Katalog per outlet (revisi BC-51, PRD-11 / PRD v2.4): kategori & produk kini milik satu outlet.
-- Pola M9: kolom aditif nullable + backfill ke outlet utama di sini; NOT NULL & drop index merchant lama
-- di migrasi lanjutan (__catalog_per_outlet_not_null.sql) setelah backfill diverifikasi.
ALTER TABLE categories ADD (outlet_id VARCHAR2(36));
ALTER TABLE categories ADD CONSTRAINT fk_categories_outlet FOREIGN KEY (outlet_id) REFERENCES outlets (id);
ALTER TABLE products ADD (outlet_id VARCHAR2(36));
ALTER TABLE products ADD CONSTRAINT fk_products_outlet FOREIGN KEY (outlet_id) REFERENCES outlets (id);

-- Backfill: katalog lama milik merchant → outlet utama merchant itu (is_primary = 1).
-- Merchant tanpa outlet utama diisi oleh scripts/backfill-outlets.js saat outletnya dibuat.
UPDATE categories c SET c.outlet_id =
  (SELECT o.id FROM outlets o WHERE o.merchant_id = c.merchant_id AND o.is_primary = 1)
  WHERE c.outlet_id IS NULL;
UPDATE products p SET p.outlet_id =
  (SELECT o.id FROM outlets o WHERE o.merchant_id = p.merchant_id AND o.is_primary = 1)
  WHERE p.outlet_id IS NULL;

-- Index unik baru per-outlet, berdampingan dengan ux_*_merchant_* lama (di-drop di migrasi berikutnya).
-- Kunci = NVL(outlet_id, merchant_id): untuk produk/kategori normal memakai outlet_id (unik per outlet),
-- tetapi untuk baris LEGACY ber-outlet_id NULL (sebelum scripts/backfill-outlets.js dijalankan) jatuh ke
-- merchant_id sehingga tetap unik per merchant (perilaku pra-M11) dan TIDAK bentrok lintas-merchant.
-- Produk di-scope active=1 agar reset katalog (PRD-11) bisa menonaktifkan produk ber-riwayat tanpa
-- menghalangi nama/SKU salinan baru; baris nonaktif ber-(NULL, NULL) → tidak diikat index.
CREATE UNIQUE INDEX ux_products_outlet_name ON products (
  CASE WHEN active = 1 THEN NVL(outlet_id, merchant_id) END,
  CASE WHEN active = 1 THEN name END
);
CREATE UNIQUE INDEX ux_products_outlet_sku ON products (
  CASE WHEN active = 1 AND sku IS NOT NULL THEN NVL(outlet_id, merchant_id) END,
  CASE WHEN active = 1 AND sku IS NOT NULL THEN sku END
);
CREATE UNIQUE INDEX ux_categories_outlet_name ON categories (NVL(outlet_id, merchant_id), name);
CREATE INDEX ix_products_outlet ON products (outlet_id);

-- migrate:down
DROP INDEX ix_products_outlet;
DROP INDEX ux_categories_outlet_name;
DROP INDEX ux_products_outlet_sku;
DROP INDEX ux_products_outlet_name;
ALTER TABLE products DROP CONSTRAINT fk_products_outlet;
ALTER TABLE products DROP (outlet_id);
ALTER TABLE categories DROP CONSTRAINT fk_categories_outlet;
ALTER TABLE categories DROP (outlet_id);
