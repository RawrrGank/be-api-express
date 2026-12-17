-- migrate:up
-- M9 (PRD v2.2 §3.15) — pisah identitas nasabah (orang) dari rekening (sim_accounts), tahap aditif.
-- Data disalin dari sim_accounts (saat ini 1 rekening per user karena ux_sim_accounts_user).
-- Unik ux_sim_accounts_user & ux_sim_accounts_nik BELUM di-drop di sini — ditunda ke tahap nasabah
-- multi-rekening agar fondasi nol-perubahan-perilaku.
CREATE TABLE nasabah_profiles (
  user_id VARCHAR2(36) PRIMARY KEY,
  nik_enc VARCHAR2(512),
  nik_hash VARCHAR2(64),
  address VARCHAR2(500),
  phone VARCHAR2(20),
  created_at TIMESTAMP DEFAULT SYS_EXTRACT_UTC(SYSTIMESTAMP) NOT NULL,
  updated_at TIMESTAMP DEFAULT SYS_EXTRACT_UTC(SYSTIMESTAMP) NOT NULL,
  CONSTRAINT fk_nasabah_profiles_user FOREIGN KEY (user_id) REFERENCES users (id)
);
CREATE UNIQUE INDEX ux_nasabah_profiles_nik ON nasabah_profiles (nik_hash);

INSERT INTO nasabah_profiles (user_id, nik_enc, nik_hash, address, phone)
SELECT user_id, MAX(nik_enc), MAX(nik_hash), MAX(address), MAX(phone)
FROM sim_accounts
GROUP BY user_id;

-- migrate:down
DROP TABLE nasabah_profiles;
