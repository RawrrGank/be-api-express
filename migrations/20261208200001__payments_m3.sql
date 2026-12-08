-- migrate:up
-- M3: kolom tambahan pembayaran QRIS.
-- qr_string          : payload QR dinamis (ditampilkan ulang saat order dibuka kembali, POS-17)
-- paid_at            : paidTime dari penyedia (callback/inquiry) — dipakai cek terlambat (QR-03/06)
-- issuer_*           : additionalInfo callback (QR-05)
-- mdr_rate           : tarif MDR (%) yang dipakai saat SUCCESS (QR-08)
-- related_payment_id : catatan NEEDS_REVIEW menunjuk pembayaran asal (QR-13/14)
-- created_by         : pengguna pembuat (OWNER Terima Pembayaran / kasir POS)
ALTER TABLE payments ADD (
  qr_string VARCHAR2(512),
  paid_at TIMESTAMP,
  issuer_name VARCHAR2(100),
  issuer_rrn VARCHAR2(64),
  mdr_rate NUMBER(5,3),
  related_payment_id VARCHAR2(36),
  created_by VARCHAR2(36)
);
CREATE INDEX ix_payments_pending ON payments (status, validity_period);
CREATE INDEX ix_payments_refno ON payments (merchant_id, reference_no);
CREATE INDEX ix_payments_related ON payments (related_payment_id);
CREATE INDEX ix_webhook_refs ON webhook_log (partner_reference_no, reference_no);

-- migrate:down
DROP INDEX ix_webhook_refs;
DROP INDEX ix_payments_related;
DROP INDEX ix_payments_refno;
DROP INDEX ix_payments_pending;
ALTER TABLE payments DROP (qr_string, paid_at, issuer_name, issuer_rrn, mdr_rate, related_payment_id, created_by);
