-- migrate:up
-- M9: QRIS statis menjadi per-outlet (BC-48). Ganti unik per-merchant → per-outlet agar satu merchant
-- bisa punya beberapa QRIS (satu per outlet). outlet_id NULL tetap diizinkan (banyak NULL di unique index Oracle).
DROP INDEX ux_qris_merchant;
CREATE UNIQUE INDEX ux_qris_outlet ON qris_static (outlet_id);

-- migrate:down
DROP INDEX ux_qris_outlet;
CREATE UNIQUE INDEX ux_qris_merchant ON qris_static (merchant_id);
