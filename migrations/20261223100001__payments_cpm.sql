-- migrate:up
-- QR-16: QRIS CPM (merchant memindai QR pelanggan).
--   qr_mode : MPM (merchant menampilkan QR, default semua baris lama) atau CPM.
--   status  : tambah FAILED (CPM ditolak penyedia / TTL habis). CHECK status anonim diganti versi bernama.
ALTER TABLE payments ADD (qr_mode VARCHAR2(3) DEFAULT 'MPM' NOT NULL CHECK (qr_mode IN ('MPM','CPM')));
/
DECLARE
  v_name VARCHAR2(128);
BEGIN
  SELECT constraint_name INTO v_name
  FROM user_constraints
  WHERE table_name = 'PAYMENTS' AND constraint_type = 'C'
    AND search_condition_vc LIKE '%NEEDS_REVIEW%';
  EXECUTE IMMEDIATE 'ALTER TABLE payments DROP CONSTRAINT ' || v_name;
  EXECUTE IMMEDIATE 'ALTER TABLE payments ADD CONSTRAINT ck_payments_status CHECK (status IN (''PENDING'',''SUCCESS'',''EXPIRED'',''CANCELLED'',''NEEDS_REVIEW'',''FAILED''))';
END;
/

-- migrate:down
ALTER TABLE payments DROP CONSTRAINT ck_payments_status;
ALTER TABLE payments ADD CONSTRAINT ck_payments_status CHECK (status IN ('PENDING','SUCCESS','EXPIRED','CANCELLED','NEEDS_REVIEW'));
ALTER TABLE payments DROP (qr_mode);
