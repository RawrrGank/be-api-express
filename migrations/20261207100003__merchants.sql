-- migrate:up
CREATE TABLE merchants (
  id VARCHAR2(36) PRIMARY KEY,
  owner_user_id VARCHAR2(36) NOT NULL,
  status VARCHAR2(20) DEFAULT 'ACTIVE' NOT NULL CHECK (status IN ('ACTIVE','SUSPENDED')),
  business_name VARCHAR2(150) NOT NULL,
  display_name_qris VARCHAR2(25),
  merchant_code VARCHAR2(4),
  mid VARCHAR2(30),
  nmid VARCHAR2(30),
  mcc VARCHAR2(4),
  business_type_code VARCHAR2(20),
  city_code VARCHAR2(20),
  bank_account_enc VARCHAR2(512),
  account_holder_name VARCHAR2(100),
  scale VARCHAR2(10) CHECK (scale IN ('MIKRO','KECIL','MENENGAH')),
  pos_active NUMBER(1) DEFAULT 0 NOT NULL CHECK (pos_active IN (0,1)),
  created_at TIMESTAMP DEFAULT SYS_EXTRACT_UTC(SYSTIMESTAMP) NOT NULL,
  activated_at TIMESTAMP,
  updated_at TIMESTAMP DEFAULT SYS_EXTRACT_UTC(SYSTIMESTAMP) NOT NULL,
  CONSTRAINT fk_merchants_owner FOREIGN KEY (owner_user_id) REFERENCES users (id)
);
CREATE UNIQUE INDEX ux_merchants_code ON merchants (merchant_code);
CREATE UNIQUE INDEX ux_merchants_mid ON merchants (mid);
CREATE UNIQUE INDEX ux_merchants_nmid ON merchants (nmid);
CREATE INDEX ix_merchants_owner ON merchants (owner_user_id);

CREATE TABLE merchant_status_history (
  id VARCHAR2(36) PRIMARY KEY,
  merchant_id VARCHAR2(36) NOT NULL,
  status VARCHAR2(20) NOT NULL CHECK (status IN ('ACTIVE','SUSPENDED')),
  reason VARCHAR2(500),
  actor VARCHAR2(100),
  changed_at TIMESTAMP DEFAULT SYS_EXTRACT_UTC(SYSTIMESTAMP) NOT NULL,
  CONSTRAINT fk_msh_merchant FOREIGN KEY (merchant_id) REFERENCES merchants (id)
);
CREATE INDEX ix_msh_merchant ON merchant_status_history (merchant_id, changed_at);

-- migrate:down
DROP TABLE merchant_status_history;
DROP TABLE merchants;
