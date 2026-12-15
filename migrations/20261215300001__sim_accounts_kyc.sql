-- migrate:up
-- SIM-01/ONB-12: data KTP nasabah di rekening simulasi wondr, agar onboarding OWNER mengisi data pemilik otomatis
-- dari rekening pencairan (tanpa input manual). NIK terenkripsi + hash berkunci yang SAMA dengan
-- applications.owner_nik_hash (nikHash), jadi bisa disalin apa adanya & dicek dedup BC-08. Nullable: rekening lama.
ALTER TABLE sim_accounts ADD (nik_enc VARCHAR2(512), nik_hash VARCHAR2(64), address VARCHAR2(500));
-- Satu NIK = satu nasabah simulasi. Oracle tidak mengindeks baris yang semua kolomnya NULL → rekening lama aman.
CREATE UNIQUE INDEX ux_sim_accounts_nik ON sim_accounts (nik_hash);

-- migrate:down
DROP INDEX ux_sim_accounts_nik;
ALTER TABLE sim_accounts DROP (nik_enc, nik_hash, address);
