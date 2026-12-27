# Strategi Testing — wondr Merchant API

> Uji **berbasis risiko**, bukan jumlah. Stack mengikuti boilerplate: **`node --test`** (native) + **supertest**
> (integrasi HTTP), **c8** (coverage), **ESLint** (statis), **Redocly** (lint kontrak), **gitleaks** (scan rahasia).
> Rahasia tidak pernah masuk kode/commit.

## 1. Lapisan uji
| Lapisan | Cakupan | Alat |
|---|---|---|
| **Statis** | Lint kode, (opsional) typecheck JSDoc, **lint kontrak OpenAPI**, scan rahasia | ESLint, `tsc --checkJs` (opsional), `redocly lint`, gitleaks |
| **Unit** | Logika murni tanpa I/O: pembulatan uang (BC-15), batas WIB (BC-38), TLV/CRC16 QRIS (QR-01), tanda tangan SNAP (QR-05), state machine status (BC-06/22/40), MDR (QR-08), generasi username kasir; M9: generator kode outlet & NMID (BC-49), hash payload perubahan outlet, ringkasan digest settlement per outlet | `node:test` |
| **Integrasi** | Endpoint + DB uji nyata: auth, otorisasi/isolasi, alur pengajuan, pembayaran/webhook, checkout/konkurensi, laporan | `node:test` + **supertest** + Oracle uji (dari migrasi) + Redis |
| **Manual / e2e** | Hal yang hanya terbukti manual: simulator webhook end-to-end, signed URL R2, push FCM, unduh PDF/CSV | checklist manual |

**Dijalankan di CI** (per push/PR): statis + unit + integrasi. Manual/e2e = sebelum rilis.

## 2. Peta risiko → uji (utamakan yang mahal bila salah)
| Risiko | Dampak | Dijaga uji |
|---|---|---|
| **Bypass auth / forge token** | Akses tanpa hak | Unit: verifikasi JWT (exp, sig, secret salah). Integrasi: tanpa/salah token → 401 |
| **Kebocoran lintas-merchant (BC-31)** | Data merchant lain bocor | Integrasi: user merchant A akses resource B → **404** |
| **Otorisasi peran longgar** | Kasir akses menu OWNER | Integrasi: CASHIER → **403** pada endpoint OWNER; VERIFIER tak bisa endpoint merchant |
| **Integritas callback / idempotensi (QR-05/13/14)** | Double-credit / status salah | Unit: verifikasi HMAC-SHA512 & nominal-match. Integrasi: callback ganda `X-EXTERNAL-ID` → proses **sekali**; callback telat → **NEEDS_REVIEW** |
| **Korupsi / negatif stok & reservasi (BC-23)** | Oversell, stok salah | Unit: hitung `available = stok − reservasi PENDING`. Integrasi: **balapan checkout** (row lock → hanya 1 sukses, lain INSUFFICIENT_STOCK) |
| **Stok per outlet bocor / salah outlet (M10: BC-51, PRD-10, POS-18)** | Penjualan outlet A memotong stok outlet B; kasir mengubah stok outlet lain | Integrasi `pos-outlet-stock.test.js`: stok awal → outlet utama; IN di outlet B tidak mengubah outlet A; checkout/cancel QRIS/refund kasir B hanya mengubah stok B; keranjang di B tidak memakai stok A; CASHIER IN selalu ke outletnya (`outletId` diabaikan), ADJUSTMENT → **403**; balapan dua kasir di stok terakhir outlet → tepat 1 sukses; `outletId` merchant lain → **404**; produk menjadi tanpa stok → stok semua outlet 0 dengan satu riwayat per outlet |
| **Paket memotong stok salah / oversell komponen (M12: PRD-12, BC-54)** | Komponen terjual melebihi stok, stok outlet lain terpotong, atau baris stok fiktif untuk paket | Unit: stok turunan `FLOOR(MIN(stok ÷ qty))` (komponen unlimited diabaikan, semua unlimited, qty > 1). Integrasi: checkout paket memotong stok komponen **hanya** di outlet order; paket + produk satuan yang sama dijumlah; komponen kurang → **422 INSUFFICIENT_STOCK** menyebut komponennya; balapan stok komponen terakhir → hanya 1 sukses; cancel/expiry/refund mengembalikan stok komponen dan **tidak** membuat baris `outlet_product_stock` untuk paket; adjust stok paket → **409**; isi paket berubah di tengah checkout → **409 CONFLICT** |
| **Laporan paket terhitung ganda / titik buta (M12: POS-08/11, BC-56)** | Omzet atau laba per produk keliru | Unit: alokasi pendapatan (Σ alokasi = harga paket persis, sisa pembulatan ke komponen terbesar, semua harga 0 → proporsi qty). Integrasi: Σ `total` komponen = `total` paket; Σ `productBreakdown.total` + produk satuan tidak melebihi `grossSales`; `topProducts` memuat qty lewat paket; HPP paket = HPP komponen, baris paket tidak ikut; mengubah paket tidak mengubah order lama (BC-24) |
| **Integritas katalog paket (M12: BC-55, PRD-11)** | Paket menunjuk produk terhapus, komponen lintas outlet, atau paket laku hilang saat reset | Integrasi: komponen outlet lain / nonaktif / paket lain / < 2 → **422** per `components.<i>.productId`; hapus komponen paket mana pun → **409 PRODUCT_USED_IN_BUNDLE**; nonaktif komponen paket aktif → **409 PRODUCT_USED_IN_BUNDLE**; aktifkan paket berkomponen nonaktif → **409 PRODUCT_INACTIVE**; `ever_sold` terisi untuk paket & komponen; komponen yang terjual lewat paket tetap tak bisa dihapus walau sudah dikeluarkan dari paket (BC-25, `order_items`); paket dengan `outletIds` > 1 outlet → **422**; salin katalog membawa paket dengan komponen terpetakan ke id baru, paket berkomponen nonaktif dilewati, reset menonaktifkan paket yang pernah laku dan tidak gagal FK |
| **Catatan item hilang / menempel di baris salah (M14: POS-02/06)** | Pesanan dibuat keliru; struk tidak memuat permintaan pelanggan | Unit: trim & batas 40 karakter. Integrasi: tunai/QRIS (`pos.test.js`) dan CPM termasuk replay `requestId` (`payments.test.js`) → catatan muncul di respons, detail, struk; paket menyimpannya hanya di baris `BUNDLE` (`pos-bundle.test.js`) |
| **CPM: dobel debit / uang tanpa catatan / stok menggantung (QR-16, POS-19)** | Pelanggan terdebit dua kali; terdebit tetapi order batal; stok tertahan selamanya | Integrasi `payments.test.js`: `requestId` sama paralel → satu order & satu tagihan; batal CPM PENDING → **409**; 06/TTL → order CANCELLED & stok kembali tepat sekali; timeout/5xx tetap PENDING; transaksi tak dikenal penyedia → FAILED setelah TTL; stok kurang/lewat batas → 422 tanpa memanggil penyedia |
| **Template catatan outlet lain terbuka lewat Firebase (POS-20)** | Kasir/merchant lain membaca atau mengubah template outlet; kredensial Firebase bocor ke log | Unit `firebase-token.test.js`: tanda tangan & isi token, umur 5 menit, kredensial kosong/rusak → tidak crash. Integrasi `firebase-token.test.js`: outlet merchant lain → **404**; kasir minta outlet lain → **403 FORBIDDEN**; outlet nonaktif → 409 (OWNER) / 403 (CASHIER); tanpa kredensial → **503** |
| **Pembulatan uang (BC-15)** | Selisih rupiah | Unit: round half-up untuk nominal, diskon, MDR |
| **Transisi status tak sah (BC-06/22)** | State machine bocor | Unit: tabel transisi. Integrasi: transisi ilegal → **409 INVALID_STATUS_TRANSITION** |
| **APPROVE tidak atomik (QR-01)** | Merchant ACTIVE tanpa QRIS / sebaliknya | Integrasi: gagal di tengah → **rollback** penuh (tak ada sisa parsial) |
| **Refund di luar 7 hari WIB (POS-10)** | Refund tak sah | Unit: window WIB. Integrasi: hari ke-8 → ditolak |
| **Analitik salah agregasi (BC-40 / batas WIB)** | Angka dashboard/rekap keliru | Integrasi `analytics.test.js`: hanya SUCCESS dihitung; transaksi seberang tengah malam WIB dikelompokkan ke hari/jam WIB yang benar (repo level, deterministik) |
| **Notifikasi bocor lintas-user / gagal diam-diam** | Notif user lain terbaca; error notif menggagalkan transaksi | Integrasi `notifications.test.js`: PATCH notif milik user lain → **404**; `sendNotification` userId invalid → ditelan (fire-and-forget NOTIF-05); hook `payment.succeeded` → PAYMENT_RECEIVED |
| **Kredit settlement ganda (BC-42)** | Saldo rekening simulasi bertambah dua kali | Integrasi `settlement.test.js`: 3 `settleMerchant` paralel → tepat **1** SUCCESS & saldo sekali; run ulang tanpa pembayaran baru → tidak ada settlement baru |
| **Settlement salah cakupan / hitung (BC-43, STL-02)** | Dana bersih keliru | Unit: `summarizePayments` (bruto, MDR, bersih). Integrasi: CASH, NEEDS_REVIEW, PENDING, order REFUNDED tidak ikut; MDR dipotong; SUSPENDED dilewati; rekening nonaktif → FAILED & ikut siklus berikutnya |
| **Jadwal settlement 5x sehari (STL-01)** | Settlement terlalu sering / tidak jalan / salah batas hari WIB | Unit: `latestWindowAt`/`nextWindowAt` (siang, sebelum 08.00 → 20.00 kemarin, setelah 20.00 → 08.00 besok, tepat di jam jadwal), `isSettlementDue`. Integrasi: sudah diproses setelah jadwal terakhir → dilewati; jadwal terlewat → disettle oleh alur job; `/settlements/upcoming` menunjuk jam jadwal berikutnya |
| **Rekening pencairan tak valid (ONB-12, BC-03/45)** | Dana dicairkan ke rekening salah | Integrasi: nomor tak terdaftar/nonaktif → **422 BANK_ACCOUNT_NOT_FOUND**; dipakai merchant lain → **409 BANK_ACCOUNT_ALREADY_LINKED**; nama beda → ringkasan tidak lengkap / **BANK_ACCOUNT_HOLDER_MISMATCH**; APPROVE mengecek ulang di dalam transaksi |
| **Cek rekening publik bocor data (ONB-13)** | Endpoint tanpa token dipakai menebak nomor rekening/nama/HP | Integrasi: NOT_FOUND/ALREADY_LINKED tanpa data lain; HP beda → tanpa nama; nama selalu termasking; validasi format → 422; rate limit 10/15 mnt per IP. Unit: `maskHolderName` |
| **Menu admin rekening simulasi longgar (SIM-01)** | VERIFIER/OWNER/NASABAH mengelola rekening | Integrasi: VERIFIER & OWNER → **403** di `/backoffice/sim-accounts*` & `/backoffice/settlements*`; NASABAH → **403** di API merchant/backoffice; OWNER → **403** di `/wondr` |
| **Laporan email bocor data (NOTIF-06)** | Nomor rekening utuh di email | Unit: template email hanya memuat rekening termasking & meng-escape HTML. Integrasi: email ke OWNER (outbox uji), notifikasi SETTLEMENT_SUCCESS, `email_sent_at` terisi |
| **Perubahan outlet tanpa OTP / OTP disalahgunakan (M9: OUT-07, BC-53)** | Outlet atau rekening pencairan diganti tanpa persetujuan pemilik | Integrasi `outlets.test.js`: `POST /outlets/changes` tidak mengubah data sebelum confirm; OTP salah → `OTP_INVALID`, 5× salah → hangus; OTP kedaluwarsa / dipakai dua kali → ditolak; OTP dari permintaan A tidak bisa mengonfirmasi permintaan B; permintaan baru menggantikan yang lama; outlet diubah di antara request & confirm → **409 OUTLET_CHANGE_CONFLICT**; kirim ulang > 3 per 15 mnt → `OTP_RESEND_LIMIT`; email OTP & pemberitahuan di outbox uji, rekening termasking |
| **Rekening outlet bukan milik pemilik (M9: OUT-05, BC-03/45)** | Dana outlet dicairkan ke rekening orang lain | Integrasi: rekening NIK lain → **422 BANK_ACCOUNT_NOT_OWNED**; rekening dipakai merchant lain → **409 BANK_ACCOUNT_ALREADY_LINKED**; dua outlet satu merchant boleh rekening sama; rekening/nasabah nonaktif → ditolak; `eligible-accounts` hanya rekening milik NIK OWNER & tanpa saldo |
| **Routing pembayaran ke outlet salah (M9: BC-48, QR-07)** | Uang masuk tercatat di outlet/merchant lain | Integrasi: callback statis dengan NMID outlet B → payment `outlet_id` = B; QRIS dinamis/checkout membawa outlet yang benar; outlet INACTIVE: statis tetap SUCCESS, dinamis/checkout baru → **409 OUTLET_INACTIVE** |
| **Filter per outlet salah agregasi (M9: OUT-09)** | Angka dashboard/laporan per outlet keliru | Integrasi: jumlah angka setiap outlet = angka "Semua outlet" (analytics, mutasi, laporan POS, settlement); `outletId` milik merchant lain → **404** |
| **Kasir menembus outlet lain (M9: AUTH-08, CSH-04, BC-27/31)** | Kasir bertransaksi di outlet yang bukan tempatnya | Integrasi: login kode outlet salah → **401 INVALID_CREDENTIALS** generik + menambah hitungan lockout; outlet INACTIVE → **403 OUTLET_INACTIVE**; body `outletId` dari kasir diabaikan (pakai token); pindah outlet → sesi lama 401; kasir tak bisa reopen/cancel order outlet lamanya |
| **Settlement per outlet ganda / ke rekening salah (M9: STL-02, BC-42/52)** | Kredit ganda atau ke rekening lama | Integrasi: 2 outlet beda rekening → 2 settlement ke rekening masing-masing; confirm CHANGE_ACCOUNT paralel dengan settlement → kredit tepat sekali ke salah satu rekening yang konsisten dengan snapshot; satu outlet FAILED tidak menghentikan outlet lain; satu email digest per merchant per jadwal |
| **Backfill multi-outlet merusak data lama (M9)** | QR tercetak tidak berlaku, transaksi lama hilang dari laporan | Integrasi/skrip: setelah `outlet:backfill --apply`, NMID & `qr_string` outlet utama = nilai lama; semua payment/order/settlement lama punya `outlet_id`; jalankan ulang = idempoten; test lama (merchant satu outlet) tetap hijau |
| **Nasabah multi-rekening (M9: SIM-01/06, BC-45)** | NIK ganda atau data diri tidak konsisten | Integrasi: tambah rekening ke nasabah yang ada → nama pemegang ikut nasabah; NIK sama di SIM-01 → **409 NIK_ALREADY_USED**; NASABAH hanya melihat rekeningnya sendiri (`/wondr/accounts/{id}` milik nasabah lain → 404) |
| **Drift kontrak** | Klien web/mobile rusak | Statis: `redocly lint`. Integrasi: validasi bentuk respons terhadap schema kontrak |
| **Rahasia bocor** | Kredensial di repo | Statis: **gitleaks** gate |

## 3. Konvensi
- **Tiap fitur membawa 3 kasus minimal**: **sukses + penolakan + kosong/galat** (mis. create sukses, duplikat→409, input invalid→400).
- **Nama uji menyebut perilaku**: `menolak login kasir saat POS nonaktif`, bukan `test login 3`.
- **Data uji unik** per test (email/username/kode di-generate) — **jangan andalkan DB bersih**; setiap test idempoten.
- **Eksekusi serial** (`npm test` memakai `--test-concurrency=1`): file integrasi berbagi satu Oracle+Redis, jadi menjalankannya paralel bisa memunculkan kegagalan palsu karena rebutan resource. Serial = deterministik.
- **Isolasi**: integrasi pakai schema/DB uji terpisah (bukan dev/prod); migrasi dijalankan di awal, data uji di-seed per test. Lokal: `docker compose up -d` (Oracle `FREEPDB1` + Redis) → `npm run migrate` → `npm test`.
- **Jangan uji framework**: fokus logika bisnis & kontrak, bukan Express/Zod itu sendiri.

## 4. Rahasia & keamanan
- `.env` sudah gitignored; **tidak ada secret di kode/commit**. CI memakai **GitHub Secrets**.
- **gitleaks** sebagai gate di tiap push/PR; temuan = build gagal.
- Kredensial uji (DB/Redis uji) hanya di CI service containers / `.env.test` lokal (tak di-commit).

## 5. CI (GitHub Actions) — `.github/workflows/ci.yml`
Per **push/PR**, gate wajib hijau sebelum merge:
1. **lint-contract** — `redocly lint` (aktif sekarang).
2. **secret-scan** — gitleaks (aktif sekarang).
3. **quality-test** — `npm ci` → ESLint → `node --test` + **coverage floor via c8** → integrasi dengan **service Oracle + Redis** + migrasi (aktif setelah M0).

- **Coverage sebagai lantai** (floor), mis. mulai 70% baris pada logika bisnis; dinaikkan bertahap.
- **Deploy staging** boleh **otomatis** di `main` setelah gate hijau.
- **Promote produksi = keputusan manual** (GitHub Environment dengan required reviewer); tidak pernah otomatis.

> Catatan: job `quality-test` menjadi bermakna setelah **M0** menambahkan devDeps (`eslint`, `c8`, `supertest`),
> konfigurasi lint, dan test pertama. Gate `lint-contract` & `secret-scan` sudah berfungsi sejak sekarang.

## 6. Perintah
| Perintah | Fungsi |
|---|---|
| `npm run lint:api` | Lint kontrak OpenAPI (Redocly) |
| `npm test` | Jalankan semua uji serial (`node --test --test-concurrency=1`) |
| `npm run test:coverage` *(ditambah M0)* | Uji + laporan coverage (c8) |
| `npm run lint` *(ditambah M0)* | ESLint |
| `npm run mock:api` | Mock server dari kontrak (Prism) — untuk dev paralel |
