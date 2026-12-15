-- migrate:up
-- ONB-13: nomor HP yang terdaftar di rekening simulasi wondr, untuk pengecekan rekening + HP sebelum registrasi
-- (POST /onboarding/bank-account/check). Tidak unik dan TIDAK disimpan di users.phone (ux_users_phone akan bentrok
-- dengan nomor HP OWNER yang sama saat registrasi). Format lokal 08…; NULL = rekening lama tanpa data HP.
ALTER TABLE sim_accounts ADD (phone VARCHAR2(20));

-- migrate:down
ALTER TABLE sim_accounts DROP (phone);
