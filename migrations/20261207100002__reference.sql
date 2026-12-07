-- migrate:up
CREATE TABLE ref_business_types (
  code VARCHAR2(20) PRIMARY KEY,
  name VARCHAR2(100) NOT NULL,
  mcc VARCHAR2(4) NOT NULL
);

CREATE TABLE ref_cities (
  code VARCHAR2(20) PRIMARY KEY,
  name VARCHAR2(100) NOT NULL,
  qris_label VARCHAR2(15) NOT NULL
);

CREATE TABLE ref_mdr_tariffs (
  id VARCHAR2(36) PRIMARY KEY,
  scale VARCHAR2(10) NOT NULL CHECK (scale IN ('MIKRO','KECIL','MENENGAH')),
  threshold_amount NUMBER(12) NOT NULL,
  below_rate NUMBER(5,3) NOT NULL,
  above_rate NUMBER(5,3) NOT NULL,
  effective_from DATE NOT NULL
);
CREATE INDEX ix_mdr_scale_eff ON ref_mdr_tariffs (scale, effective_from);

CREATE TABLE ref_nominal_limits (
  id NUMBER(1) PRIMARY KEY,
  min_amount NUMBER(12) NOT NULL,
  max_amount NUMBER(12) NOT NULL
);

-- migrate:down
DROP TABLE ref_nominal_limits;
DROP TABLE ref_mdr_tariffs;
DROP TABLE ref_cities;
DROP TABLE ref_business_types;
