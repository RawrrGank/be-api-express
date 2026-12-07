-- migrate:up
CREATE TABLE notifications (
  id VARCHAR2(36) PRIMARY KEY,
  user_id VARCHAR2(36) NOT NULL,
  notif_type VARCHAR2(30) NOT NULL,
  title VARCHAR2(200) NOT NULL,
  body VARCHAR2(1000),
  link VARCHAR2(300),
  is_read NUMBER(1) DEFAULT 0 NOT NULL CHECK (is_read IN (0,1)),
  created_at TIMESTAMP DEFAULT SYS_EXTRACT_UTC(SYSTIMESTAMP) NOT NULL,
  CONSTRAINT fk_notifications_user FOREIGN KEY (user_id) REFERENCES users (id)
);
CREATE INDEX ix_notifications_user ON notifications (user_id, is_read, created_at);

-- migrate:down
DROP TABLE notifications;
