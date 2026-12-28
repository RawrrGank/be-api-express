# Implementation Plan — wondr Merchant API

> Rencana implementasi backend yang menurunkan kontrak [`docs/openapi.yaml`](./openapi.yaml) (SSOT).
> Dua dimensi: **milestone** (urutan/dependensi) + **track kepemilikan** (tim 2–3 orang).

## Status Implementasi (per 2026-12-22)

| Milestone | Status | Catatan |
|---|---|---|
| M0 — Fondasi | ✅ Selesai | Oracle/Redis/R2, middleware auth, util uang/WIB/crypto/QRIS, semua migrasi |
| M1 — Auth & Identitas | ✅ Selesai | Register→OTP→login owner+kasir, refresh, logout, password reset, lockout, single-session kasir |
| M2 — Onboarding & Verifikasi | ✅ Selesai | State machine ONB-06, KYC/KYB docs R2, backoffice review+keputusan, APPROVE atomic. Diperluas di M8: validasi rekening pencairan ke rekening simulasi (ONB-12) + cek rekening & HP pra-registrasi (ONB-13) |
| M3 — Pembayaran & QRIS | ✅ Selesai | QRIS statis+dinamis, webhook SNAP HMAC/RSA, idempotensi, job expiry, Terima Pembayaran |
| M4 — POS inti | ✅ Selesai | Katalog, stok+history, low-stock, images, CSV import, kasir full CRUD |
| M5 — Transaksi POS | ✅ Selesai | 11/11 endpoint; discount contract DiscountInput fixed; cart validate, receipt, reports semua selesai |
| M6 — Analitik & Notifikasi | ✅ Selesai | 4 endpoint analitik + 3 endpoint notifikasi + hooks NOTIF-01/05 (semua 7 tipe notifikasi punya emitter). Test hijau lokal (256/256, Oracle+Redis) & CI. 1 keputusan desain + 1 assertion retry ditangguhkan (bukan blocker — lihat "M6 — Status pengujian") |
| M7 — Backoffice & Admin | ✅ Selesai | Reference module: 7 endpoint, semua mounted di /reference |
| M8 — Simulasi rekening wondr & Settlement | ✅ Selesai (BE) | PRD 3.14: 15 endpoint baru, peran NASABAH, settlement 5x sehari (08/11/14/17/20 WIB) + manual, ONB-12, ONB-13, email Brevo (NOTIF-06). Test hijau lokal (299/299). Lihat bagian M8 di §5 |
| M9 — Multi-outlet & nasabah multi-rekening | ✅ Backend selesai & diverifikasi; rollout data & klien pending | PRD v2.2 §3.15 + revisi 3.14: outlet, OTP email, filter/isolasi, kasir per outlet (termasuk bug login-kasir diperbaiki 16 Des), nasabah multi-rekening, dan settlement per outlet. Migrasi aditif dan backfill tersedia; jalankan backfill + aktifkan `CASHIER_LOGIN_REQUIRE_OUTLET` saat klien siap. Lihat bagian M9 di §5 |
| M10 — Stok per outlet | ✅ Backend selesai, di-merge ke `main` (PR #23); klien pending | PRD v2.3: katalog & harga tetap per merchant, jumlah stok per outlet (BC-51 direvisi, PRD-10), kasir boleh stok masuk (POS-18), tanpa transfer antaroutlet. Migrasi `outlet_product_stock` + backfill stok lama ke outlet utama. Test hijau lokal (357/357). Lihat bagian M10 di §5 |
| M11 — Katalog per outlet | ✅ Backend & FE selesai & merged (PR #26 / fe-web #5); multi-outlet add menyusul | PRD v2.4: **katalog, harga, & kategori kini per outlet** (BC-51 direvisi lagi, PRD-11). Produk/kategori milik satu outlet; outlet baru mulai kosong, diisi lewat **salin-ganti-total** (`POST /pos/catalog/copy`, OWNER only) dari outlet lain merchant yang sama. Reset menonaktifkan produk ber-riwayat (bukan hapus) → stok/histori/order utuh. Migrasi `products`/`categories` + `outlet_id` (nullable, pola M9; unik per-outlet active-scoped), backfill ke outlet utama (migrasi + `scripts/backfill-outlets.js`). **Tambah produk ke beberapa outlet sekaligus** lewat `ProductRequest.outletIds[]` (satu baris per outlet, stok awal sama, kategori per outlet by-name). Tanpa sinkronisasi, tanpa mode merge. Test hijau lokal (373/373). |
| M12 — Paket produk (bundle) | ✅ Backend selesai di branch `feat/bundle-produk`, sudah disinkronkan dengan `main` (M11 multi-outlet, M13 CPM, BC-25); klien pending | PRD v2.5: produk `BUNDLE` milik satu outlet berisi ≥ 2 produk SINGLE outlet yang sama (PRD-12, BC-54–56). Stok paket **turunan** dari `outlet_product_stock` komponen, checkout memecah paket ke komponen, snapshot induk + komponen di `order_items` dengan alokasi pendapatan, laporan per paket + rincian per produk. `ever_sold` kini diisi saat checkout (temuan audit #15 tertutup); aturan hapus/reset memakai `order_items` (BC-25 dari `main`). Migrasi `20261222100001__bundle_products.sql`. Test hijau lokal (395/396; satu-satunya gagal = uji OTP paralel di `auth.test.js` yang juga flaky di `main`). Lihat bagian M12 di §5 dan `docs/research/bundle-produk.md` |
| M13 — Checkout POS dengan QRIS CPM | ✅ Backend selesai di branch `feat/pos-checkout-cpm` (belum dirilis); klien pending | PRD v2.6 (POS-19, revisi QR-16/POS-05/BC-34). M12 dipakai paket produk. Lihat §5 |
| M14 — Catatan per item di checkout | ✅ Backend selesai di branch `feat/catatan-item-pos` (belum dirilis) | PRD v2.8 (revisi POS-02/06/07): `items[].note` opsional di checkout tunai, QRIS, dan CPM, tampil di detail order & struk. Lihat §5 |

### M5 — Detail endpoint

| Endpoint | Status |
|---|---|
| `POST /pos/orders/checkout/cash` | ✅ |
| `POST /pos/orders/checkout/qris` | ✅ |
| `GET /pos/orders` | ✅ |
| `GET /pos/orders/{orderId}` | ✅ |
| `GET /pos/orders/{orderId}/receipt` (POS-06) | ✅ |
| `POST /pos/orders/{orderId}/cancel` | ✅ |
| `POST /pos/orders/{orderId}/reopen` | ✅ |
| `POST /pos/orders/{orderId}/refund` | ✅ |
| `POST /pos/cart/validate` (POS-02) | ✅ |
| `GET /pos/reports/sales` (POS-08/11) | ✅ |
| `GET /pos/reports/cashiers` (POS-12) | ✅ |

Catatan teknis M5:
- **Stock model**: deduct immediately saat order dibuat (SALE), release saat cancel/expire (RELEASE), kembalikan saat refund (REFUND). Sejak M10 semua pergerakan memakai stok **outlet order** di `outlet_product_stock`; `products.stock_current` deprecated (tidak ditulis lagi).
- **Webhook cross-module**: `payments.service.closePayment` memanggil `posRepo.releaseOrderStock` untuk expired/cancel via webhook/job.
- **Konkurensi order number**: retry 3× bila `UX_ORDERS_MERCHANT_NUMBER` collision; row lock baris `products` lalu baris `outlet_product_stock` (urut `product_id`) saat checkout — urutan kunci sama di checkout, adjust, ubah produk, release, dan refund agar tidak deadlock.
- **CASHIER isolation**: list/get order hanya milik sendiri; refund OWNER only.
- **Refund window**: `withinDaysWib(completedAt, now, 7)` — WIB-aware, boundary tengah malam benar.
- **DiscountInput**: schema `{type: NOMINAL|PERCENT, value: integer}` sesuai kontrak OpenAPI; `PERCENT` di-round ke rupiah bulat.
- **Cart validate**: read-only (tanpa lock); stok outlet sudah mencerminkan deduct PENDING, `available` = stok outlet transaksi untuk non-unlimited (M10).
- **Reports**: `grossProfit` = null jika tidak ada item dengan costPrice; `externalQrisTotal` dari `payments.source IN ('STATIC_QRIS','TERIMA_PEMBAYARAN')`.

### M7 — Detail endpoint

| Endpoint | Status |
|---|---|
| Tabel DB + Seed data | ✅ Migrasi sudah ada sejak awal |
| `GET /reference/business-types` | ✅ |
| `POST /reference/business-types` (SUPER_ADMIN) | ✅ |
| `GET /reference/cities` | ✅ |
| `POST /reference/cities` (SUPER_ADMIN) | ✅ |
| `GET /reference/mdr-tariffs` | ✅ |
| `POST /reference/mdr-tariffs` (SUPER_ADMIN) | ✅ |
| `GET /reference/nominal-limits` | ✅ |
| Backoffice applications & merchants | ✅ Selesai di M2 |

## 1. Konteks & prinsip
- Backend `be-wondr-merchant`: Express 5, JS ESM, Node ≥22. Kontrak OpenAPI = sumber kebenaran; `src/constants/enums.js` & `error-codes.js` mengikutinya.
- **Satu fakta satu rumah**: enum/kode galat/envelope hanya didefinisikan di kontrak; kode merujuk, tak menduplikasi.
- Isolasi data per `merchantId` (BC-31), dan sejak M9 kasir juga per `outletId`; audit immutable (BC-33); waktu UTC di DB, batas hari WIB (BC-38).

## 2. Keputusan terkunci
| Aspek | Keputusan |
|---|---|
| Data layer | **node-oracledb mentah + SQL** di repository; **migration runner file `.sql`** (up/down) + seeder |
| Scope | Semua fitur MoSCoW (incl. Could: CSV import, OCR, rekap bulanan, laba kotor, diskon, setup guide) |
| Backoffice | Backend ini melayani endpoint verifikator & super admin |
| Auth | JWT access 15m (HS256) + refresh opaque di tabel `SESSIONS`; Redis untuk OTP/rate-limit/lockout/idempotensi webhook |
| Storage | Cloudflare R2 signed URL 5 menit (berkas KYC/KYB privat) |
| Versioning | URI `/api/v1`, aditif-only dalam v1; breaking → `/api/v2` |
| Email | Email transaksional lewat **Brevo** HTTP API (`lib/mailer.js`), fire-and-forget setelah commit; test memakai outbox in-memory |
| Settlement | Simulasi: dana bersih dikreditkan ke rekening simulasi wondr (PRD 3.14), **5 kali sehari** pada jadwal tetap WIB 08/11/14/17/20 + tombol manual SUPER_ADMIN. Sejak M9: **per outlet**, ke rekening yang terpasang di outlet saat diproses (BC-52); email/notifikasi diringkas per merchant per jadwal |
| Outlet (M9, direvisi M10 & M11) | MID, kode merchant, MCC, skala/MDR, status SUSPENDED = level **merchant**; katalog, harga, kategori (M11), jumlah stok (M10), NMID, QRIS statis, rekening pencairan, status ACTIVE/INACTIVE, kasir = level **outlet**. Perubahan outlet lewat **perubahan tertunda + OTP email** (Redis), bukan langsung |

### Rekonsiliasi enum (diterapkan di M0 pada `constants/enums.js`)
- `PaymentStatus` → `{PENDING,SUCCESS,EXPIRED,CANCELLED,NEEDS_REVIEW}` (buang `FAILED`).
- `StockMovementType` → `{IN,SALE,ADJUSTMENT,RELEASE,REFUND}` (buang `RESERVE`, tambah `REFUND`).
- Tambah `PaymentSource {STATIC_QRIS,TERIMA_PEMBAYARAN,POS}`; `OrderSource` → `{POS}`.

## 3. Arsitektur & konvensi (dari boilerplate — dihormati)
- Modul by-feature: `routes → validate(zod) → controller → service → repository (+ mapper)` (`src/modules/README.md`).
- Envelope sukses `{data}`/`{data,meta}`, galat `{error:{code,message,details?,requestId}}`; `AppError` + error-handler terpusat; helper `ok/created/accepted/noContent/paged`; header `X-Request-Id`.
- Controller tak menyentuh repository; repository tak melempar AppError bisnis; mapper menyaring field sensitif.

## 4. Model data (tabel Oracle — dibuat via migrasi; nama indikatif)
| Domain | Tabel |
|---|---|
| Identity | `USERS`, `SESSIONS`, `LOGIN_HISTORY` (OTP & reset token di Redis) |
| Onboarding | `APPLICATIONS`, `APPLICATION_STATUS_HISTORY`, `APPLICATION_DOCUMENTS` |
| Merchant | `MERCHANTS`, `MERCHANT_STATUS_HISTORY` |
| Uang | `QRIS_STATIC`, `PAYMENTS`, `WEBHOOK_LOG` (idempotensi X-EXTERNAL-ID juga di Redis) |
| POS | `CATEGORIES`, `PRODUCTS`, `PRODUCT_IMAGES`, `STOCK_HISTORY`, `CASHIERS`, `ORDERS`, `ORDER_ITEMS` |
| Paket produk (M12, rencana) | `PRODUCTS.product_type` (`SINGLE`/`BUNDLE`, default `SINGLE`); `BUNDLE_COMPONENTS` (`bundle_id → PRODUCTS`, `component_id → PRODUCTS`, `quantity > 0`; PK `(bundle_id, component_id)`, indeks `component_id`); `ORDER_ITEMS.item_type` (`SINGLE`/`BUNDLE`/`COMPONENT`) + `parent_item_id`. Paket tidak pernah punya baris `OUTLET_PRODUCT_STOCK` |
| Stok per outlet (M10) | `OUTLET_PRODUCT_STOCK` (`merchant_id`, `outlet_id → OUTLETS`, `product_id → PRODUCTS`, `stock_current ≥ 0`; unik `(outlet_id, product_id)`). Baris belum ada = stok 0, dibuat saat pertama ditulis. `PRODUCTS.stock_current` deprecated (di-drop di migrasi lanjutan) |
| Catatan per item (M14) | `ORDER_ITEMS.note` (`VARCHAR2(40 CHAR)`, nullable). Terisi hanya di baris `SINGLE`/`BUNDLE`, tidak di `COMPONENT` |
| Pendukung | `NOTIFICATIONS`, `REF_BUSINESS_TYPES`, `REF_CITIES`, `REF_MDR_TARIFFS`, `REF_NOMINAL_LIMITS` |
| Simulasi rekening & settlement (M8) | `SIM_ACCOUNTS` (FK `USERS` NASABAH), `SIM_ACCOUNT_MUTATIONS` (append-only), `SETTLEMENTS`; `MERCHANTS.settlement_account_id → SIM_ACCOUNTS` (unik), `MERCHANTS.settlement_last_run_at`, `PAYMENTS.settlement_id → SETTLEMENTS` |
| Outlet & multi-rekening (M9, rencana) | `OUTLETS` (FK `MERCHANTS`; `code` unik, `nmid` unik, `settlement_account_id → SIM_ACCOUNTS`, `status`, `is_primary`, `settlement_last_run_at`, `version`), `OUTLET_CHANGE_HISTORY` (append-only); `NASABAH_PROFILES` (FK `USERS` NASABAH: `nik_enc/nik_hash` unik, `address`, `phone`) — data diri pindah dari `SIM_ACCOUNTS`; kolom `outlet_id` di `QRIS_STATIC` (unik), `PAYMENTS`, `ORDERS`, `SETTLEMENTS`, `STOCK_HISTORY`, `USERS` (CASHIER). Unik `SIM_ACCOUNTS.user_id`, `SIM_ACCOUNTS.nik_hash`, dan `MERCHANTS.settlement_account_id` dilepas |

Integritas kunci: kolom terenkripsi `USERS/APPLICATIONS.nik`, `MERCHANTS.rekening`, `SIM_ACCOUNTS.account_no_enc` + kolom **hash berkunci** `nik_hash`/`account_no_hash` untuk dedup & pencarian (BC-35/46); FK `ORDERS.payment_id→PAYMENTS`, `PAYMENTS.merchant_id→MERCHANTS`, `ORDER_ITEMS.order_id→ORDERS`; history tables append-only (BC-33).

---

## 5. Milestone

Format tiap milestone: **Tujuan · Komponen · Dependensi · Definisi Selesai (DoD, termasuk uji wajib)**. Tag `[Track]` = pemilik.

### M0 — Fondasi `[BERSAMA / pair]`
- **Tujuan**: buka blokir semua track.
- **Komponen**: finalisasi `config/env.js` (wajibkan secret yang dipakai); klien `lib/oracle.js` (pool), `lib/redis.js`, `lib/r2.js`; **migration runner + migrasi semua tabel + seeder master data (BC-41)**; middleware `auth` (verifikasi JWT, `requireRole`, `requireMerchantActive`, `requirePosActive`, scoping `merchantId`), `rate-limit`, idempotensi; health diperdalam (cek DB/Redis); util lintas-domain: **uang** (integer, bulat ½ ke atas BC-15), **WIB** (BC-38), **enkripsi+hash berkunci** (BC-32/35), **QRIS statis EMVCo TLV/CRC16** (QR-01, dipakai A&B), helper **audit-trail**. Selaraskan `constants/enums.js` dengan kontrak.
- **Dependensi**: —
- **DoD**: `migrate up/down` jalan; `/health` hijau (DB+Redis); middleware auth + util uang/WIB/CRC16 **lulus unit test**; `enums.js` cocok dengan kontrak.

### M1 — Auth & Identitas `[A]`
- **Tujuan**: identitas & sesi.
- **Komponen (endpoint kontrak)**: `/auth/register`, `/auth/otp/{verify,resend}`, `/auth/login`, `/auth/cashier/login`, `/auth/refresh`, `/auth/logout`, `/auth/logout-all`, `/auth/password/{forgot,reset}`, `/auth/me`, `/auth/me/password`. Lockout ≥5 gagal (AUTH-06), single-session kasir (AUTH-08), `mustChangePassword` (CSH-02), `SESSIONS` + `LOGIN_HISTORY`.
- **Dependensi**: M0.
- **DoD**: integrasi sukses+tolak+lockout; token terverifikasi; refresh rotasi & revocation; uji isolasi peran.

### M2 — Onboarding & Verifikasi `[A]`
- **Tujuan**: siklus pengajuan sampai APPROVED.
- **Komponen**: `/onboarding/application` (GET/PUT), `/summary`, `/submit`, berkas (upload/delete/signed-url ke R2); sisi verifikator `/backoffice/applications*` (list/detail/claim/review berkas/decision), `/backoffice/merchants*` (list, status). **APPROVE → transaksi QR-01**: merchant ACTIVE + kode/MID/NMID + QRIS statis + `settlement_account_id` (rekening simulasi, ONB-12 dicek ulang dengan rekening dikunci). Cek rekening + HP pra-registrasi (ONB-13) dan validasi ONB-12 dikerjakan di M8.
- **Dependensi**: M1 (auth); util QRIS statis (M0).
- **DoD**: state machine ONB-06 ditegakkan (transisi sah/tak sah); data terkunci pasca-SUBMITTED; dedup NIK (BC-08); uji APPROVE menghasilkan merchant+QRIS+tautan rekening pencairan dalam 1 transaksi (atomic, rollback saat gagal).

### M3 — Pembayaran & QRIS `[B]`
- **Tujuan**: inti uang.
- **Komponen**: `/qris/static(/pdf)`, `/qris/dynamic` (Terima Pembayaran), `/payments` (mutasi/detail/inquiry/cancel), **webhook SNAP** `/snap/v1.0/access-token/b2b` + `/qr-mpm-payment-notify` (verifikasi tanda tangan, idempotensi X-EXTERNAL-ID), klien inquiry `qr-mpm-query`, **job expiry tiap menit (QR-06)**, estimasi MDR.
- **Dependensi**: M0; data merchant dari M2 (uji pakai fixture/mock).
- **DoD**: verifikasi HMAC-SHA512 + SHA256withRSA; idempotensi (callback ganda); dinamis nominal-match → NEEDS_REVIEW (QR-13); statis any-nominal (QR-07); job expiry → EXPIRED + rilis stok; uji round half-up.
- **Batas cakupan MDR (QR-08)**: hanya **kategori Reguler** (UMI/UKE/UME) yang diimplementasikan, dengan `scale` diturunkan dari omzet (PP 7/2021; `TURNOVER_BRACKETS`). **Di luar cakupan** — sesuai SP BI 28/159/DKom (berlaku 1 Okt 2026):
  - **Usaha Besar (UBE)** tidak dimodelkan sebagai skala tersendiri; merchant sebesar apa pun jatuh ke `MENENGAH`. Tarifnya identik (0,7% di atas Rp100rb) sehingga perhitungan tetap benar, hanya labelnya yang tidak dibedakan.
  - **Kategori Khusus** (Pendidikan 0,6%; SPBU 0,4%; BLU/PSO/G2P/P2G 0%) tidak didukung. Alasan: tarif khusus **berbasis sektor/MCC**, ditetapkan acquirer di back-office lewat **jalur onboarding korporat** — bukan alur self-onboarding merchant UMKM (KTP + rekening + omzet) yang dimodelkan capstone ini. Baik wondr Merchant maupun Livin' Merchant tidak mengekspos kategori khusus sebagai pilihan merchant di app. Mendukungnya menuntut model MDR diubah dari *by-scale* ke *by-MCC* + verifikasi legal institusi.

### M4 — POS inti `[C]`
- **Tujuan**: katalog, stok, kasir.
- **Komponen**: `/pos/{status,activate,deactivate}` (FEAT), `/pos/categories*`, `/pos/products*` (+images, +import CSV), `/pos/products/{id}/stock(/history)`, `/pos/stock/low`, `/pos/cashiers*`.
- **Dependensi**: M0; flag `posActive` di MERCHANTS (koordinasi dengan A).
- **DoD**: unik nama/SKU per merchant; soft-delete bila pernah terjual (BC-25); stok tak negatif (PRD-04); username kasir unik global + immutable; uji low-stock threshold.

### M5 — Transaksi POS `[C]` ✅ Selesai

- **Tujuan**: checkout → order.
- **Komponen**: `/pos/cart/validate`, `/pos/orders/checkout/{cash,qris}`, `/pos/orders` (riwayat), cancel/reopen, receipt, **refund (OWNER ≤7 hari WIB)**, `/pos/reports/{sales,cashiers}`.
- **Dependensi**: M4 (produk/stok/kasir) **+ M3 `payments.createForOrder`** (lintas-track).
- **DoD**: **reservasi stok + konkurensi (row lock Oracle)** diuji balapan; snapshot harga line item (BC-24); nomor transaksi harian reset (POS-06); refund kembalikan stok & catat; uji sukses+tolak+kosong.

### M6 — Analitik & Notifikasi `[B analitik / C notif]` ✅ Selesai

- **Komponen**: `/analytics/{revenue,busy-hours,by-source,revenue/export}`; `/notifications*`; notifikasi **retry maks 3 (NOTIF-05)** untuk status pengajuan/pembayaran/low-stock.
- **Detail endpoint**:
  - `GET /analytics/revenue` — dashboard hari ini/7h/30h + rincian harian 7h (WIB-aware)
  - `GET /analytics/busy-hours` — distribusi jam 0–23 transaksi SUCCESS 7 hari
  - `GET /analytics/by-source` — rincian per sumber (staticQris/receivePayment/pos) dengan filter dateFrom/dateTo
  - `GET /analytics/revenue/export` — rekap bulanan ?month=YYYY-MM&format=pdf|csv&dataset=uang-masuk|order-kasir|produk|paket (PDF via pdfmake; `dataset` hanya untuk CSV)
  - `GET /notifications` — daftar notifikasi (unreadOnly, pagination)
  - `POST /notifications/read-all` → `{ updated: int }`
  - `PATCH /notifications/{id}/read` → NotificationItem
- **Hooks notifikasi**: backoffice.service (APPROVE/REJECT/REQUEST_REVISION) → owner; payment-events listener (payment.succeeded) → PAYMENT_RECEIVED; pos.service deductStock → LOW_STOCK
- **DoD**: analitik hanya SUCCESS/order PAID (BC-40); WIB timezone via FROM_TZ(...) AT TIME ZONE 'Asia/Jakarta'; retry 3x di sendNotification.

#### M6 — Status pengujian & keputusan tertunda

**Test M6 selesai & hijau** (CI PR #8 + lokal dengan Oracle+Redis). Status verifikasi:

| Test | File | Lapisan | Butuh infra | Terverifikasi hijau |
|---|---|---|---|---|
| Rekap PDF/CSV (struktur, kosong, non-ASCII) | `tests/unit/recap-pdf.test.js` | unit | ❌ | ✅ lokal (4/4) |
| Agregasi analitik: batas WIB + BC-40 (SUCCESS only) + busy-hours + by-source + export + 401/403/422 | `tests/integration/analytics.test.js` | integrasi | ✅ Oracle+Redis | ✅ CI + lokal (9/9) |
| Notifikasi: list/unreadOnly/pagination, mark-read + isolasi 404, read-all, 401, fire-and-forget NOTIF-05, hook payment.succeeded | `tests/integration/notifications.test.js` | integrasi | ✅ Oracle+Redis | ✅ CI + lokal (10/10) |

> **Menjalankan test integrasi lokal:** `docker compose up -d` (Oracle `FREEPDB1` + Redis, sesuai `.env`) → tunggu `docker compose ps` healthy → `npm run migrate` → `npm test`. Tanpa infra, `initInfra()` melewati suite integrasi secara anggun (tidak gagal), jadi hanya test unit yang jalan.
>
> **Eksekusi serial:** `npm test` memakai `--test-concurrency=1`. File test integrasi berbagi satu Oracle+Redis; menjalankannya paralel kadang memunculkan kegagalan palsu karena rebutan resource (mis. cabut-sesi kasir M2, inquiry M3). Serial membuat `npm test` deterministik (256/256).
>
> Perbaikan pendukung: `tests/helpers/integration.js#cleanupUsers` menghapus baris `notifications` sebelum `users` — wajib karena listener `payment.succeeded` menyisipkan notifikasi; tanpa ini suite integrasi gagal FK saat teardown.
>
> **Bug ditangkap test (CI run pertama):** `busy-hours` memakai `EXTRACT(HOUR FROM <timestamptz>)` yang mengembalikan **jam UTC**, bukan jam WIB (salah 7 jam, ANL-02). Diperbaiki ke `TO_NUMBER(TO_CHAR(... AT TIME ZONE 'Asia/Jakarta', 'HH24'))`.

**Sudah diselesaikan (QA sweep 2026-12-14):**
- ✅ **`APPLICATION_SUBMITTED` & `APPLICATION_IN_REVIEW` kini di-emit** (NOTIF-01) — hook fire-and-forget ditambahkan di `onboarding.service#submitMyApplication` (ke pemilik) dan `backoffice.service#claimApplication` (ke pemilik, hanya pada transisi SUBMITTED→IN_REVIEW, bukan klaim ulang idempoten). Semua 7 nilai enum `NotificationType` sekarang punya sumber emisi.
- ✅ **Konsistensi jendela analitik** — `last7DaysTotal`/`last30DaysTotal` kini memakai `daysAgo(6)`/`daysAgo(29)` sehingga definisi tetap: "N hari" = hari ini + (N−1) hari sebelumnya, selaras dengan grafik 7 bar (headline tidak lagi > jumlah bar).

**Masih outstanding / keputusan tim (bukan blocker):**
- **Assertion jumlah retry NOTIF-05 (3×)** — perilaku fire-and-forget (error ditelan, pemanggil tidak gagal) sudah diuji di `notifications.test.js`. Menegaskan *tepat 3× percobaan* butuh `mock.module` (`node:test`) yang pada Node 24 hanya aktif dengan flag `--experimental-test-module-mocks`. **Keputusan QA: tidak mengaktifkan flag global** (noise warning di 256 test) demi menguji detail implementasi 5 baris; properti keamanannya sudah tercakup. Revisit bila retry diberi backoff nyata.
- **Keputusan: penjualan tunai POS tidak memicu `PAYMENT_RECEIVED`** — `createCashForOrder` tidak meng-emit `payment.succeeded` (hanya alur QRIS/webhook). Dianggap wajar (kasir sendiri yang input), **dikonfirmasi sebagai keputusan desain**, bukan bug.

### M7 — Backoffice & Admin `[A]`
- **Komponen**: `/reference/*` baca (semua) + manage SUPER_ADMIN (`business-types`, `cities`, `mdr-tariffs`); suspend/unsuspend sudah di M2.
- **Dependensi**: M0 (tabel reference).
- **DoD**: MDR by tanggal berlaku (QR-08/BC-41); otorisasi SUPER_ADMIN diuji.

### M8 — Simulasi rekening wondr & Settlement `[A+B]` ✅ Selesai (BE)

- **Tujuan**: dana hasil QRIS "dicairkan" ke rekening simulasi wondr yang dibuat SUPER_ADMIN; OWNER melihat riwayat pencairan + email laporan; nasabah melihat saldo/mutasi di simulator (PRD 3.14).
- **Keputusan (15 Des 2026)**: nasabah bisa login (peran **NASABAH**, username + password, wajib ganti password awal); UI nasabah di **wondr-qris-simulator**; settlement **5 kali sehari** pada 08.00, 11.00, 14.00, 17.00, 20.00 WIB (revisi; awalnya "tiap 5 hari") (+ tombol manual SUPER_ADMIN untuk demo); hasil dilihat di aplikasi **owner** (mobile & web); menu admin **SUPER_ADMIN saja**; email lewat **Brevo** (API `/v3/smtp/email`).
- **Endpoint**:

| Endpoint | Peran |
|---|---|
| `POST /auth/nasabah/login` | publik |
| `POST /onboarding/bank-account/check` (ONB-13, cek rekening + HP pra-registrasi; rate limit 10/15 mnt per IP) | publik |
| `GET /wondr/account`, `GET /wondr/account/mutations` | NASABAH |
| `GET/POST /backoffice/sim-accounts`, `GET/PATCH /backoffice/sim-accounts/{id}`, `POST …/{id}/reset-password`, `GET …/{id}/mutations` | SUPER_ADMIN |
| `GET /backoffice/settlements`, `POST /backoffice/settlements/run` | SUPER_ADMIN |
| `GET /settlements`, `GET /settlements/upcoming`, `GET /settlements/{id}` | OWNER |

- **Alur onboarding → settlement (terbaru)**:
  1. SUPER_ADMIN membuat akun NASABAH + rekening simulasi (+ nomor HP terdaftar) di fe-backoffice (SIM-01).
  2. Mobile langkah 1 pendaftaran: `POST /onboarding/bank-account/check` dengan nomor rekening + HP (ONB-13, publik) → `VALID` / `NOT_FOUND` / `ALREADY_LINKED` + `phoneMatches`.
  3. Register → OTP → login OWNER (M1, urutan OTP mengikuti keputusan PM).
  4. `PUT /onboarding/application`: nomor rekening dicek terdaftar, aktif, belum dipakai merchant (ONB-12); `GET …/summary` memuat masalah `bankAccount.*`.
  5. `POST …/submit`: ONB-12 penuh, termasuk nama pemilik rekening = nama pemegang rekening simulasi (BC-03).
  6. Verifikator APPROVE: ONB-12 diulang di dalam transaksi (rekening dikunci), merchant ACTIVE + `settlement_account_id` terisi.
  7. Pembayaran QRIS SUCCESS → settlement pada jadwal berikutnya → kredit saldo rekening simulasi + mutasi, notifikasi `SETTLEMENT_SUCCESS` + email ke OWNER; nasabah melihat mutasi di simulator (SIM-04).
- **Komponen**: modul `wondr` (rekening + nasabah), modul `settlement` (+ `settlement.mail.js`), `jobs/settlement.job.js` (cek tiap `SETTLEMENT_JOB_INTERVAL_SEC` = 60 detik, jadwal `SETTLEMENT_WINDOWS_WIB`; batas pembayaran otomatis = jam jadwal terakhir, manual = saat ditekan), `lib/mailer.js` → Brevo, migrasi `20261215100001__sim_accounts_settlement.sql` (runner migrasi kini mendukung blok PL/SQL yang ditutup `/`), script `npm run sim:backfill` untuk merchant lama, seeder demo ikut membuat rekening simulasi.
- **Catatan teknis**:
  - **Anti kredit ganda (BC-42)**: per merchant satu transaksi; baris merchant `FOR UPDATE SKIP LOCKED` (instance/tombol lain → dilewati), pembayaran `FOR UPDATE` + `settlement_id IS NULL`, jumlah baris tertandai harus = jumlah pembayaran (jika tidak → rollback), unik `sim_account_mutations.settlement_id`.
  - **Jadwal (STL-01)**: jatuh tempo bila `COALESCE(settlement_last_run_at, activated_at) <` jadwal terakhir yang sudah lewat (`latestWindowAt`); setelah diproses, `settlement_last_run_at` = jam jadwal itu sehingga tidak diproses ulang sampai jadwal berikutnya. Jadwal yang terlewat saat server mati digabung ke satu settlement pada putaran berikutnya.
  - **Cakupan (BC-43)**: QRIS SUCCESS belum disettle s.d. batas (`cutoff`), kecuali order REFUNDED. Refund setelah disettle tidak membalik (di luar cakupan).
  - **ONB-12**: dicek saat simpan nomor (terdaftar/aktif/belum dipakai), saat ringkasan & submit (+ nama sama), dan ulang di dalam transaksi APPROVE (rekening dikunci). Tabrakan unik `UX_MERCHANTS_SETTLEMENT_ACCT` → 409, **tidak** ikut retry identitas merchant.
  - **Email** fire-and-forget setelah commit; gagal kirim tidak membatalkan settlement (`settlements.email_sent_at` kosong). Tanpa `BREVO_API_KEY`/`MAIL_FROM_EMAIL` di production hanya peringatan (tidak fail-fast).
- **Status klien (per 15 Des 2026)**:

| Klien | Status | Rujukan |
|---|---|---|
| fe-backoffice | ✅ Menu Rekening Simulasi (termasuk nomor HP terdaftar, NIK & alamat KTP) & Settlement (SUPER_ADMIN) | `fe-backoffice/src/pages/SimAccounts*.tsx`, `SettlementsPage.tsx` |
| fe-web | ⏳ Belum — layar Settlement masih mock | `fe-web/docs/HANDOFF-SETTLEMENT.md` |
| fe-mobile | ⏳ Belum — tab Settlement mock, notifikasi `SETTLEMENT_SUCCESS`, galat ONB-12, cek rekening + HP pra-registrasi (ONB-13) | `fe-mobile/docs/settlement-handoff.md` |
| wondr-qris-simulator | ⏳ Belum — halaman nasabah wondr + proxy berdaftar-putih | `wondr-qris-simulator/ITERATIONS.md` (Iterasi 6) |

- **ONB-13 (15 Des 2026)**: migrasi `20261215200001__sim_accounts_phone.sql` menambah `sim_accounts.phone` (tidak unik, **bukan** `users.phone` karena `ux_users_phone` akan bentrok dengan HP OWNER saat registrasi). Respons cek minimal: nama pemegang termasking hanya bila VALID dan HP tidak terbukti beda. Seeder & backfill mengisi HP dari HP OWNER.
- **Data KTP nasabah (15 Des 2026)**: migrasi `20261215300001__sim_accounts_kyc.sql` menambah `sim_accounts.nik_enc/nik_hash/address` (unik `ux_sim_accounts_nik`; nullable untuk rekening lama). `POST /backoffice/sim-accounts` kini **wajib** `nik` + `address` (409 `NIK_ALREADY_USED`); PATCH bisa melengkapi rekening lama, NIK terkunci bila rekening sudah dipakai merchant. `nik_hash` memakai `nikHash()` yang sama dengan `applications.owner_nik_hash`, jadi saat OWNER menyimpan `bankAccount.accountNumber` di `PUT /onboarding/application`, BE **mengisi otomatis** `owner.name`, `bankAccount.accountHolderName`, `owner.nik`, `owner.address` dari rekening (menimpa isian manual di request yang sama; BC-08 dicek pada NIK hasil salinan). Ringkasan/submit/APPROVE menolak NIK pemilik ≠ NIK rekening (422 `BANK_ACCOUNT_HOLDER_MISMATCH`, field `owner.nik`). Klien mobile tidak wajib lagi mengirim data pemilik. Seeder & backfill ikut mengisi NIK/alamat (backfill: dari pengajuan APPROVED pemilik).
- **Migrasi data lama**: merchant yang sudah ada tidak punya rekening simulasi → jalankan `npm run sim:backfill -- --apply` setelah `npm run migrate` (dry-run tanpa `--apply`). Pengajuan SUBMITTED/IN_REVIEW dengan rekening tak terdaftar akan ditolak saat APPROVE (422) → verifikator minta revisi field `bankAccount.accountNumber`.
- **DoD**: ✅ lint kontrak; ✅ unit `tests/unit/settlement.test.js` (22); ✅ integrasi `tests/integration/settlement.test.js` (21) — RBAC, nasabah, ONB-12, ONB-13, idempotensi paralel, jadwal 5x sehari, FAILED, SUSPENDED, isolasi 404, email & notifikasi.

### M9 — Multi-outlet & nasabah multi-rekening `[A+B+C]` ✅ Backend implemented

- **Status implementasi backend** (diperbarui 17 Des 2026):
  - ✅ Modul outlet dan perubahan OTP; login kasir/POS terikat outlet; routing QRIS, pembayaran, analytics, laporan POS, dan settlement menggunakan konteks outlet.
  - ✅ Profil nasabah terpisah dari rekening, API multi-rekening, serta alias endpoint rekening lama yang mempertahankan bentuk respons legacy.
  - ✅ Migrasi aditif, backfill outlet dry-run/apply, tes integrasi backfill, dan tes regresi lintas-domain tersedia.
  - ✅ **Bug kritis login kasir diperbaiki**: `outletCode` di schema dikonversi ke huruf kecil (`.toLowerCase()`) agar cocok dengan kode outlet yang disimpan huruf kecil (`k7q2-01`). Sebelumnya `.toUpperCase()` membuat setiap perbandingan selalu gagal. Regex Zod diperketat ke `^[a-z0-9]{4}-[0-9]{2}$` sesuai kontrak. Tes regresi unit + integrasi (kode benar/salah/outlet INACTIVE) ditambahkan ke `auth.test.js` dan `outlets.test.js`.
  - ✅ **Kontrak diperbarui**: `SimAccountStatus` di `schemas.yaml` diperbaiki — deskripsi "nasabah tidak bisa login" dihapus (SIM-03 v2.2 melepas gate itu); `findSimAccountStatus` (dead export) dihapus dari `auth.repository.js`.
  - ✅ Verifikasi lokal terakhir: `npm test` (seluruh suite), `npm run lint`, dan `npm run lint:api` lulus.
  - ✅ **Dirilis ke VPS 17 Des 2026** (4 migrasi M9 diterapkan lewat deploy CI). Menyusul di hari yang sama: endpoint outlet backoffice (lihat tabel endpoint baru) dan **`GET /merchant` + `outlets[]`** (sebelumnya tertulis di kontrak tetapi belum diimplementasikan); `nmid`/`bankAccountMasked`/`accountHolderName` level merchant kini dibaca dari outlet utama, dengan fallback ke kolom lama untuk merchant yang belum di-backfill. Hal yang sama berlaku untuk `GET /backoffice/merchants/{merchantId}`.
  - ⏳ Belum diterapkan ke data produksi/shared: jalankan dry-run `npm run outlet:backfill`, periksa semua merchant yang diblokir, lalu jalankan `npm run outlet:backfill -- --apply` saat cutover yang disetujui. Migrasi constraint final (`outlet_id NOT NULL`) belum dibuat; tambahkan dan terapkan hanya setelah backfill target diverifikasi.
  - ⏳ Handoff dan rilis klien tetap terpisah dari repository backend. `CASHIER_LOGIN_REQUIRE_OUTLET` masih `false` secara default untuk masa transisi; aktifkan setelah klien mengirim `outletCode`.

- **Tujuan**: PRD v2.2 — merchant punya beberapa outlet; NMID/QRIS statis/rekening pencairan/kasir per outlet; dashboard, mutasi, laporan, dan settlement bisa difilter per outlet; setiap perubahan outlet dikonfirmasi OTP email; satu nasabah simulasi punya banyak rekening.
- **Keputusan (15 Des 2026)** — rinci di PRD §5:
  - Level **merchant** tetap: MID, kode merchant, MCC/jenis usaha, skala/MDR, status ACTIVE/SUSPENDED, modul POS. *Direvisi M10: stok per outlet. Direvisi M11: katalog, harga & kategori kini per outlet (BC-51 ditinggalkan, lihat PRD v2.4 / PRD-11).*
  - Level **outlet**: kode outlet `<kode merchant>-NN` (BC-49), NMID + QRIS statis (BC-48), nama tampilan QRIS + kota (tag 59/60), alamat & lokasi, rekening pencairan, status ACTIVE/INACTIVE (BC-50), kasir (CSH-04). Maks 10 outlet, min 1 aktif (BC-47).
  - **OTP email** untuk CREATE / UPDATE / CHANGE_ACCOUNT / DEACTIVATE / ACTIVATE outlet (OUT-07, BC-53); tanpa review verifikator. Penempatan kasir tanpa OTP.
  - **Login kasir** = kode outlet + username + password (AUTH-08); kode salah → 401 `INVALID_CREDENTIALS` generik + dihitung lockout.
  - **Settlement per outlet** ke rekening yang terpasang saat diproses (BC-52); email + notifikasi `SETTLEMENT_SUCCESS` diringkas per merchant per jadwal (NOTIF-06).
  - Nomor order `TRX-…` tetap per merchant. QRIS statis outlet INACTIVE tetap diterima & disettle.
- **Urutan kerja (contract-first)**:
  1. ✅ **Kontrak** `docs/openapi/**` (+ `npm run bundle:api`, `lint:api`): skema & endpoint di tabel bawah, enum & kode galat baru. Prism mock untuk FE. Selesai 16 Des 2026; keputusan yang dikunci saat menulis kontrak:
     - Lokasi outlet memakai `location: GeoPoint { lat, lng }` (sama dengan onboarding), bukan `latitude`/`longitude` datar; kota = `cityCode`.
     - `OutletChangeRequest` = `oneOf` dengan diskriminator `type` (CREATE / UPDATE / CHANGE_ACCOUNT / DEACTIVATE+ACTIVATE). `outletId` wajib selain CREATE.
     - `OtpPurpose.OUTLET_CHANGE` **tidak** masuk enum publik `OtpPurpose`: enum itu dipakai validasi `/auth/otp/*`, sedangkan OTP outlet terikat `changeId` dan hanya diverifikasi lewat `/outlets/changes/{changeId}/confirm`. Konstanta internal boleh ditambah di `src/constants` tanpa membuka `/auth/otp/verify`.
     - `CashierLoginRequest.outletCode` sudah `required` di kontrak (target akhir); masa transisi tetap lewat flag server `CASHIER_LOGIN_REQUIRE_OUTLET`.
     - `Merchant.nmid`/`bankAccountMasked`, `POST /backoffice/sim-accounts`, `…/reset-password`, `GET /wondr/account*` ditandai `deprecated: true`; `SimAccountUpdateRequest` dipersempit jadi `{ status }` (breaking fe-backoffice).
     - Filter `outletId` dibagi lewat `parameters.yaml#/OutletIdParam` (kosong = semua outlet). Pengecualian `GET /qris/static*`: kosong = outlet utama.
     - Tambahan di luar tabel: `UserProfile.outletId` + `outlet` (header mode Kasir), `SettlementUpcoming.byOutlet[]`, `SalesReport.outlet` + `byOutlet`, `CashierSalesReportItem.outlet` (satu baris per kasir per outlet), `SimAccountMutation.outletName` + periode, `SettlementRunResult.outletsChecked`.
     - Peringatan lint `no-ambiguous-paths` (`/outlets/changes/{changeId}` vs `/outlets/{outletId}/history`) di-grandfather di `.redocly.lint-ignore.yaml`.
  2. **Migrasi skema** (aditif dulu, kolom `outlet_id` nullable) → **backfill** → baru `NOT NULL` + unik di migrasi terpisah.
  3. Modul baru `outlets` + perubahan modul lain (lihat **Komponen**).
  4. Klien: fe-web, fe-mobile, fe-backoffice, wondr-qris-simulator (lihat "Status klien" M9).
- **Migrasi & backfill** (rencana nama file, timestamp menyusul):
  - `__outlets.sql`: tabel `outlets` (`id, merchant_id, code UNIQUE, name, display_name_qris, address, city_code, latitude, longitude, nmid UNIQUE, settlement_account_id → sim_accounts, status CHECK ACTIVE/INACTIVE, is_primary, settlement_last_run_at, version, created_at, updated_at`), unik `(merchant_id, name)`; `outlet_change_history` (append-only: `outlet_id, change_type, before_json, after_json` dengan rekening termasking, `actor, otp_verified_at, created_at`); kolom `outlet_id` nullable di `qris_static, payments, orders, settlements, stock_history, users`.
  - `__nasabah_profiles.sql`: tabel `nasabah_profiles` (`user_id PK → users, nik_enc, nik_hash UNIQUE, address, phone`); salin dari `sim_accounts` (satu baris per user); drop unik `ux_sim_accounts_user` & `ux_sim_accounts_nik` (kolom NIK/alamat/HP di `sim_accounts` dibiarkan sementara lalu dibuang di migrasi lanjutan); `sim_accounts.holder_name` tetap sebagai snapshot nama nasabah.
  - Backfill (script `npm run outlet:backfill`, dry-run default, `--apply`): per merchant ACTIVE/SUSPENDED → 1 outlet utama `-01` dari data merchant + pengajuan APPROVED (alamat, kota, lokasi), **NMID & `qris_static` lama dipindah** (QR tercetak tetap sah), `settlement_account_id` & `settlement_last_run_at` disalin dari `merchants`; isi `outlet_id` semua `payments/orders/settlements/qris_static/stock_history(SALE/RELEASE/REFUND)` + kasir = outlet utama.
  - `__outlets_not_null.sql` setelah backfill: `outlet_id NOT NULL` di `payments, orders, qris_static, settlements` dan kasir (CHECK `role <> 'CASHIER' OR outlet_id IS NOT NULL`); unik `qris_static.outlet_id` menggantikan `ux_qris_merchant`; drop `ux_merchants_settlement_acct` (kolom `merchants.settlement_account_id`/`nmid` deprecated, dibuang setelah klien pindah).
- **Endpoint baru**:

| Endpoint | Peran | PRD |
|---|---|---|
| `GET /outlets` (filter `status`), `GET /outlets/{id}`, `GET /outlets/{id}/history` | OWNER | OUT-02, OUT-08 |
| `GET /outlets/eligible-accounts` — rekening aktif milik NIK OWNER, belum dipakai merchant lain (termasking, tanpa saldo) | OWNER | OUT-05 |
| `POST /outlets/changes` — body `{ type: CREATE\|UPDATE\|CHANGE_ACCOUNT\|DEACTIVATE\|ACTIVATE, outletId?, data? }` → **202** `{ changeId, expiresAt, emailMasked, summary }`; validasi penuh dijalankan **sebelum** OTP dikirim | OWNER | OUT-03..07 |
| `POST /outlets/changes/{changeId}/resend-otp` → 202 (aturan kirim ulang AUTH-02) | OWNER | OUT-07 |
| `POST /outlets/changes/{changeId}/confirm` — body `{ otp }` → 200/201 `Outlet` | OWNER | OUT-07 |
| `DELETE /outlets/changes/{changeId}` → 204 (batal) | OWNER | OUT-07 |
| `GET /analytics/by-outlet` | OWNER | ANL-06 |
| `GET/POST /backoffice/nasabah`, `GET/PATCH /backoffice/nasabah/{userId}`, `POST /backoffice/nasabah/{userId}/accounts`, `POST /backoffice/nasabah/{userId}/reset-password` | SUPER_ADMIN | SIM-01..03, SIM-06 |
| `GET /wondr/accounts`, `GET /wondr/accounts/{accountId}`, `GET /wondr/accounts/{accountId}/mutations` | NASABAH | SIM-04 |
| `GET /backoffice/merchants/{merchantId}`, `GET /backoffice/merchants/{merchantId}/outlets` (+ `/{outletId}`, `/{outletId}/history`) | VERIFIER, SUPER_ADMIN | OUT-02, OUT-08 (dilihat backoffice, ditambahkan 17 Des 2026) |
| `PATCH /backoffice/merchants/{merchantId}/outlets/{outletId}/status` — `{ status, reason }`, **tanpa OTP**; aturan BC-47 & PENDING tetap; riwayat `otpVerifiedAt` null + `after.reason`; cabut sesi kasir; email + notif OWNER | SUPER_ADMIN | Pengecualian OUT-06/07 & BC-50 (keputusan 17 Des 2026, penanganan operasional) |

- **Endpoint yang berubah**:

| Endpoint | Perubahan | Sifat |
|---|---|---|
| `POST /auth/cashier/login` | Body + `outletCode` (wajib) | **Breaking** — rilis bersama fe-web & fe-mobile; opsi transisi: flag env `CASHIER_LOGIN_REQUIRE_OUTLET` (default `false` selama transisi) |
| `GET /qris/static`, `GET /qris/static/pdf` | Query `outletId` (kosong = outlet utama); respons + `outlet { id, code, name }` | Aditif |
| `POST /qris/dynamic` | Body `outletId` (kosong = outlet utama; ditolak bila outlet INACTIVE) | Aditif |
| `GET /payments`, `GET /payments/{id}`, `GET /analytics/{revenue,busy-hours,by-source,revenue/export}`, `GET /pos/orders`, `GET /pos/reports/{sales,cashiers}`, `GET /settlements*` | Query `outletId` opsional (kosong = semua outlet); item + `outlet { id, code, name }`; `sales` + `byOutlet[]` saat semua outlet | Aditif |
| `POST /pos/orders/checkout/{cash,qris}`, `POST /pos/cart/validate` | OWNER: body `outletId` (kosong = outlet utama); CASHIER: dari token, body diabaikan | Aditif |
| `POST /pos/cashiers` | Body + `outletId` (kosong = outlet utama selama transisi, lalu wajib) | Aditif → wajib |
| `PATCH /pos/cashiers/{id}` | Body + `outletId` (pindah outlet → cabut sesi, CSH-04) | Aditif |
| `GET /pos/cashiers` | Query `outletId`; item + `outlet` | Aditif |
| `GET /merchant` | + `outlets[]` ringkas; `nmid`/`bankAccountMasked` = outlet utama (deprecated) | Aditif |
| `POST /backoffice/sim-accounts`, `POST /backoffice/sim-accounts/{id}/reset-password` | Deprecated → alias ke `/backoffice/nasabah*`. Body `POST /backoffice/nasabah` memakai field `SimAccountCreateRequest` yang sudah ada (`name, username, password, nik, address, phone?, accountNumber?, initialBalance?`); `POST …/{userId}/accounts` = `{ accountNumber?, initialBalance? }` | Deprecated |
| `PATCH /backoffice/sim-accounts/{id}` | `SimAccountUpdateRequest` dipersempit menjadi `status` rekening saja; `status: INACTIVE` **tidak lagi** menonaktifkan login nasabah (SIM-03 v2.2). `name/phone/nik/address` pindah ke `PATCH /backoffice/nasabah/{userId}` | **Breaking** untuk fe-backoffice — rilis bersama |
| `PATCH /pos/cashiers/{id}` (`CashierUpdateRequest`) | Saat ini `required: [name]` + `additionalProperties: false` → ubah ke `minProperties: 1` dengan `name?` dan `outletId?` | Aditif |
| `SimAccountListItem`, `SimAccountAdmin`, `SimAccountMutation` | `merchant`/`merchantName` → + `usedBy[] { merchantName, outletName, outletCode }`; mutasi + `outletName` | Aditif |
| `GET /wondr/account`, `GET /wondr/account/mutations` | Deprecated → rekening pertama nasabah | Deprecated |
| `GET /backoffice/settlements`, `POST /backoffice/settlements/run` | Filter `outletId`; item + `outlet`; run tetap per merchant (semua outlet) | Aditif |

- **Enum & kode galat baru** (di kontrak dulu, lalu `src/constants/*`): `OtpPurpose.OUTLET_CHANGE`; `NotificationType.OUTLET_CHANGED`; `OutletStatus {ACTIVE, INACTIVE}`; `OutletChangeType {CREATE, UPDATE, CHANGE_ACCOUNT, DEACTIVATE, ACTIVATE}`. Kode galat: `OUTLET_NOT_FOUND` (404), `OUTLET_NAME_ALREADY_USED` (409), `OUTLET_LIMIT_REACHED` (409), `OUTLET_INACTIVE` (403 login kasir / 409 transaksi), `OUTLET_HAS_PENDING_PAYMENTS` (409), `LAST_ACTIVE_OUTLET` (409), `OUTLET_CHANGE_NOT_FOUND` (404, termasuk kedaluwarsa), `OUTLET_CHANGE_CONFLICT` (409, data outlet berubah sejak permintaan), `BANK_ACCOUNT_NOT_OWNED` (422, rekening bukan milik NIK OWNER). Pakai ulang `OTP_INVALID`, `OTP_EXPIRED`, `OTP_RESEND_LIMIT`, `BANK_ACCOUNT_NOT_FOUND`, `BANK_ACCOUNT_ALREADY_LINKED`.
- **Komponen**:
  - **`outlets` (baru)** `[A]`: repository/service/controller/schema/mapper; **perubahan tertunda** di Redis `outlet-change:{changeId}` = `{ merchantId, type, outletId, data, payloadHash, outletVersion }` TTL 5 menit + indeks `outlet-change-active:{merchantId}:{outletId|new}` (permintaan baru menggantikan lama); OTP lewat `auth.otp.js` dengan `OtpPurpose.OUTLET_CHANGE` dan kunci **`changeId`** (bukan email) sehingga OTP terikat ke isi perubahan; `confirm` = cek OTP → `withTransaction`: kunci baris outlet `FOR UPDATE` + cek `version` → terapkan → tulis `outlet_change_history` → commit → email pemberitahuan + notifikasi `OUTLET_CHANGED` (fire-and-forget). CREATE: kode outlet berikutnya + NMID + `buildStaticEmv` dalam satu transaksi. UPDATE nama tampilan/kota → bangun ulang `qr_string` dengan NMID sama.
  - **`auth`** `[A]`: `cashierLogin` menerima `outletCode`, cek `users.outlet_id` = outlet dengan kode itu, outlet ACTIVE; klaim JWT + `outletId` untuk CASHIER; `requireOutletActive` guard. Hapus `console.log(stored)` di `auth.otp.js#checkOtp` (mencetak hash OTP ke log) sebelum OTP dipakai lebih luas.
  - **`onboarding` / `backoffice` APPROVE** `[A]`: QR-01 membuat outlet utama (bukan NMID di `merchants`); ONB-12/`assertSettlementAccount` membaca data diri dari `nasabah_profiles`; validasi rekening outlet = aktif + nasabah aktif + `nik_hash` sama dengan NIK OWNER + tidak dipakai merchant lain.
  - **`wondr`** `[A]`: pisah nasabah vs rekening; endpoint backoffice `/backoffice/nasabah*`; NASABAH multi-rekening; `bank-account/check` (ONB-13) membaca HP dari `nasabah_profiles`.
  - **`qris` / `webhook` / `payments`** `[B]`: routing statis `findOutletQrisByNmid` (NMID → outlet → merchant); dinamis membawa `outlet_id`; semua query + filter `outletId`.
  - **`analytics`** `[B]`: filter `outletId` + `by-outlet`; rekap bulanan + kolom outlet.
  - **`settlement`** `[B]`: iterasi per outlet (`outlets FOR UPDATE SKIP LOCKED`, `settlement_last_run_at` per outlet, baseline `outlets.created_at`); rekening dari outlet; `settlements.outlet_id`; email/notifikasi digest per merchant per jadwal (kumpulkan hasil satu putaran per merchant sebelum kirim).
  - **`pos`** `[C]`: `orders.outlet_id` dari token kasir / body OWNER; `stock_history.outlet_id` untuk SALE/RELEASE/REFUND; reopen/cancel oleh kasir hanya bila `users.outlet_id = orders.outlet_id`; laporan + `byOutlet`; kasir CRUD + pindah outlet (cabut sesi via `session-revocation`); deaktivasi outlet mengecek PENDING (payments + orders) per outlet.
  - **Script**: `outlet:backfill`; perbarui `seed-demo-merchant.js` (2 outlet, 2 rekening untuk satu nasabah) & `backfill-sim-accounts.js`.
- **Dependensi**: M8 (sim accounts, settlement), M2 (APPROVE), M3 (QRIS/webhook), M5 (order), M6 (notifikasi).
- **Catatan teknis / risiko**:
  - **Atomik CREATE outlet**: outlet + NMID + QRIS statis + history dalam satu transaksi; tabrakan unik `code`/`nmid` → retry generator (pola retry identitas merchant di APPROVE).
  - **OTP tak bisa dipakai ulang / disalahgunakan**: OTP dicek dengan `consume`; `payloadHash` dicek ulang saat confirm; `version` outlet mencegah menerapkan perubahan basi (lost update).
  - **Ganti rekening vs settlement berjalan**: settlement mengunci baris outlet (`SKIP LOCKED`), confirm CHANGE_ACCOUNT mengunci baris yang sama (`FOR UPDATE`) → tidak ada kredit ke rekening setengah-ganti; rekening dibaca di dalam transaksi settlement.
  - **Kompatibilitas data lama**: semua endpoint dengan `outletId` kosong berperilaku seperti sebelum M9 untuk merchant satu outlet.
- **Status klien (rencana)**:

| Klien | Pekerjaan | Rujukan |
|---|---|---|
| fe-web | Manajemen outlet + OTP, pemilih outlet (dashboard, transaksi, laporan, settlement), QRIS per outlet, form kasir + outlet, login kasir + kode outlet, mode Kasir pilih outlet | `fe-web/docs/HANDOFF-MULTI-OUTLET.md` |
| fe-mobile | Sama dengan web + pemilih outlet beranda, Terima Pembayaran pilih outlet | `fe-mobile/docs/multi-outlet-handoff.md` |
| fe-backoffice | Menu Rekening Simulasi → Nasabah (detail + banyak rekening, tambah rekening), filter outlet di Settlement | `fe-backoffice/docs/HANDOFF-NASABAH-MULTI-REKENING.md` |
| wondr-qris-simulator | Pemilih rekening di halaman nasabah (Iterasi 6/7); QR statis per outlet tetap via NMID | `wondr-qris-simulator/ITERATIONS.md` (Iterasi 7) |

- **DoD implementasi backend**: kontrak lulus `lint:api`; migrasi aditif dan backfill dry-run/apply teruji pada data uji; unit mencakup generator, payload perubahan, settlement per outlet, dan digest; integrasi mencakup outlet, nasabah, auth/POS, pembayaran, analytics, dan settlement; seluruh suite lama tetap hijau untuk merchant satu outlet. **Gate rilis data**: jalankan backfill di lingkungan target, selesaikan merchant yang diblokir, verifikasi hasil, lalu rilis constraint `outlet_id NOT NULL` terpisah dan koordinasikan klien.

### M10 — Stok per outlet `[C]` ✅ Backend selesai (branch `feat/stock-per-outlet`, belum dirilis)

- **Tujuan**: PRD v2.3 — setiap outlet mengelola stoknya sendiri. Katalog, harga, status aktif produk, dan batas stok minimum tetap per merchant (BC-51 direvisi, PRD-10).
- **Keputusan (21 Des 2026)** — rinci di PRD §5:
  - Jumlah stok per (outlet, produk). Outlet baru mulai 0; outlet nonaktif tetap menyimpan stok dan masih bisa dikoreksi OWNER.
  - **Tanpa transfer stok antaroutlet.** Pemindahan fisik dicatat manual: ADJUSTMENT di outlet asal + IN di outlet tujuan.
  - **CASHIER boleh IN** di outlet penempatannya (POS-18); ADJUSTMENT → 403. CASHIER hanya melihat stok, riwayat, dan stok menipis outletnya.
  - Stok lama dipindahkan ke **outlet utama**. Riwayat lama sudah ber-`outlet_id` outlet utama (backfill M9), jadi `stockBefore/After`-nya tetap konsisten.
  - Ditunda ke iterasi berikutnya: batas stok minimum per outlet, pilihan outlet untuk import CSV (sekarang selalu outlet utama), drop `products.stock_current`, `stock_history.outlet_id NOT NULL`.
- **Perubahan kontrak** (`docs/openapi/**`, aditif kecuali arti `stockCurrent`):

| Endpoint / skema | Perubahan |
|---|---|
| `GET /pos/products`, `GET /pos/products/{productId}` | Query `outletId` (`StockOutletParam`: kosong = outlet utama; CASHIER diabaikan). `Product.stockCurrent` = stok outlet itu; field baru `stockOutletId`; OWNER: `stockTotal`, dan di detail `outletStocks[]` (`ProductOutletStock`) |
| `POST /pos/products` | Body `outletId` = outlet tujuan `initialStock` (default outlet utama) |
| `POST /pos/products/{productId}/stock` | Body `outletId`; OWNER + CASHIER (CASHIER hanya IN, outlet dari token) |
| `GET /pos/products/{productId}/stock/history` | Query `outletId` (`OutletIdParam`: kosong = semua outlet); OWNER + CASHIER; item membawa `outlet` |
| `GET /pos/stock/low` | Query `outletId`; OWNER + CASHIER; satu baris per produk per outlet, membawa `outlet` |
| `POST /pos/cart/validate`, checkout, cancel, refund, expiry/webhook | Memakai stok outlet order; respons tidak berubah |

- **Implementasi**:
  - Migrasi `20261221100001__outlet_product_stock.sql`: tabel + backfill stok `products.stock_current > 0` ke outlet utama. Rollback menghapus tabel (stok per outlet hilang; `products.stock_current` tidak lagi akurat).
  - `scripts/backfill-outlets.js` ikut menyalin stok lama ke outlet utama untuk merchant yang outletnya baru dibuat setelah migrasi.
  - `pos.repository.js`: `lockOutletStocks` (pastikan baris ada lalu `FOR UPDATE`), `setOutletStock`, `findOutletStocks`, `listProductOutletStocks`; release & refund disatukan di `restoreOrderStock` (outlet order; order lama tanpa outlet → outlet utama).
  - `pos.service.js`: outlet acuan stok lewat `resolveOutletId(..., { requireActive: false })`; notifikasi `LOW_STOCK` menyebut nama outlet.
- **Catatan teknis / risiko**:
  - **Konkurensi**: checkout produk yang sama tetap diserialkan lewat kunci baris `products` meski beda outlet (benar, tidak maksimal paralel). Checkout per outlet sudah diserialkan oleh kunci baris `outlets` di `resolveOutletId`.
  - **Breaking untuk klien**: arti `Product.stockCurrent` berubah dari total merchant ke stok satu outlet.
- **Status klien (rencana)**:

| Klien | Pekerjaan | Rujukan |
|---|---|---|
| fe-web | Pemilih outlet di halaman Produk & Stok, rincian stok per outlet di detail produk, `outletId` di stok masuk/koreksi & produk baru, filter outlet di riwayat & stok menipis, stok masuk di mode Kasir untuk CASHIER | `fe-web/docs/STOK-PER-OUTLET-FE.md` |
| fe-mobile | Sama dengan web (tanpa import CSV) | `fe-mobile/docs/stock-per-outlet-handoff.md` |

- **DoD backend**: ✅ kontrak lulus `lint:api` + bundle; ✅ migrasi + backfill diuji di Oracle lokal; ✅ integrasi `tests/integration/pos-outlet-stock.test.js` (isolasi stok antar outlet, aturan kasir, checkout/release/refund ke outlet order, balapan stok terakhir, outlet merchant lain → 404, produk menjadi tanpa stok); ✅ seluruh suite hijau (357/357). **Gate rilis**: terapkan migrasi di lingkungan target, cek merchant tanpa outlet utama (stoknya ikut `outlet:backfill`), lalu rilis bersamaan dengan klien yang sudah membaca `stockOutletId`.

### M12 — Paket produk (bundle) `[C]` ✅ Backend selesai (branch `feat/bundle-produk`, sudah disinkronkan dengan `main`)

- **Tujuan**: PRD v2.5 / PRD-12 — OWNER membuat paket berharga tetap dari beberapa produk satuan di outlet yang sama. Stok paket selalu mengikuti stok komponennya, dan laporan per produk tetap benar (tidak ada titik buta, tidak ada hitungan ganda). Riset pasar & alternatif: `docs/research/bundle-produk.md`.
- **Keputusan (22 Des 2026, usulan default; bisa ditinjau ulang)** — rinci di PRD §5:
  - Paket = baris `products` bertipe `BUNDLE`; komponen = produk `SINGLE` aktif milik **outlet yang sama**, minimal 2, **tanpa bersarang**. `product_type` tidak bisa diubah setelah create.
  - Komponen kurang → checkout **ditolak** (`INSUFFICIENT_STOCK`), bukan stok negatif (`CHECK stock_current >= 0` tetap).
  - Alokasi pendapatan proporsional terhadap **harga jual** satuan × qty (BC-56), pembulatan ke bawah + sisa ke komponen bernilai terbesar; semua harga 0 → proporsi qty. Dihitung sekali saat checkout.
  - Paket ikut disalin di `copyCatalog`. Laporan: POS (`getSalesReport`) + rekap bulanan PDF/CSV. Analitik uang masuk tidak berubah (tidak membaca `order_items`).
  - Di luar cakupan: paket lintas outlet, bersarang, pilihan komponen, harga otomatis dari komponen, refund sebagian, impor paket via CSV.
- **Prasyarat** (akhirnya dikerjakan di branch yang sama, bukan PR terpisah):
  - ✅ **Temuan audit #15** — isi `products.ever_sold = 1` saat checkout untuk semua produk yang terjual (termasuk produk tanpa stok). Wajib: aturan hapus dan reset salin katalog untuk paket bergantung padanya karena paket tidak pernah punya `stock_history`.
  - **Temuan audit #14** (belum) — laba kotor masih menganggap HPP kosong = 0. Baris `BUNDLE` sudah dikecualikan dari query HPP, jadi perbaikan #14 nanti tidak terganggu oleh paket.
  - Temuan audit #13 (tanggal refund di laporan) tidak berkaitan langsung.
- **Perubahan kontrak** (`docs/openapi/**`, aditif — sudah diterapkan, lulus `lint:api`):

| Endpoint / skema | Perubahan |
|---|---|
| `ProductType` (enum baru), `ErrorCode.PRODUCT_USED_IN_BUNDLE` (409) | Enum `SINGLE`/`BUNDLE`; kode galat hapus/nonaktif komponen yang dipakai paket |
| `Product` | `productType`, `components[]` (`BundleComponent`: produk, qty, harga, HPP, status, stok terkini). Untuk BUNDLE: `stockCurrent`/`stockTotal`/`outletStocks` = stok turunan, `unlimitedStock` = semua komponen tanpa stok, `costPrice` = Σ HPP komponen (null bila ada yang kosong), `minStockThreshold` = null |
| `POST /pos/products`, `PATCH /pos/products/{id}` | Body `productType` (create saja) + `components[]` (`BundleComponentInput`, 2–20, unik). BUNDLE menolak `unlimitedStock`/`initialStock`/`minStockThreshold`/`costPrice`. Komponen tidak valid → 422 per `components.<i>.productId`. PATCH `components` = ganti seluruh isi |
| `GET /pos/products` | Query `productType` (form paket memilih komponen SINGLE) |
| `PATCH /pos/products/{id}/status`, `DELETE /pos/products/{id}` | 409 `PRODUCT_USED_IN_BUNDLE`; aktifkan paket dengan komponen nonaktif → 409 `PRODUCT_INACTIVE` (BC-55) |
| `POST /pos/products/{id}/stock` | Paket → 409 `CONFLICT` |
| `GET /pos/products/{id}/stock/history`, `GET /pos/stock/low` | Paket: riwayat kosong, tidak pernah muncul di stok menipis |
| `POST /pos/cart/validate` | `CartLineCheck.productType`; `available` paket = stok turunan |
| Checkout tunai/QRIS | Paket dipecah ke komponen; isi paket berubah di tengah checkout → 409 `CONFLICT` |
| `Order.items[]` (detail, struk, checkout) | `OrderItem.productType` + `components[]` (`OrderItemComponent`, total = alokasi). Baris `COMPONENT` **tidak** muncul di level atas `items`, jadi klien lama tetap menampilkan paket sebagai satu baris |
| `POST /pos/catalog/copy` | `CopyCatalogResult.bundlesCopied`, `bundlesSkipped`; `productsCopied` = produk SINGLE |
| `GET /pos/reports/sales` | `bundleSales[]` (`BundleSalesItem`), `productBreakdown[]` (`ProductSalesItem`: satuan vs lewat paket), `TopProduct.bundleQuantity` |
| `GET /analytics/revenue/export` | Bagian produk + paket per outlet (PDF; CSV lewat `dataset=produk` dan `dataset=paket`) |

- **Implementasi**:
  - **Migrasi aditif** `<ts>__bundle_products.sql` (pola M9–M11): `products.product_type`, tabel `bundle_components`, `order_items.item_type` + `parent_item_id`. Rollback: drop kolom/tabel (order paket yang sudah ada kehilangan struktur induk-anak).
  - `src/constants/enums.js` + `error-codes.js`: ikuti `ProductType` dan `PRODUCT_USED_IN_BUNDLE` dari kontrak.
  - **CRUD paket** (`pos.service.js` `insertProduct`/`updateProduct`): validasi komponen (SINGLE, aktif, outlet sama, unik, ≥ 2), tulis `bundle_components` dalam transaksi yang sama; PATCH `components` mengunci baris produk paket (`FOR UPDATE`) lalu mengganti isinya. Tolak perubahan `productType` dan field stok/HPP untuk BUNDLE.
  - **Stok turunan** (`STOCK_COLUMNS` di `pos.repository.js`, `toProduct` di `pos.mapper.js`): satu query agregat `FLOOR(MIN(stok_komponen / qty))` dari `outlet_product_stock` komponen (komponen unlimited diabaikan), dipakai daftar/detail produk dan `validateCart`. Tanpa ini paket selalu tampil stok 0.
  - **Checkout** (`buildOrder`, `deductStock`):
    1. Baca komposisi paket di keranjang **tanpa kunci**.
    2. Kunci paket + semua komponen dalam **satu** `findProductsForCheckout` (urut id), lalu `lockOutletStocks` komponen — konvensi urutan kunci "produk dulu, lalu stok outlet" tetap.
    3. **Baca ulang** komposisi; bila berbeda dari langkah 1 → 409 `CONFLICT` (klien memvalidasi ulang keranjang). Ini mencegah deadlock akibat mengunci komponen setelah paket.
    4. Pastikan setiap komponen masih aktif (pengaman tambahan selain BC-55).
    5. Expand paket ke qty komponen, gabungkan dengan produk satuan yang sama, lalu `deductStock` seperti biasa (LOW_STOCK komponen ikut jalan). `stock_history` tetap **satu baris agregat per produk**; bila ada qty dari paket, `note` = "Termasuk via paket: <nama> ×<qty>, …".
    6. Tulis `order_items`: satu baris `BUNDLE` (harga paket, `cost_price` NULL) + N baris `COMPONENT` (`parent_item_id`, qty total, `sell_price` snapshot, `line_total` = alokasi, `cost_price` snapshot).
    7. Set `ever_sold = 1` untuk paket, komponen, dan produk satuan di order itu. Ini juga berlaku untuk order QRIS yang akhirnya batal atau kedaluwarsa, karena produknya sudah dirujuk riwayat order.
  - **Kembalikan stok** (`restoreOrderStock`): filter `item_type <> 'BUNDLE'`. Tanpa filter, `lockOutletStocks` membuat baris stok fiktif untuk paket. Berlaku untuk refund, batal, dan kedaluwarsa (`payments.service.js` `closePayment` → `releaseOrderStock`).
  - **Guard katalog**: `adjustStock` menolak BUNDLE (409, pola produk tanpa stok); `deleteProduct` menolak produk yang dirujuk `bundle_components` mana pun (409 `PRODUCT_USED_IN_BUNDLE`) dan menghapus baris komposisi paket sebelum menghapus paket (FK); `setProductStatus` menolak menonaktifkan komponen paket aktif dan mengaktifkan paket berkomponen nonaktif; `importProductsCsv` selalu SINGLE.
  - **Salin katalog** (`copyCatalog`): kriteria reset = pernah masuk `order_items` (`hasOrderItems`, BC-25 dari `main`; baris BUNDLE & COMPONENT ikut terhitung) **atau** punya `stock_history` → nonaktifkan; selain itu hapus. Sebelum menghapus produk, hapus baris `bundle_components` yang merujuknya (sebagai paket maupun komponen) agar FK tidak menolak — termasuk komponen yang ditambahkan ke paket nonaktif setelah paket itu laku. Salin SINGLE dulu sambil mencatat peta `id sumber → id baru`, lalu salin BUNDLE aktif dengan komponen terpetakan; paket yang komponennya tidak tersalin dilewati (`bundlesSkipped`). **Wajib sejak hari pertama**: tanpa perubahan ini, `listActiveProductsForOutlet` + `insertProduct` menyalin paket sebagai produk SINGLE berstok 0.
  - **Detail order & struk** (`toOrder` di `pos.mapper.js`, `GET /pos/orders/{id}/receipt`): kelompokkan `COMPONENT` di bawah induk `BUNDLE` lewat `parent_item_id`.
  - **Laporan** (`getSalesReport`): `topProducts` & HPP/laba membaca `SINGLE` + `COMPONENT`; `bundleSales` membaca `BUNDLE`; `productBreakdown` per (outlet, produk) dengan qty satuan vs via paket. Revenue tetap dari `orders`. Rekap PDF/CSV (`recap-pdf.js`, `analytics.service.js` `buildCsv`): dua bagian baru per outlet.
- **Catatan teknis / risiko**:
  - **Konkurensi**: checkout paket mengunci baris `products` komponen, sehingga checkout produk satuan yang sama ikut diserialkan (benar, sama seperti M10).
  - **Kompatibilitas klien**: aditif. Klien lama melihat paket sebagai produk biasa dengan stok turunan, dan item order paket sebagai satu baris. Klien wajib membaca `productType` sebelum menawarkan stok masuk/koreksi.
  - **Data lama**: semua produk dan item order lama otomatis `SINGLE` lewat default kolom.
- **Status klien (rencana)**:

| Klien | Pekerjaan | Rujukan |
|---|---|---|
| fe-web | Form paket (pilih komponen SINGLE + qty), label & stok turunan paket di daftar/detail produk dan grid Kasir, sembunyikan stok masuk/koreksi untuk paket, struk & detail transaksi berkelompok, laporan penjualan paket + rincian produk, hasil salin katalog, galat `PRODUCT_USED_IN_BUNDLE` | `fe-web/docs/BUNDLE-PRODUK-FE.md` |
| fe-mobile | Sama dengan web (tanpa impor CSV). Butuh dukungan katalog per outlet (PRD v2.4) di mobile lebih dulu | `fe-mobile/docs/bundle-produk-handoff.md` |

- **DoD backend**: kontrak lulus `lint:api` + bundle (✅ sudah); migrasi up/down diuji di Oracle lokal; unit: alokasi pembulatan (Σ alokasi = harga paket, sisa ke komponen terbesar, semua harga 0) dan stok turunan (komponen unlimited, semua unlimited, qty > 1); integrasi di `pos.test.js` / `pos-outlet-stock.test.js` (lihat `docs/TESTING_STRATEGY.md` baris M12): checkout paket memotong stok komponen di outlet order saja, gabungan paket + satuan, komponen kurang → 422, cancel/expiry/refund mengembalikan stok komponen tanpa baris stok paket, adjust stok paket → 409, guard hapus/nonaktif komponen, komponen beda outlet → 422, salin katalog membawa paket terpetakan, laporan tanpa hitungan ganda; seluruh suite lama tetap hijau.
- **Sinkronisasi dengan `main` (27 Des 2026)**:
  - **BC-25 (`hasOrderItems` + FK `order_items.product_id`)** menggantikan `ever_sold` sebagai acuan hapus produk & reset salin katalog. Karena baris `BUNDLE` dan `COMPONENT` sama-sama menyimpan `product_id`, paket yang laku dan komponen yang laku lewat paket tetap tidak bisa dihapus (juga setelah komponen dikeluarkan dari paket). `ever_sold` tetap diisi saat checkout, tetapi tidak lagi dibaca.
  - **Tambah produk ke beberapa outlet (`outletIds`, M11)**: `insertProduct` milik paket digabung ke `insertProductRow` (transaksi luar, dipakai juga impor CSV). Paket dengan `outletIds` lebih dari satu outlet → 422 `field=outletIds`, karena isi paket merujuk produk satu outlet.
  - **Checkout CPM (M13)**: `createPendingQrisOrder` memakai `locked` dari `buildOrder`, jadi MPM dan CPM sama-sama memotong stok komponen paket; CPM ditolak (06) atau lewat TTL mengembalikan stok komponen lewat `releaseOrderStock`.

### M13 — Checkout POS dengan QRIS CPM `[B+C]` ✅ Backend selesai (branch `feat/pos-checkout-cpm`, belum dirilis)

- **Tujuan**: PRD v2.6 POS-19 — keranjang dibayar dengan memindai QR pelanggan; stok & laporan sama dengan checkout QRIS MPM. Tanpa migrasi DB.
- **Keputusan (23 Des 2026)**:
  - Endpoint terpisah `POST /pos/orders/checkout/cpm`; `/qris/cpm` (nominal bebas) tetap. Payment `source=POS` + `qrMode=CPM`, sehingga analitik, laporan, dan settlement tidak berubah.
  - Penyedia dipanggil **setelah** order & reservasi stok di-commit (HTTP tidak memegang lock).
  - CPM PENDING tidak bisa dibatalkan (POS-05); idempotensi lewat `requestId` = id pembayaran.
- **Perubahan kontrak (aditif)**: `CheckoutCpmRequest`, `requestId` di `/qris/cpm`, `Order.payment.qrMode`, `cpmMax` di `/reference/nominal-limits`. Perubahan perilaku: batal CPM PENDING kini 409.
- **Catatan teknis / risiko**:
  - `CPM_PENDING_TTL_SEC` harus > (1 + `CPM_SYNC_POLL_ATTEMPTS`) × `QRIS_PROVIDER_TIMEOUT_MS`, agar job tidak menggagalkan transaksi yang masih ditagih.
  - `03` yang melewati TTL menjadi FAILED (QR-16). Bila penyedia melunasinya setelah itu, uangnya tidak tercatat; penyedia sungguhan butuh reversal.
  - Merge dengan paket produk (M12): ✅ `createPendingQrisOrder` memakai `locked`; uji CPM dengan paket di `payments.test.js` (00 memotong stok komponen, 06 mengembalikannya).
- **Klien (pending)**: tombol "Pindai QR pelanggan" di keranjang (fe-web, fe-mobile), kirim `requestId`, sembunyikan QR & "Batalkan" bila `payment.qrMode=CPM` dan PENDING.

### M14 — Catatan per item di checkout `[C]` ✅ Backend selesai (branch `feat/catatan-item-pos`, belum dirilis)

- **Tujuan**: PRD v2.8 — catatan untuk satu produk di keranjang (mis. “less sugar”), terpisah dari `orderNote`.
- **Perubahan kontrak (aditif)**: `CartItemInput.note` dibatasi `maxLength: 40`; `OrderItem.note` hanya ada bila terisi. Klien lama tanpa catatan tidak terdampak.
- **Migrasi aditif** `20261223120001__order_item_notes.sql`: `order_items.note`.
- **Catatan teknis / risiko**:
  - Catatan di-trim; string kosong disimpan `NULL`. `POST /pos/cart/validate` ikut menerima `note` (skema item sama) dan mengabaikannya.
  - Deploy backend **sebelum** mengaktifkan `EXPO_PUBLIC_POS_ITEM_NOTES_ENABLED` di mobile: backend lama menolak `items[].note` (422).
  - Nama migrasi lebih lama daripada `20261224100001`, sehingga `npm run migrate:down` tidak membatalkannya lebih dulu (rollback mengambil nama terbesar). Rollback manual: drop kolom `order_items.note` dan hapus barisnya di `schema_migrations`.
- **Klien**: mobile sudah siap di balik flag di atas. Uji dari APK staging setelah deploy.

---

## 6. Pembagian Tim & Paralelisasi (3 track, ciut ke 2)

**Model**: M0 digarap **bersama/pair**; sesudahnya **kepemilikan per domain** (satu orang memiliki modul utuh: schema→migrasi→service→controller→mapper→test).

### Track → modul & tabel
| Track | Modul (`src/modules/`) | Tabel |
|---|---|---|
| **A — Identitas & Lifecycle** | `auth, onboarding, merchant, backoffice, reference, wondr, outlets` | USERS, SESSIONS, LOGIN_HISTORY, APPLICATIONS(+history,+documents), MERCHANTS(+history), REF_*, SIM_ACCOUNTS(+mutations), NASABAH_PROFILES, OUTLETS(+change history) |
| **B — Uang** | `qris, payments, webhook, analytics, settlement` | QRIS_STATIC, PAYMENTS, WEBHOOK_LOG, SETTLEMENTS |
| **C — POS** | `pos-feature, catalog, stock, cashier, orders, notifications` | CATEGORIES, PRODUCTS(+images), STOCK_HISTORY, CASHIERS, ORDERS(+items), NOTIFICATIONS |

**Ciut ke 2 orang**: Dev1 = A+B, Dev2 = C+M6.

### Critical path
`M0` → paralel (A:`M1`→`M2` · B:`M3` · C:`M4`) → `M5` (konvergensi: order = pembayaran × POS) → `M6` → `M7` → `M8` (butuh onboarding M2 + pembayaran M3 + notifikasi M6) → `M9` (kontrak → migrasi+backfill → A `outlets`/`wondr`/auth kasir ∥ B qris/webhook/analytics/settlement ∥ C pos → klien).

### Bentrok file (verdict: nyaris nol)
- **Nol**: `src/modules/<domain>/**`, `docs/openapi/**` path per owner, test per modul.
- **Rendah**: `constants/*`, `lib/*`, `middlewares/*`, `app.js`, `config/env.js` — disentuh **hanya M0**, lalu read-only.
- **Sepele**: `routes/index.js` append-only 1 baris/modul.
- **Migrasi**: nama **timestamp** `YYYYMMDDHHMMSS__nama.sql` (tanpa tabrakan); urutan FK didokumentasikan; tabel core (USERS/MERCHANTS/REF_*) dibuat M0 agar domain bisa FK.

### Ketergantungan lintas-developer → interface dibekukan di M0/B0, lalu mock
| # | Ketergantungan | Mitigasi |
|---|---|---|
| 1 | `orders` checkout QRIS (C) → `payments.createForOrder()` (B) | Bekukan signature di M0; C pakai stub sampai B siap; M3 sebelum M5 |
| 2 | `backoffice` APPROVE (A) → QRIS statis (B) | Util `qris.buildStaticEmv()` murni di shared lib M0 |
| 3 | **Nonaktif POS (FEAT-03)** = orkestrasi A+B+C (cek QRIS PENDING B · nonaktif kasir C · cabut sesi A) | Satu service orkestrator; **titik koordinasi khusus** |
| 4 | `auth` login kasir (A) → `cashierRepo.findByUsername()` (C) | Sepakati signature repo kasir di awal M4 |
| 5 | `cashier` riwayat login (C) → `LOGIN_HISTORY` (A) | Baca via repo/view disepakati; skema LOGIN_HISTORY dibekukan M1 |
| 6 | `analytics`/laporan (B/C) baca PAYMENTS↔ORDERS | M6 setelah M3 & M5 stabil |
| 7 | Guard bersama `req.user{userId,role,merchantId}` | Dibuat M0, read-only semua |
| 8 | `onboarding`/`backoffice` APPROVE (A) → rekening simulasi `wondr` (A) → `settlement` (B) membaca PAYMENTS | `onboardingService.assertSettlementAccount` dipakai di upsert/submit/APPROVE; settlement hanya membaca `merchants.settlement_account_id` (M9: `outlets.settlement_account_id`) |
| 9 | **M9** `outlets` (A) dipakai `qris`/`webhook`/`payments`/`settlement` (B) dan `pos` (C) | Bekukan dulu `outletsRepo.findById/findByNmid/findPrimary(merchantId)` + kolom `outlet_id`; helper bersama `resolveOutletId(req, bodyOutletId)` (CASHIER → token, OWNER → body/utama, validasi milik merchant & ACTIVE) di `middlewares/auth.js` |
| 10 | **M9** login kasir per outlet (A) ↔ kasir CRUD + pindah outlet (C) | Sepakati `users.outlet_id` + klaim JWT `outletId`; pindah outlet memakai `session-revocation` yang sama dengan nonaktif kasir |

### DAG task (contoh backbone; tiap task punya `Depends on`/`Blocks`)
| Task | Depends on | Blocks |
|---|---|---|
| `migrate-core` (USERS, MERCHANTS, REF_*) | migration-runner | semua migrasi domain |
| `auth-middleware` + guards | jwt-util (M0) | semua endpoint terproteksi |
| `login-owner` | register → otp-verify, SESSIONS | semua fitur OWNER |
| `approve`/QR-01 (A) | submit, qris-static-util (M0), MERCHANTS | fitur merchant B & C |
| `payments.createForOrder` (B) | PAYMENTS (M3) | webhook, **checkout-QRIS (C)** |
| `catalog`+`stock` (C) | pos-feature | **checkout (C)** |
| `checkout-QRIS` (C) | catalog+stock+cashier, **payments.create (B)** | refund, laporan |
| `analytics`/laporan | PAYMENTS (B) + ORDERS (C) | — |
| `sim-accounts` + `bank-account/check` (A) | USERS (NASABAH), migrasi M8 | ONB-12 di onboarding & APPROVE |
| `settlement` job (B) | PAYMENTS (B), `sim-accounts` (A), notifikasi (C), mailer | riwayat settlement OWNER (mobile/web) |
| `outlets` + backfill (A, M9) | kontrak M9, migrasi `outlets`/`nasabah_profiles` | routing QRIS per outlet (B), settlement per outlet (B), order/kasir per outlet (C), semua klien |
| `outlet-change` OTP (A, M9) | `outlets`, `auth.otp.js`, mailer | tambah/ubah/ganti rekening/nonaktif outlet di klien |

### Konvensi kerja
- Branch kecil per modul; PR lewat **gate CI** (lihat `docs/TESTING_STRATEGY.md`).
- Contract-first: kontrak dibekukan → **Prism mock** (`npm run mock:api`) melayani dependensi yang belum jadi & tim frontend.
- Definisi selesai global = test lulus (sukses+tolak+kosong) + coverage floor + lint + kontrak valid.

## 7. Urutan eksekusi yang disarankan
1. **M0 bersama** (fondasi + semua tabel + util + middleware) — jangan fan-out sebelum ini hijau.
2. Fan-out: A `M1→M2`, B `M3` (prioritaskan `payments.createForOrder` + QRIS statis util), C `M4`.
3. C `M5` setelah B menyerahkan interface pembayaran.
4. `M6` lalu `M7` saat data & modul stabil.
5. `M8` (rekening simulasi → ONB-12/13 → settlement + email), lalu klien: fe-backoffice ✅, fe-web, fe-mobile, simulator (lihat "Status klien" di M8).
6. `M9` (PRD v2.2): kontrak OpenAPI → migrasi aditif + `outlet:backfill` → modul `outlets` + OTP → routing QRIS/pembayaran/settlement per outlet ∥ POS/kasir per outlet → migrasi `NOT NULL` → klien (lihat "Status klien" di M9). Login kasir dengan `outletCode` dirilis serentak dengan fe-web & fe-mobile.
7. `M12` (PRD v2.5): perbaikan `ever_sold` (#15, + #14) di PR terpisah → kontrak (✅) → migrasi aditif → CRUD paket + stok turunan → checkout/restore/guard → salin katalog → laporan & rekap → klien (lihat "Status klien" di M12). Kontrak aditif, jadi backend bisa dirilis sebelum klien.
