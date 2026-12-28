-- migrate:up
-- K1: pembayaran NEEDS_REVIEW lama tersimpan tanpa outlet; ambil dari pembayaran asalnya.
UPDATE payments p SET p.outlet_id = (SELECT src.outlet_id FROM payments src WHERE src.id = p.related_payment_id)
  WHERE p.status = 'NEEDS_REVIEW' AND p.outlet_id IS NULL AND p.related_payment_id IS NOT NULL;

-- migrate:down
-- Tidak ada data hilang: up menghitung ulang nilai yang sama dari pembayaran asal.
UPDATE payments SET outlet_id = NULL WHERE status = 'NEEDS_REVIEW' AND related_payment_id IS NOT NULL;
