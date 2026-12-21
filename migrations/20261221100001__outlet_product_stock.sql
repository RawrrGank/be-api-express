-- migrate:up
-- Stok per outlet (revisi BC-51): katalog & harga tetap per merchant, jumlah stok disimpan per outlet.
-- Baris yang belum ada dianggap stok 0 dan dibuat saat pertama kali ditulis (lihat pos.repository.js).
CREATE TABLE outlet_product_stock (
  id VARCHAR2(36) PRIMARY KEY,
  merchant_id VARCHAR2(36) NOT NULL,
  outlet_id VARCHAR2(36) NOT NULL,
  product_id VARCHAR2(36) NOT NULL,
  stock_current NUMBER(10) DEFAULT 0 NOT NULL CHECK (stock_current >= 0),
  created_at TIMESTAMP DEFAULT SYS_EXTRACT_UTC(SYSTIMESTAMP) NOT NULL,
  updated_at TIMESTAMP DEFAULT SYS_EXTRACT_UTC(SYSTIMESTAMP) NOT NULL,
  CONSTRAINT fk_ops_merchant FOREIGN KEY (merchant_id) REFERENCES merchants (id),
  CONSTRAINT fk_ops_outlet FOREIGN KEY (outlet_id) REFERENCES outlets (id),
  CONSTRAINT fk_ops_product FOREIGN KEY (product_id) REFERENCES products (id)
);
CREATE UNIQUE INDEX ux_ops_outlet_product ON outlet_product_stock (outlet_id, product_id);
CREATE INDEX ix_ops_product ON outlet_product_stock (product_id);

-- Backfill: seluruh stok lama masuk ke outlet utama. Riwayat stok lama sudah ber-outlet_id outlet utama
-- (backfill M9), jadi stock_before/after-nya tetap konsisten. Merchant yang belum punya outlet utama
-- diisi oleh scripts/backfill-outlets.js saat outletnya dibuat.
-- products.stock_current tidak ditulis lagi sejak migrasi ini (deprecated, di-drop di migrasi lanjutan).
INSERT INTO outlet_product_stock (id, merchant_id, outlet_id, product_id, stock_current)
SELECT LOWER(REGEXP_REPLACE(RAWTOHEX(SYS_GUID()), '^(.{8})(.{4})(.{4})(.{4})(.{12})$', '\1-\2-\3-\4-\5')),
       p.merchant_id, o.id, p.id, p.stock_current
  FROM products p
  JOIN outlets o ON o.merchant_id = p.merchant_id AND o.is_primary = 1
 WHERE p.unlimited_stock = 0 AND p.stock_current > 0;

-- migrate:down
DROP TABLE outlet_product_stock;
