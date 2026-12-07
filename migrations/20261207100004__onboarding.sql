-- migrate:up
CREATE TABLE applications (
  id VARCHAR2(36) PRIMARY KEY,
  owner_user_id VARCHAR2(36) NOT NULL,
  status VARCHAR2(20) DEFAULT 'DRAFT' NOT NULL
    CHECK (status IN ('DRAFT','SUBMITTED','IN_REVIEW','NEED_REVISION','APPROVED','REJECTED')),
  application_number VARCHAR2(30),
  owner_name VARCHAR2(100),
  owner_nik_enc VARCHAR2(512),
  owner_nik_hash VARCHAR2(64),
  owner_address VARCHAR2(500),
  business_name VARCHAR2(150),
  display_name_qris VARCHAR2(25),
  business_type_code VARCHAR2(20),
  city_code VARCHAR2(20),
  business_address VARCHAR2(500),
  location_lat NUMBER(10,6),
  location_lng NUMBER(10,6),
  monthly_turnover VARCHAR2(40),
  npwp VARCHAR2(20),
  nib VARCHAR2(20),
  bank_account_enc VARCHAR2(512),
  account_holder_name VARCHAR2(100),
  consents_json CLOB,
  revision_fields_json CLOB,
  locked_by VARCHAR2(100),
  revision_deadline TIMESTAMP,
  draft_expires_at TIMESTAMP,
  submitted_at TIMESTAMP,
  decided_at TIMESTAMP,
  created_at TIMESTAMP DEFAULT SYS_EXTRACT_UTC(SYSTIMESTAMP) NOT NULL,
  updated_at TIMESTAMP DEFAULT SYS_EXTRACT_UTC(SYSTIMESTAMP) NOT NULL,
  CONSTRAINT fk_applications_owner FOREIGN KEY (owner_user_id) REFERENCES users (id)
);
CREATE INDEX ix_applications_owner ON applications (owner_user_id);
CREATE INDEX ix_applications_nikhash ON applications (owner_nik_hash);
CREATE INDEX ix_applications_status ON applications (status);

CREATE TABLE application_status_history (
  id VARCHAR2(36) PRIMARY KEY,
  application_id VARCHAR2(36) NOT NULL,
  status VARCHAR2(20) NOT NULL,
  note VARCHAR2(1000),
  actor VARCHAR2(100),
  changed_at TIMESTAMP DEFAULT SYS_EXTRACT_UTC(SYSTIMESTAMP) NOT NULL,
  CONSTRAINT fk_ash_application FOREIGN KEY (application_id) REFERENCES applications (id)
);
CREATE INDEX ix_ash_application ON application_status_history (application_id, changed_at);

CREATE TABLE application_documents (
  id VARCHAR2(36) PRIMARY KEY,
  application_id VARCHAR2(36) NOT NULL,
  doc_type VARCHAR2(20) NOT NULL
    CHECK (doc_type IN ('KTP','SELFIE_KTP','NPWP','NIB','STORE_FRONT','PRODUCT_PHOTO')),
  file_key VARCHAR2(300) NOT NULL,
  file_name VARCHAR2(255),
  content_type VARCHAR2(100),
  size_bytes NUMBER(12),
  review_status VARCHAR2(10) DEFAULT 'PENDING' NOT NULL CHECK (review_status IN ('PENDING','VALID','INVALID')),
  review_note VARCHAR2(1000),
  uploaded_at TIMESTAMP DEFAULT SYS_EXTRACT_UTC(SYSTIMESTAMP) NOT NULL,
  CONSTRAINT fk_appdoc_application FOREIGN KEY (application_id) REFERENCES applications (id)
);
CREATE INDEX ix_appdoc_application ON application_documents (application_id);

-- migrate:down
DROP TABLE application_documents;
DROP TABLE application_status_history;
DROP TABLE applications;
