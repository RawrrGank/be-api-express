-- migrate:up
-- M2: nomor pengajuan REG-YYYYMMDD-NNNN unik (ONB-04); balapan submit ditangani lewat retry di service.
CREATE UNIQUE INDEX ux_applications_number ON applications (application_number);
-- Job pemeliharaan: cari draft kedaluwarsa & revisi lewat batas (ONB-01/06).
CREATE INDEX ix_applications_status_dates ON applications (status, draft_expires_at, revision_deadline);
-- BC-01: satu pemilik satu merchant.
DROP INDEX ix_merchants_owner;
CREATE UNIQUE INDEX ux_merchants_owner ON merchants (owner_user_id);

-- migrate:down
DROP INDEX ux_merchants_owner;
CREATE INDEX ix_merchants_owner ON merchants (owner_user_id);
DROP INDEX ix_applications_status_dates;
DROP INDEX ux_applications_number;
