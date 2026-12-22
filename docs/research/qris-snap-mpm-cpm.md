# Riset: QRIS, SNAP API, dan Mode MPM vs CPM

Tanggal: 23 Des 2026 · Status: **riset + dasar implementasi QR-16 (QRIS CPM)**. Dokumen ini dipakai sebagai bahan belajar sekaligus acuan kontrak penyedia/simulator.

## 1. Ringkasan

- **QRIS punya dua mode arah**: **MPM** (Merchant Presented Mode — merchant menampilkan QR, pelanggan memindai) dan **CPM** (Customer/Consumer Presented Mode — pelanggan menampilkan QR, **merchant yang memindai**). QRIS modern di aplikasi merchant bank umumnya menyediakan keduanya.
- Sistem ini **sudah** punya MPM (statis QR-02/07 & dinamis QR-03/09) dengan alur *push* (penyedia mengirim callback webhook). **QR-16** menambah CPM dengan alur *pull* (backend memanggil penyedia, hasil sinkron).
- CPM membalik peran integrasi: **tidak ada webhook masuk**. Backend memanggil SNAP `qr-cpm-payment` membawa string QR pelanggan hasil scan, dan menerima `latestTransactionStatus` (`00` sukses / `03` pending / `06` gagal) secara sinkron; pending dituntaskan via `qr-cpm-query`.
- CPM cocok untuk transaksi cepat/antre (retail modern, parkir, transport) — persis positioning Bank Indonesia, Livin' Merchant, dan GoPay Merchant.

## 2. MPM vs CPM

| Aspek | MPM (sudah ada) | CPM (QR-16, baru) |
|---|---|---|
| Siapa menampilkan QR | Merchant (stiker/ layar) | **Pelanggan** (aplikasi bank/e-wallet) |
| Siapa memindai | Pelanggan (HP-nya) | **Merchant** (kamera/scanner kasir) |
| Isi QR | Data merchant: NMID, nama, kota, MCC, (dinamis: nominal tag 54, partnerReferenceNo tag 62) | Token pembayar **sekali pakai**, expiry pendek (mirip nomor kartu dinamis). **Bukan** data merchant |
| Arah penyelesaian | *Push*: penyedia → backend (webhook `qr-mpm-payment-notify`) | *Pull*: backend → penyedia (`qr-cpm-payment`), hasil sinkron |
| Verifikasi tanda tangan | HMAC **inbound** (backend memverifikasi callback) | Tanda tangan **outbound** (backend menandatangani panggilan) |
| Masa berlaku | QR dinamis 15 menit (QR-03) | Sangat pendek, dikelola sisi pembayar; backend tak menyimpan QR |
| Target | Umum (warung, toko) | Transaksi cepat & volume tinggi: retail modern, parkir, transport |

Keamanan CPM: QR pelanggan adalah **kredensial pembayaran**. Hanya boleh ditunjukkan ke merchant untuk dipindai, dan backend **tidak pernah mempersist** `qrContent`.

## 3. SNAP BI (Standar Nasional Open API Pembayaran)

SNAP (PADG No. 23/15/PADG/2021) adalah standar Bank Indonesia untuk open API pembayaran yang mengikat PJP berizin. Header umum: `X-TIMESTAMP`, `X-SIGNATURE`, `X-PARTNER-ID`/`X-CLIENT-KEY`, `X-EXTERNAL-ID` (idempotensi), dan `Authorization: Bearer` (access token B2B).

| Layanan | Service Code | Endpoint | Arah | Dipakai sistem |
|---|---|---|---|---|
| QR MPM Generate | 50 | `.../v1.0/qr/qr-mpm-generate` | backend membuat QR | lokal (buildDynamicEmv) |
| QR MPM Notify | — | `.../v1.0/qr-mpm-payment-notify` | penyedia → backend (push) | QR-05 (webhook) |
| QR MPM Query | 47 | `.../v1.0/qr/qr-mpm-query` | backend → penyedia | POS-14, QR-06 (inquiry) |
| **QR CPM Payment** | **60** | `.../v1.0/qr/qr-cpm-payment` | **backend → penyedia** | **QR-16 (baru)** |
| **QR CPM Query** | **60** | `.../v1.0/qr/qr-cpm-query` | backend → penyedia | **QR-16 (baru)** |

Tanda tangan panggilan keluar di sistem ini (sama dengan `qr-mpm-query` yang sudah jalan):
`X-SIGNATURE = base64(HMAC-SHA512(QRIS_WEBHOOK_SECRET, "POST:{path}::{hex(sha256(minifyBody))}:{X-TIMESTAMP}"))`.

### Field CPM Payment (Service Code 60)

Request (field utama; selaraskan nama final ke spec simulator sebelum rilis):
- `partnerReferenceNo` — ID transaksi di sisi kita (≤64 char).
- `qrContent` / `QRContent` — string QR pelanggan hasil scan (≤512 char).
- `amount` — `{ value: "10000.00", currency: "IDR" }`.
- `merchantId` — identitas merchant (sistem ini mengirim NMID outlet).

Response:
- `responseCode` (SNAP `200xx` = envelope sukses), `latestTransactionStatus` — `00` sukses, `03` pending, `06` gagal.
- `referenceNo`, `paidTime`, `amount`, `additionalInfo.issuerName`, `additionalInfo.issuerRrn`.

> **Catatan verifikasi**: portal resmi BI (`apidevportal.bi.go.id`) dan beberapa PJP menolak akses otomatis saat riset ini; nama field di atas dirangkum dari dokumentasi PJP (Finpay, Paydia, DANA) dan pustaka SDK. **Kunci ke spec simulator** sebelum implementasi final — seperti ASUMSI yang sudah ditulis di `src/lib/qris-provider.js`.

## 4. Studi kompetitor

| Aplikasi | Dukungan CPM | Catatan | Sumber |
|---|---|---|---|
| **Livin' Merchant (Mandiri)** | Ya | Sisi pembayar: menu QRIS → "Tampilkan QR Pembayaran" → EPIN → QR sekali pakai → merchant memindai. **Limit Rp5.000.000/hari & per transaksi.** Penekanan: QR hanya ditunjukkan ke merchant | [Livin' S&K QR](https://www.bankmandiri.co.id/en/livin/syarat-dan-ketentuan/penggunaan-fitur-qr), [cara bayar](https://www.bankmandiri.co.id/en/livin/edukasi/cara-transaksi-menggunakan-qr-bayar) |
| **GoPay Merchant** | Ya | Aplikasi kasir punya fitur **"QRIS Scan"**: kasir input nominal lalu memindai QR pelanggan; hasil sukses/gagal dikonfirmasi real-time | [GoPay cara kerja QRIS](https://gopay.co.id/blog/cara-kerja-qris), [terima pembayaran](https://gopay.co.id/bantuan-merchant/pembayaran-qris/cara-menerima-pembayaran-qris) |
| Bank Indonesia | Mendorong CPM | Diarahkan untuk transaksi berkecepatan tinggi: transport, parkir, ritel modern | [BI QRIS](https://www.bi.go.id/id/fungsi-utama/sistem-pembayaran/ritel/kanal-layanan/qris/default.aspx) |

Pola konsisten: **kasir ketik nominal → pindai QR pelanggan → hasil instan**. Tidak ada "tunggu 15 menit" seperti QR dinamis MPM. Batas CPM Rp5 juta diadopsi sebagai default `CPM_MAX_AMOUNT`.

## 5. Penerapan di sistem ini (QR-16)

- Endpoint `POST /qris/cpm` (OWNER + CASHIER; CASHIER dikunci ke outlet penempatannya). Body: `amount`, `qrContent`, `outletId?`, `note?`.
- Alur service (`createCpmPayment`): buat `Payment` PENDING (`qrMode=CPM`, `source=TERIMA_PEMBAYARAN`, tanpa `qrString`/`validityPeriod`) → panggil penyedia `cpmPayment` → `00` SUCCESS (`settleSuccess`, MDR & order sama dengan MPM), `06` FAILED, `03` poll `cpmQuery` singkat lalu PENDING. Penyedia timeout/upstream → tetap PENDING (hindari dobel debit).
- Job kedaluwarsa (QR-06) diperluas: transaksi CPM PENDING di-query ulang; `00`→SUCCESS, `06` atau umur > `CPM_PENDING_TTL_SEC` → FAILED.
- Status baru **FAILED** (BC-40) khusus CPM; MPM tak berubah. Data model menambah kolom `payments.qr_mode`.
- Config: `CPM_MAX_AMOUNT` (default 5.000.000), `CPM_PENDING_TTL_SEC` (120), `CPM_SYNC_POLL_ATTEMPTS` (3).

## 6. Dampak ke simulator (kontrak untuk tim simulator/frontend)

Pada final project, penyedia QRIS diperankan **simulator eksternal** (`wondr-qris-simulator`). Untuk CPM, simulator berperan sebagai **acquirer** (kebalikan dari webhook MPM):

1. **Sisi nasabah (dompet)**: generator **QR CPM sekali pakai** (token + expiry pendek) di UI nasabah, menampilkan saldo (SIM-04). Nasabah menekan "Tampilkan QR".
2. **Sisi acquirer (endpoint baru yang dipanggil backend)**:
   - `POST /snap/v1.0/qr/qr-cpm-payment` — verifikasi `X-SIGNATURE` (HMAC-SHA512 dengan `QRIS_WEBHOOK_SECRET`, string `POST:{path}::{hex(sha256(body))}:{X-TIMESTAMP}`), parse `qrContent` → identifikasi rekening nasabah → cek & **debit saldo** → balas sinkron `responseCode` 200xx + `latestTransactionStatus` (`00` saldo cukup, `06` saldo kurang/token tidak valid, `03` bila ingin menguji jalur pending) + `referenceNo` + `additionalInfo.issuerName/issuerRrn`.
   - `POST /snap/v1.0/qr/qr-cpm-query` — balas status transaksi untuk polling penyelesaian.

**Alur uji end-to-end CPM**: nasabah "Tampilkan QR" di simulator → string QR disalin → dimasukkan di sisi kasir (frontend merchant) → backend `POST /qris/cpm` → simulator debit & balas `00` → backend `settleSuccess` → transaksi tampil `SUCCESS` di mutasi, ikut MDR & settlement.

## 7. Sumber

- [BI SNAP — CPM (Transfer Debit)](https://apidevportal.bi.go.id/snap/api-services/transfer-debit/cpm) · [BI SNAP — MPM (Transfer Kredit)](https://apidevportal.bi.go.id/snap/api-services/transfer-credit/mpm)
- [DANA — CPM Payment](https://dashboard.dana.id/api-docs-v2/api/qris-acquirer/cpm-payment) · [Finpay — CPM/TAP Payment](https://docs.finpay.id/finpay-pg/snap/qris-tap-aggregator/cpm-tap-payment) · [Paydia — Payment QR MPM](https://docs-snap.paydia.id/snap-api/payment-qr-mpm/v1.0.0/)
- [infoekonomi — QRIS CPM vs MPM](https://infoekonomi.id/2026/11/mengenal-qris-cpm-dan-bedanya-dengan-qris-mpm-cara-bayar-praktis-tanpa-perlu-input-nominal/)
- [Livin' Merchant — S&K Fitur QR](https://www.bankmandiri.co.id/en/livin/syarat-dan-ketentuan/penggunaan-fitur-qr) · [GoPay — Cara Kerja QRIS](https://gopay.co.id/blog/cara-kerja-qris)
- [Bank Indonesia — QRIS](https://www.bi.go.id/id/fungsi-utama/sistem-pembayaran/ritel/kanal-layanan/qris/default.aspx)
