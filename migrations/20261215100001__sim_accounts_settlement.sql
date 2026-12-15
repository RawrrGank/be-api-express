-- migrate:up
-- PRD 3.14 — simulasi rekening wondr & settlement.
-- Peran NASABAH: CHECK role bawaan USERS tidak bernama (nama sistem), jadi dicari & dihapus lewat PL/SQL,
-- lalu dibuat ulang dengan nama tetap ck_users_role.
BEGIN
  FOR c IN (SELECT constraint_name FROM user_constraints
            WHERE table_name = 'USERS' AND constraint_type = 'C'
              AND UPPER(search_condition_vc) LIKE '%ROLE IN%') LOOP
    EXECUTE IMMEDIATE 'ALTER TABLE users DROP CONSTRAINT ' || c.constraint_name;
  END LOOP;
END;
/
ALTER TABLE users ADD CONSTRAINT ck_users_role
  CHECK (role IN ('OWNER','CASHIER','VERIFIER','SUPER_ADMIN','NASABAH'));

-- Rekening simulasi wondr (SIM-01). Nomor rekening terenkripsi + hash berkunci untuk lookup/unik (BC-46).
CREATE TABLE sim_accounts (
  id VARCHAR2(36) PRIMARY KEY,
  user_id VARCHAR2(36) NOT NULL,
  account_no_enc VARCHAR2(512) NOT NULL,
  account_no_hash VARCHAR2(64) NOT NULL,
  holder_name VARCHAR2(100) NOT NULL,
  balance NUMBER(15) DEFAULT 0 NOT NULL CHECK (balance >= 0),
  status VARCHAR2(10) DEFAULT 'ACTIVE' NOT NULL CHECK (status IN ('ACTIVE','INACTIVE')),
  created_by VARCHAR2(36),
  created_at TIMESTAMP DEFAULT SYS_EXTRACT_UTC(SYSTIMESTAMP) NOT NULL,
  updated_at TIMESTAMP DEFAULT SYS_EXTRACT_UTC(SYSTIMESTAMP) NOT NULL,
  CONSTRAINT fk_sim_accounts_user FOREIGN KEY (user_id) REFERENCES users (id)
);
CREATE UNIQUE INDEX ux_sim_accounts_hash ON sim_accounts (account_no_hash);
CREATE UNIQUE INDEX ux_sim_accounts_user ON sim_accounts (user_id);

-- Settlement per merchant per siklus (STL-02/03). Snapshot rekening tujuan disimpan untuk riwayat.
CREATE TABLE settlements (
  id VARCHAR2(36) PRIMARY KEY,
  merchant_id VARCHAR2(36) NOT NULL,
  sim_account_id VARCHAR2(36),
  status VARCHAR2(10) NOT NULL CHECK (status IN ('SUCCESS','FAILED')),
  period_start TIMESTAMP NOT NULL,
  period_end TIMESTAMP NOT NULL,
  trx_count NUMBER(10) DEFAULT 0 NOT NULL,
  gross_amount NUMBER(15) DEFAULT 0 NOT NULL,
  mdr_amount NUMBER(15) DEFAULT 0 NOT NULL,
  net_amount NUMBER(15) DEFAULT 0 NOT NULL,
  account_no_enc VARCHAR2(512),
  account_holder_name VARCHAR2(100),
  failure_reason VARCHAR2(500),
  actor VARCHAR2(100) NOT NULL,
  email_sent_at TIMESTAMP,
  created_at TIMESTAMP DEFAULT SYS_EXTRACT_UTC(SYSTIMESTAMP) NOT NULL,
  CONSTRAINT fk_settlements_merchant FOREIGN KEY (merchant_id) REFERENCES merchants (id),
  CONSTRAINT fk_settlements_account FOREIGN KEY (sim_account_id) REFERENCES sim_accounts (id)
);
CREATE INDEX ix_settlements_merchant ON settlements (merchant_id, created_at);
CREATE INDEX ix_settlements_created ON settlements (created_at);

-- Mutasi rekening simulasi, append-only (BC-45/BC-33). Satu kredit per settlement (BC-42).
CREATE TABLE sim_account_mutations (
  id VARCHAR2(36) PRIMARY KEY,
  sim_account_id VARCHAR2(36) NOT NULL,
  mutation_type VARCHAR2(20) NOT NULL CHECK (mutation_type IN ('OPENING_BALANCE','SETTLEMENT')),
  amount NUMBER(15) NOT NULL CHECK (amount > 0),
  balance_after NUMBER(15) NOT NULL,
  description VARCHAR2(300),
  settlement_id VARCHAR2(36),
  created_at TIMESTAMP DEFAULT SYS_EXTRACT_UTC(SYSTIMESTAMP) NOT NULL,
  CONSTRAINT fk_sim_mutations_account FOREIGN KEY (sim_account_id) REFERENCES sim_accounts (id),
  CONSTRAINT fk_sim_mutations_settlement FOREIGN KEY (settlement_id) REFERENCES settlements (id)
);
CREATE INDEX ix_sim_mutations_account ON sim_account_mutations (sim_account_id, created_at);
CREATE UNIQUE INDEX ux_sim_mutations_settlement ON sim_account_mutations (settlement_id);

-- Merchant → rekening pencairan simulasi (satu rekening satu merchant, BC-45) + jejak siklus (STL-01).
ALTER TABLE merchants ADD (settlement_account_id VARCHAR2(36), settlement_last_run_at TIMESTAMP);
ALTER TABLE merchants ADD CONSTRAINT fk_merchants_settlement_acct FOREIGN KEY (settlement_account_id) REFERENCES sim_accounts (id);
CREATE UNIQUE INDEX ux_merchants_settlement_acct ON merchants (settlement_account_id);

-- Pembayaran → settlement yang mencakupnya (satu pembayaran satu settlement, BC-42).
ALTER TABLE payments ADD (settlement_id VARCHAR2(36));
ALTER TABLE payments ADD CONSTRAINT fk_payments_settlement FOREIGN KEY (settlement_id) REFERENCES settlements (id);
CREATE INDEX ix_payments_settlement ON payments (settlement_id);
CREATE INDEX ix_payments_unsettled ON payments (merchant_id, status, settlement_id);

-- migrate:down
DROP INDEX ix_payments_unsettled;
DROP INDEX ix_payments_settlement;
ALTER TABLE payments DROP CONSTRAINT fk_payments_settlement;
ALTER TABLE payments DROP (settlement_id);
DROP INDEX ux_merchants_settlement_acct;
ALTER TABLE merchants DROP CONSTRAINT fk_merchants_settlement_acct;
ALTER TABLE merchants DROP (settlement_account_id, settlement_last_run_at);
DROP TABLE sim_account_mutations;
DROP TABLE settlements;
DROP TABLE sim_accounts;
DELETE FROM login_history WHERE user_id IN (SELECT id FROM users WHERE role = 'NASABAH');
DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE role = 'NASABAH');
DELETE FROM notifications WHERE user_id IN (SELECT id FROM users WHERE role = 'NASABAH');
DELETE FROM users WHERE role = 'NASABAH';
ALTER TABLE users DROP CONSTRAINT ck_users_role;
ALTER TABLE users ADD CONSTRAINT ck_users_role CHECK (role IN ('OWNER','CASHIER','VERIFIER','SUPER_ADMIN'));
