-- migrate:up
-- Paket produk / bundle (PRD v2.5, PRD-12, BC-54 sampai BC-56). Aditif: data lama otomatis SINGLE.
-- Paket = baris products bertipe BUNDLE; isinya di bundle_components. Paket TIDAK pernah punya baris
-- outlet_product_stock: stoknya diturunkan dari stok komponen (lihat pos.bundle.js).
-- Komponen wajib milik outlet yang sama dengan paket; dijaga di service (CHECK lintas baris tidak bisa di Oracle).
ALTER TABLE products ADD (product_type VARCHAR2(10) DEFAULT 'SINGLE' NOT NULL);
ALTER TABLE products ADD CONSTRAINT ck_products_type CHECK (product_type IN ('SINGLE', 'BUNDLE'));

CREATE TABLE bundle_components (
  bundle_id VARCHAR2(36) NOT NULL,
  component_id VARCHAR2(36) NOT NULL,
  quantity NUMBER(10) NOT NULL CHECK (quantity > 0),
  CONSTRAINT pk_bundle_components PRIMARY KEY (bundle_id, component_id),
  CONSTRAINT fk_bc_bundle FOREIGN KEY (bundle_id) REFERENCES products (id),
  CONSTRAINT fk_bc_component FOREIGN KEY (component_id) REFERENCES products (id),
  CONSTRAINT ck_bc_not_self CHECK (bundle_id <> component_id)
);
CREATE INDEX ix_bundle_components_component ON bundle_components (component_id);

-- Snapshot order: satu baris BUNDLE (harga paket, cost_price NULL) + N baris COMPONENT
-- (parent_item_id = baris BUNDLE, line_total = pendapatan teralokasi, BC-56).
ALTER TABLE order_items ADD (item_type VARCHAR2(10) DEFAULT 'SINGLE' NOT NULL);
ALTER TABLE order_items ADD CONSTRAINT ck_order_items_type CHECK (item_type IN ('SINGLE', 'BUNDLE', 'COMPONENT'));
ALTER TABLE order_items ADD (parent_item_id VARCHAR2(36));
CREATE INDEX ix_order_items_parent ON order_items (parent_item_id);

-- migrate:down
DROP INDEX ix_order_items_parent;
ALTER TABLE order_items DROP (parent_item_id);
ALTER TABLE order_items DROP CONSTRAINT ck_order_items_type;
ALTER TABLE order_items DROP (item_type);
DROP TABLE bundle_components;
ALTER TABLE products DROP CONSTRAINT ck_products_type;
ALTER TABLE products DROP (product_type);
