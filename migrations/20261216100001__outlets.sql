-- migrate:up
-- M9 (PRD v2.2 §3.15) — multi-outlet, tahap aditif. Kolom outlet_id dibuat NULLABLE dulu;
-- backfill mengisinya, lalu migrasi lanjutan menjadikan NOT NULL + drop constraint lama.

-- Outlet: unit cabang milik merchant. NMID/QRIS statis/rekening pencairan/kasir per outlet (BC-48/50/52, CSH-04).
CREATE TABLE outlets (
  id VARCHAR2(36) PRIMARY KEY,
  merchant_id VARCHAR2(36) NOT NULL,
  code VARCHAR2(10) NOT NULL,
  name VARCHAR2(40) NOT NULL,
  display_name_qris VARCHAR2(25),
  address VARCHAR2(500),
  city_code VARCHAR2(20),
  latitude NUMBER(9,6),
  longitude NUMBER(9,6),
  nmid VARCHAR2(30),
  settlement_account_id VARCHAR2(36),
  status VARCHAR2(10) DEFAULT 'ACTIVE' NOT NULL CHECK (status IN ('ACTIVE','INACTIVE')),
  is_primary NUMBER(1) DEFAULT 0 NOT NULL CHECK (is_primary IN (0,1)),
  settlement_last_run_at TIMESTAMP,
  version NUMBER(10) DEFAULT 1 NOT NULL,
  created_at TIMESTAMP DEFAULT SYS_EXTRACT_UTC(SYSTIMESTAMP) NOT NULL,
  updated_at TIMESTAMP DEFAULT SYS_EXTRACT_UTC(SYSTIMESTAMP) NOT NULL,
  CONSTRAINT fk_outlets_merchant FOREIGN KEY (merchant_id) REFERENCES merchants (id),
  CONSTRAINT fk_outlets_settlement_acct FOREIGN KEY (settlement_account_id) REFERENCES sim_accounts (id)
);
CREATE UNIQUE INDEX ux_outlets_code ON outlets (code);
CREATE UNIQUE INDEX ux_outlets_nmid ON outlets (nmid);
CREATE UNIQUE INDEX ux_outlets_merchant_name ON outlets (merchant_id, name);
CREATE INDEX ix_outlets_merchant ON outlets (merchant_id);

-- Riwayat perubahan outlet, append-only (OUT-08). Rekening di before/after_json sudah termasking.
CREATE TABLE outlet_change_history (
  id VARCHAR2(36) PRIMARY KEY,
  outlet_id VARCHAR2(36) NOT NULL,
  change_type VARCHAR2(20) NOT NULL
    CHECK (change_type IN ('CREATE','UPDATE','CHANGE_ACCOUNT','DEACTIVATE','ACTIVATE')),
  before_json CLOB,
  after_json CLOB,
  actor VARCHAR2(100),
  otp_verified_at TIMESTAMP,
  created_at TIMESTAMP DEFAULT SYS_EXTRACT_UTC(SYSTIMESTAMP) NOT NULL,
  CONSTRAINT fk_outlet_hist_outlet FOREIGN KEY (outlet_id) REFERENCES outlets (id)
);
CREATE INDEX ix_outlet_hist_outlet ON outlet_change_history (outlet_id, created_at);

-- Kolom outlet_id NULLABLE di tabel transaksi + kasir (diisi backfill, di-NOT NULL-kan kemudian).
ALTER TABLE qris_static ADD (outlet_id VARCHAR2(36));
ALTER TABLE qris_static ADD CONSTRAINT fk_qris_outlet FOREIGN KEY (outlet_id) REFERENCES outlets (id);
ALTER TABLE payments ADD (outlet_id VARCHAR2(36));
ALTER TABLE payments ADD CONSTRAINT fk_payments_outlet FOREIGN KEY (outlet_id) REFERENCES outlets (id);
ALTER TABLE orders ADD (outlet_id VARCHAR2(36));
ALTER TABLE orders ADD CONSTRAINT fk_orders_outlet FOREIGN KEY (outlet_id) REFERENCES outlets (id);
ALTER TABLE settlements ADD (outlet_id VARCHAR2(36));
ALTER TABLE settlements ADD CONSTRAINT fk_settlements_outlet FOREIGN KEY (outlet_id) REFERENCES outlets (id);
ALTER TABLE stock_history ADD (outlet_id VARCHAR2(36));
ALTER TABLE stock_history ADD CONSTRAINT fk_stockhist_outlet FOREIGN KEY (outlet_id) REFERENCES outlets (id);
ALTER TABLE users ADD (outlet_id VARCHAR2(36));
ALTER TABLE users ADD CONSTRAINT fk_users_outlet FOREIGN KEY (outlet_id) REFERENCES outlets (id);

-- migrate:down
ALTER TABLE users DROP CONSTRAINT fk_users_outlet;
ALTER TABLE users DROP (outlet_id);
ALTER TABLE stock_history DROP CONSTRAINT fk_stockhist_outlet;
ALTER TABLE stock_history DROP (outlet_id);
ALTER TABLE settlements DROP CONSTRAINT fk_settlements_outlet;
ALTER TABLE settlements DROP (outlet_id);
ALTER TABLE orders DROP CONSTRAINT fk_orders_outlet;
ALTER TABLE orders DROP (outlet_id);
ALTER TABLE payments DROP CONSTRAINT fk_payments_outlet;
ALTER TABLE payments DROP (outlet_id);
ALTER TABLE qris_static DROP CONSTRAINT fk_qris_outlet;
ALTER TABLE qris_static DROP (outlet_id);
DROP TABLE outlet_change_history;
DROP TABLE outlets;
