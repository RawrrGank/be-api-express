-- migrate:up
CREATE TABLE qris_static (
  id VARCHAR2(36) PRIMARY KEY,
  merchant_id VARCHAR2(36) NOT NULL,
  qr_string CLOB NOT NULL,
  nmid VARCHAR2(30),
  mid VARCHAR2(30),
  mcc VARCHAR2(4),
  city VARCHAR2(15),
  created_at TIMESTAMP DEFAULT SYS_EXTRACT_UTC(SYSTIMESTAMP) NOT NULL,
  CONSTRAINT fk_qris_merchant FOREIGN KEY (merchant_id) REFERENCES merchants (id)
);
CREATE UNIQUE INDEX ux_qris_merchant ON qris_static (merchant_id);

CREATE TABLE payments (
  id VARCHAR2(36) PRIMARY KEY,
  merchant_id VARCHAR2(36) NOT NULL,
  order_id VARCHAR2(36),
  source VARCHAR2(20) NOT NULL CHECK (source IN ('STATIC_QRIS','TERIMA_PEMBAYARAN','POS')),
  method VARCHAR2(10) NOT NULL CHECK (method IN ('CASH','QRIS')),
  amount NUMBER(12) NOT NULL,
  status VARCHAR2(15) DEFAULT 'PENDING' NOT NULL
    CHECK (status IN ('PENDING','SUCCESS','EXPIRED','CANCELLED','NEEDS_REVIEW')),
  reference_no VARCHAR2(64),
  partner_reference_no VARCHAR2(64),
  validity_period TIMESTAMP,
  mdr_amount NUMBER(12),
  net_amount NUMBER(12),
  notes VARCHAR2(500),
  created_at TIMESTAMP DEFAULT SYS_EXTRACT_UTC(SYSTIMESTAMP) NOT NULL,
  completed_at TIMESTAMP,
  callback_received_at TIMESTAMP,
  CONSTRAINT fk_payments_merchant FOREIGN KEY (merchant_id) REFERENCES merchants (id)
);
CREATE INDEX ix_payments_merchant ON payments (merchant_id, created_at);
CREATE INDEX ix_payments_order ON payments (order_id);
CREATE UNIQUE INDEX ux_payments_partnerref ON payments (partner_reference_no);

CREATE TABLE webhook_log (
  id VARCHAR2(36) PRIMARY KEY,
  external_id VARCHAR2(128),
  reference_no VARCHAR2(64),
  partner_reference_no VARCHAR2(64),
  result VARCHAR2(20),
  raw_body CLOB,
  received_at TIMESTAMP DEFAULT SYS_EXTRACT_UTC(SYSTIMESTAMP) NOT NULL
);
CREATE UNIQUE INDEX ux_webhook_external ON webhook_log (external_id);

-- migrate:down
DROP TABLE webhook_log;
DROP TABLE payments;
DROP TABLE qris_static;
