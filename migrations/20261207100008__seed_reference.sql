-- migrate:up
INSERT INTO ref_business_types (code, name, mcc) VALUES ('FNB', 'Makanan & Minuman', '5812');
INSERT INTO ref_business_types (code, name, mcc) VALUES ('RETAIL', 'Toko Kelontong / Retail', '5399');
INSERT INTO ref_business_types (code, name, mcc) VALUES ('GROCERY', 'Sembako', '5411');
INSERT INTO ref_business_types (code, name, mcc) VALUES ('FASHION', 'Pakaian & Aksesoris', '5651');
INSERT INTO ref_business_types (code, name, mcc) VALUES ('SERVICE', 'Jasa', '7299');

INSERT INTO ref_cities (code, name, qris_label) VALUES ('JKT', 'DKI Jakarta', 'JAKARTA');
INSERT INTO ref_cities (code, name, qris_label) VALUES ('BDG', 'Kota Bandung', 'BANDUNG');
INSERT INTO ref_cities (code, name, qris_label) VALUES ('SBY', 'Kota Surabaya', 'SURABAYA');
INSERT INTO ref_cities (code, name, qris_label) VALUES ('MDN', 'Kota Medan', 'MEDAN');
INSERT INTO ref_cities (code, name, qris_label) VALUES ('DPS', 'Kota Denpasar', 'DENPASAR');

INSERT INTO ref_mdr_tariffs (id, scale, threshold_amount, below_rate, above_rate, effective_from)
  VALUES ('mdr-mikro-20261001', 'MIKRO', 500000, 0, 0.3, DATE '2026-10-01');
INSERT INTO ref_mdr_tariffs (id, scale, threshold_amount, below_rate, above_rate, effective_from)
  VALUES ('mdr-kecil-20261001', 'KECIL', 100000, 0, 0.7, DATE '2026-10-01');
INSERT INTO ref_mdr_tariffs (id, scale, threshold_amount, below_rate, above_rate, effective_from)
  VALUES ('mdr-menengah-20261001', 'MENENGAH', 100000, 0, 0.7, DATE '2026-10-01');

INSERT INTO ref_nominal_limits (id, min_amount, max_amount) VALUES (1, 1, 10000000);

-- migrate:down
DELETE FROM ref_nominal_limits;
DELETE FROM ref_mdr_tariffs;
DELETE FROM ref_cities;
DELETE FROM ref_business_types;
