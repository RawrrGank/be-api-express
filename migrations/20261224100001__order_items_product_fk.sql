-- migrate:up
-- BC-25: produk yang pernah terjual tidak bisa dihapus, dijaga juga di DB.
-- NOVALIDATE: baris lama yang produknya telanjur terhapus dibiarkan; baris baru & penghapusan produk tetap dicek.
-- Index wajib: dipakai cek "pernah terjual" dan mencegah lock seluruh tabel saat produk dihapus.
CREATE INDEX ix_orderitems_product ON order_items (product_id);
ALTER TABLE order_items ADD CONSTRAINT fk_orderitems_product FOREIGN KEY (product_id) REFERENCES products (id) ENABLE NOVALIDATE;

-- migrate:down
ALTER TABLE order_items DROP CONSTRAINT fk_orderitems_product;
DROP INDEX ix_orderitems_product;
