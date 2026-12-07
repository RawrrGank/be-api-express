-- migrate:up
CREATE TABLE users (
  id VARCHAR2(36) PRIMARY KEY,
  merchant_id VARCHAR2(36),
  role VARCHAR2(20) NOT NULL CHECK (role IN ('OWNER','CASHIER','VERIFIER','SUPER_ADMIN')),
  name VARCHAR2(100) NOT NULL,
  email VARCHAR2(255),
  phone VARCHAR2(20),
  username VARCHAR2(50),
  password_hash VARCHAR2(255) NOT NULL,
  nik_enc VARCHAR2(512),
  nik_hash VARCHAR2(64),
  is_verified NUMBER(1) DEFAULT 0 NOT NULL CHECK (is_verified IN (0,1)),
  is_active NUMBER(1) DEFAULT 1 NOT NULL CHECK (is_active IN (0,1)),
  must_change_password NUMBER(1) DEFAULT 0 NOT NULL CHECK (must_change_password IN (0,1)),
  failed_login_count NUMBER(3) DEFAULT 0 NOT NULL,
  locked_until TIMESTAMP,
  last_login_at TIMESTAMP,
  created_at TIMESTAMP DEFAULT SYS_EXTRACT_UTC(SYSTIMESTAMP) NOT NULL,
  updated_at TIMESTAMP DEFAULT SYS_EXTRACT_UTC(SYSTIMESTAMP) NOT NULL
);
CREATE UNIQUE INDEX ux_users_email ON users (email);
CREATE UNIQUE INDEX ux_users_phone ON users (phone);
CREATE UNIQUE INDEX ux_users_username ON users (username);
CREATE INDEX ix_users_merchant ON users (merchant_id);

CREATE TABLE sessions (
  id VARCHAR2(36) PRIMARY KEY,
  user_id VARCHAR2(36) NOT NULL,
  refresh_token_hash VARCHAR2(128) NOT NULL,
  device VARCHAR2(255),
  ip VARCHAR2(45),
  expires_at TIMESTAMP NOT NULL,
  issued_at TIMESTAMP DEFAULT SYS_EXTRACT_UTC(SYSTIMESTAMP) NOT NULL,
  revoked_at TIMESTAMP,
  CONSTRAINT fk_sessions_user FOREIGN KEY (user_id) REFERENCES users (id)
);
CREATE UNIQUE INDEX ux_sessions_rt ON sessions (refresh_token_hash);
CREATE INDEX ix_sessions_user ON sessions (user_id);

CREATE TABLE login_history (
  id VARCHAR2(36) PRIMARY KEY,
  user_id VARCHAR2(36) NOT NULL,
  logged_at TIMESTAMP DEFAULT SYS_EXTRACT_UTC(SYSTIMESTAMP) NOT NULL,
  device VARCHAR2(255),
  ip VARCHAR2(45),
  CONSTRAINT fk_login_history_user FOREIGN KEY (user_id) REFERENCES users (id)
);
CREATE INDEX ix_login_history_user ON login_history (user_id, logged_at);

-- migrate:down
DROP TABLE login_history;
DROP TABLE sessions;
DROP TABLE users;
