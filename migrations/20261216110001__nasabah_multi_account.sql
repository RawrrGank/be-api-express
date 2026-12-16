-- migrate:up
-- M9: identitas nasabah sudah dipindahkan ke NASABAH_PROFILES; beberapa rekening boleh dimiliki satu user.
DROP INDEX ux_sim_accounts_user;
DROP INDEX ux_sim_accounts_nik;
CREATE INDEX ix_sim_accounts_user ON sim_accounts (user_id);

-- migrate:down
DROP INDEX ix_sim_accounts_user;
CREATE UNIQUE INDEX ux_sim_accounts_nik ON sim_accounts (nik_hash);
CREATE UNIQUE INDEX ux_sim_accounts_user ON sim_accounts (user_id);
