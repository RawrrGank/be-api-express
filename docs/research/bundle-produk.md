# Riset: Mode Bundle / Paket Produk

Tanggal: 21 Des 2026 · Status: **keputusan diambil 22 Des 2026 (usulan default; bisa ditinjau ulang)**. Fitur ini sudah masuk PRD v2.5 (PRD-12, BC-54 sampai BC-56), kontrak OpenAPI, dan `docs/IMPLEMENTATION_PLAN.md` (M12). Backend sudah diimplementasikan di branch `feat/bundle-produk`; klien web dan mobile belum.

> **Revisi 22 Des 2026 (review rancangan).** Rancangan §5 dicek ulang terhadap kode `main` dan ditemukan beberapa celah. Celah itu kini ditulis sebagai aturan #12 sampai #17 di §5, dan koreksi kecil di bagian laporan. Keputusan §6 sudah diisi.

> **Revisi 21 Des 2026 (sinkron dengan `main` @ `ac98566`, 22 Des 2026).** Sejak versi pertama dokumen ini, ada tiga perubahan di repo yang memengaruhi rancangan:
> - **M10, stok per outlet (PRD v2.3).** Stok pindah ke tabel `outlet_product_stock`, dan `products.stock_current` sudah tidak ditulis lagi.
> - **M11, katalog per outlet (PRD v2.4, PRD-11, BC-51 direvisi).** Produk dan kategori kini milik satu outlet, ditambah fitur salin/reset katalog antar-outlet.
> - **Perbaikan audit (`b2eb205`).** Pengembalian stok sudah dijumlah per produk, dan transisi batal/refund sudah bersyarat.
>
> Bagian §1–§3 (riset pasar) tidak berubah. Bagian §4–§7 ditulis ulang mengikuti kondisi kode sekarang. Nomor milestone bundle sekarang **M12**, karena M10 dan M11 sudah terpakai.

## 1. Ringkasan

- **wondr Merchant (BNI) yang asli tidak punya bundle.** Aplikasinya juga tidak punya katalog, stok, maupun POS. Livin' Merchant (Mandiri) dan BRImerchant punya POS dan katalog, tetapi tidak ada bukti publik soal bundle. Kalau kita membuatnya, fitur ini akan jadi **pembeda** dibanding aplikasi merchant bank lain.
- Fitur bundle yang terdokumentasi hanya ada di **POS khusus**: Moka (GoTo), Mekari POS, Majoo, Qasir, Loyverse, Square, Shopify, Lightspeed, dan Odoo.
- Keluhan merchant yang paling sering muncul justru **titik buta di laporan**. Contohnya: penjualan komponen lewat paket tidak muncul di laporan per produk (Square, Lightspeed, Moka versi awal), atau HPP paket tidak tercatat sehingga margin terlihat terlalu besar.
- Rekomendasi: bundle sebagai **produk bertipe BUNDLE milik satu outlet** (sama seperti produk biasa sejak M11), dengan komponen dari **outlet yang sama**. Stok bundle **diturunkan** dari stok komponen di outlet itu (`outlet_product_stock`). Simpan **snapshot baris induk dan baris komponen** di `order_items`, dengan pendapatan komponen dialokasikan secara proporsional. Laporan menampilkan dua sudut: **per paket** dan **per produk (satuan vs via paket)**.

## 2. Validasi existing wondr Merchant & kompetitor

| Aplikasi | POS/katalog/stok | Bundle | Catatan | Sumber |
|---|---|---|---|---|
| **wondr Merchant (BNI)** | Tidak ada | Tidak ditemukan | Rilis 21 Agu 2026: registrasi, rekening, QRIS, monitoring transaksi, settlement 5x/hari | [bcasekuritas](https://bcasekuritas.co.id/latest-news/news/bni-luncurkan-fitur-bnidirect-bisnis-dan-wondr-merchant) |
| BNI Merchant (lama) | Laporan + tambah kasir saja | Tidak ditemukan | Tidak ada katalog/stok | [App Store](https://apps.apple.com/us/app/id1588252566) |
| **Livin' Merchant (Mandiri)** | Ada: kasir, katalog/etalase, **varian**, stok, Laporan Produk, multi-outlet | Tidak ditemukan | Yang disebut hanya varian | [katalog](https://www.bankmandiri.co.id/livin-merchant/katalog), [laporan produk](https://bankmandiri.co.id/livin-merchant/laporan/produk) |
| BRImerchant (BRI) | Ada katalog POS + checkout | Tidak ditemukan | | [katadata](https://katadata.co.id/amp/info/69490807e843d/cara-login-brimerchant-khusus-pegawai-permudah-kelola-transaksi/) |
| **GoBiz / GoFood** | Menu merchant | Tidak jelas | Hanya ada satu artikel kampanye yang menyebut "menu bundle" bisa dibuat di GoBiz, tanpa dokumentasi mekanisme | [gojek blog](https://gojek.com/blog/gobiz/optimalisasi-penjualan-le-minerale) |
| **Moka POS (GoTo)** | Ada | **Ya, "Bundle Package"** | Harga tetap per paket (boleh beda per sales type). Komponen memakai inventory yang sama dengan produk satuan. Tidak bisa digabung dengan promo atau split bill. Refund per paket utuh. Laporan per paket vs a la carte pernah jadi masalah dan masuk roadmap | [help 1](https://help.mokapos.com/mengenal-fitur-bundle-package-fitur-untuk-membuat-menu-paket), [help 2](https://help.mokapos.com/limitasi-dan-cara-menyelesaikan-kendala-dalam-fitur-bundle-package), [case study](https://ivanaelisa.com/bundling-menu/) |
| Mekari POS F&B | Ada | Ya, "Package Product" | Stok paket diisi **manual**. Komponen tetap dipotong dan **boleh jadi negatif** (contoh yang sebaiknya tidak ditiru) | [help-center](https://help-center.mekari.com/hc/en-us/articles/56520507101081) (dari cuplikan pencarian, halaman 403) |
| Majoo | Ada | Ya, minimal 2 produk | Harga paket bisa beda per outlet | [panduan](https://majoo.id/panduan-pengguna/detail/120) |
| Qasir | Ada | Ya + rekomendasi bundle | Mekanisme tidak dijelaskan | [blog](https://blog.qasir.id/en/tips/manfaatkan-fitur-rekomendasi-bundel-qasir-strategi-cerdas-tingkatkan-penjualan-optimalkan-stok?region=id) |
| Pawoon, Olsera | Ada | Tidak ditemukan | | |

Catatan: "tidak ditemukan" berarti tidak ada bukti publik. Isi aplikasi setelah login (GoBiz in-app help, laporan Moka) tidak dicek.

## 3. Mekanisme bundle di POS lain

| Sistem | Stok bundle | Komponen habis | Bundle bersarang | Laporan |
|---|---|---|---|---|
| Shopify Bundles | **Turunan**: min(stok komponen ÷ qty) | — | — | Per komponen **dan** per bundle; harga dialokasikan ke komponen |
| Lightspeed X | Turunan, bundle tanpa stok sendiri | Bundle tampil 0 | **Tidak boleh** | Komponen tidak terlihat (dikeluhkan pengguna) |
| Odoo (kit) | Turunan, dihitung rekursif | Tidak bisa dijual | Boleh | Sales order 1 baris kit, gudang per komponen |
| Square Retail | Potong komponen | Hanya bisa dijual bila semua komponen ada | — | 1 baris bundle saja (dikeluhkan pengguna) |
| Loyverse | Potong komponen, HPP = Σ cost komponen | — | Boleh, maks 3 level | — |

Sumber lengkap ada di riset subagen: [Shopify dev](https://shopify.dev/docs/apps/build/product-merchandising/bundles/start-building), [Lightspeed API](https://x-series-api.lightspeedhq.com/docs/products_creating_composites), [Odoo kit](https://www.odoo.com/documentation/18.0/applications/inventory_and_mrp/manufacturing/advanced_configuration/kit_shipping.html), [Square](https://squareup.com/help/us/en/article/8057-create-managing-bundles-with-square-for-retail), [Loyverse](https://help.loyverse.com/help/how-create-composite-item).

**Alokasi pendapatan ke komponen** (agar laporan per produk tetap benar):
- Standar akuntansi (IFRS 15 / ASC 606, relative standalone selling price): `alokasi_i = harga_bundle × (harga_satuan_i × qty_i) / Σ(harga_satuan × qty)`. Sumber: [PwC](https://viewpoint.pwc.com/dt/us/en/pwc/accounting_guides/revenue_from_contrac/revenue_from_contrac_US/chapter_5_allocating_US/54allocating_discoun_US.html), [Deloitte](https://dart.deloitte.com/USDART/home/codification/revenue/asc606-10/roadmap-revenue-recognition/chapter-7-step-4-allocate-transaction/7-4-allocation-a-discount).
- Pembulatan rupiah: bulatkan ke bawah per komponen, lalu sisanya diserap komponen bernilai terbesar sehingga Σ alokasi = harga bundle persis. Sumber: [SKU.io](https://www.sku.io/docs/guides/products/bundles-and-kits/bundle-pricing-and-proration/). Bila semua harga 0, pakai proporsi qty.
- Hitung **sekali saat transaksi** lalu simpan. Mengedit bundle tidak boleh mengubah order lama.

**Pitfall yang dilaporkan merchant:**
1. Bundle dicatat sebagai satu SKU tanpa HPP, sehingga margin melambung (contoh vendor: tampil 80% padahal sekitar 40%).
2. Stok komponen tidak berkurang, sehingga terjadi oversell.
3. Harga bundle tidak ikut berubah saat harga komponen naik.
4. Penjualan komponen lewat bundle tidak terlihat di laporan per item. Inilah titik buta yang ingin dihindari.

## 4. Kondisi kode saat ini (yang terdampak)

Kondisi per `main` @ `ac98566` (M10 + M11 + perbaikan audit sudah di-merge; commit terbaru `ac98566` hanya menambah `qrString` di respons pembayaran dan tidak menyentuh POS).

| Area | Kondisi sekarang | Dampak bundle |
|---|---|---|
| Kepemilikan katalog (`products.outlet_id`, M11) | Produk dan kategori milik **satu outlet**. Harga per outlet otomatis. Nama/SKU unik per outlet hanya untuk produk aktif (`ux_products_outlet_name/sku`, `active = 1`) | Bundle juga milik satu outlet. **Komponen wajib dari outlet yang sama** dengan bundle. Tidak ada bundle lintas outlet |
| Stok (`outlet_product_stock`, M10) | Stok per (outlet, produk). Baris yang belum ada dianggap 0 dan dibuat saat pertama kali ditulis (`lockOutletStocks`). `products.stock_current` deprecated | Bundle **tidak punya baris stok**. Ketersediaannya dihitung dari stok komponen di outlet pemilik bundle |
| Urutan kunci (`pos.repository.js`, komentar "Stok per outlet") | Konvensi: kunci baris `products` dulu (urut id), baru `outlet_product_stock` (urut `product_id`). Dipakai checkout, adjust, ubah produk, release, dan refund | Checkout paket harus mengunci **bundle + semua komponennya** dalam satu `findProductsForCheckout` (urut id), lalu `lockOutletStocks` untuk komponen. Urutan ini tidak boleh dilanggar supaya tidak deadlock |
| Checkout (`buildOrder`, `deductStock` di `pos.service.js`) | `deductStock` menjumlahkan qty per `productId`, lalu memotong stok outlet order dan mencatat `stock_history` SALE + LOW_STOCK per outlet | Paket cukup **di-expand** ke qty komponen sebelum `deductStock`. Paket dan produk satuan yang sama otomatis tergabung. LOW_STOCK komponen ikut jalan |
| `order_items` | Snapshot nama/harga/HPP/qty, tanpa FK ke `products` dan tanpa relasi induk-anak | Perlu kolom `item_type` + `parent_item_id` |
| Kembalikan stok (`restoreOrderStock` → `refundOrderStock` / `releaseOrderStock`) | Mengembalikan stok ke outlet order untuk **semua** `order_items` yang `product_id`-nya tidak null, dijumlah per produk. Produk `unlimited_stock` dilewati | **Wajib** difilter `item_type <> 'BUNDLE'`. Kalau tidak, `lockOutletStocks` akan membuat baris stok untuk bundle dan "mengembalikan" stok fiktif |
| `validateCart` | `available` = `findOutletStocks` (stok outlet, tanpa kunci) | Untuk paket: `FLOOR(MIN(stok_komponen / qty))`, dengan komponen `unlimited_stock` diabaikan |
| Daftar/detail produk (`STOCK_COLUMNS` di `pos.repository.js`, `toProduct` di `pos.mapper.js`) | `stockCurrent` diambil dari baris `outlet_product_stock`; baris tidak ada = 0 | Tanpa perubahan, bundle selalu tampil **stok 0** di layar kasir/OWNER. Stok bundle harus dihitung dari komponen (rumus yang sama dengan `validateCart`) |
| Detail order & struk (`getOrder`, `GET /pos/orders/:orderId/receipt` → `toOrder`) | `items` dikembalikan datar, satu baris per `order_items` | Struk akan menampilkan komponen dengan harga alokasi sebagai baris terpisah. Item harus dikelompokkan: baris `BUNDLE` sebagai induk dengan `components[]` dari `parent_item_id` |
| Stok menipis (`listLowStock`) | Hanya produk `unlimited_stock = 0` dengan `min_stock_threshold` terisi | Aman selama bundle disimpan dengan `min_stock_threshold` NULL (komponen tetap terpantau) |
| Stok masuk/koreksi (`adjustStock`, termasuk kasir lewat POS-18) | Bisa untuk produk mana pun di outlet; produk `unlimited_stock` ditolak `409 CONFLICT` | Tolak juga untuk produk BUNDLE dengan pola yang sama (`409 CONFLICT`), karena bundle tidak punya stok sendiri |
| Ubah produk jadi tanpa stok (`updateProduct`) | Menolkan stok semua outlet dan mencatat ADJUSTMENT | Tidak relevan untuk bundle. Untuk komponen tetap berlaku, dan bundle mengikuti otomatis |
| Salin/reset katalog (`copyCatalog`, PRD-11) | Produk tujuan yang punya `stock_history` dinonaktifkan, sisanya dihapus (kriterianya `countStockHistory`, bukan `ever_sold`). Produk aktif sumber disalin dengan **id baru**, dan foto tidak ikut | Bundle sumber harus ikut disalin **dan komponennya dipetakan ke id produk baru** di outlet tujuan. **Masalah:** bundle tidak pernah punya `stock_history`, jadi dengan kriteria sekarang bundle yang sudah laku akan **dihapus** saat reset. Kriteria reset harus ditambah `ever_sold`. Baris `bundle_components` milik produk yang dihapus juga harus dihapus lebih dulu, karena FK-nya menolak penghapusan |
| Hapus produk (`deleteProduct`) | Ditolak bila `ever_sold` atau ada `stock_history` | **Masalah:** `ever_sold` masih tidak pernah diisi (temuan audit #15 belum diperbaiki). Bundle tidak pernah punya `stock_history`, jadi bundle yang sudah laku tetap bisa dihapus. Perbaiki `ever_sold` dulu. Hapus/nonaktif komponen yang dipakai bundle aktif juga harus ditolak, dan menghapus bundle harus menghapus baris `bundle_components`-nya lebih dulu (FK) |
| Laporan POS (`getSalesReport`) | `topProducts` = SUM qty `order_items`. `grossProfit` = netSales − Σ(cost × qty), dan masih menganggap HPP kosong = 0 (temuan audit #14 belum diperbaiki). `refundTotal` masih difilter `completed_at` (temuan #13) | Tanpa filter, induk dan komponen **terhitung ganda**. Baris induk ber-HPP NULL akan memperparah #14, jadi perbaiki #14 sekalian. Revenue diambil dari `orders` sehingga aman |
| Rekap PDF/CSV (`recap-pdf.js`, `analytics.service.js` `buildCsv`) | Hanya level transaksi/sumber/outlet/harian, **tidak ada rincian produk** | Perlu bagian baru: Rincian Paket + Rincian Produk. Karena katalog per outlet, rincian dikelompokkan **per outlet** (produk "Kopi" di dua outlet adalah dua produk berbeda) |
| PRD v2.4 §Di luar cakupan | "Varian produk, **promo**…" masih dikecualikan | Bundle = **perubahan cakupan**. Harus masuk PRD (v2.5) dulu, karena penguji hanya membaca PRD, lalu `IMPLEMENTATION_PLAN.md` dan kontrak OpenAPI (SSOT) |

## 5. Rancangan yang direkomendasikan (paling sedikit perubahan)

**Data (satu migrasi aditif, mengikuti pola M9–M11):**
```sql
ALTER TABLE products ADD (product_type VARCHAR2(10) DEFAULT 'SINGLE' NOT NULL
  CHECK (product_type IN ('SINGLE','BUNDLE')));
CREATE TABLE bundle_components (
  bundle_id    VARCHAR2(36) NOT NULL REFERENCES products(id),
  component_id VARCHAR2(36) NOT NULL REFERENCES products(id),
  quantity     NUMBER(10)   NOT NULL CHECK (quantity > 0),
  CONSTRAINT pk_bundle_components PRIMARY KEY (bundle_id, component_id)
);
CREATE INDEX ix_bundle_components_component ON bundle_components (component_id);
ALTER TABLE order_items ADD (
  item_type      VARCHAR2(10) DEFAULT 'SINGLE' NOT NULL CHECK (item_type IN ('SINGLE','BUNDLE','COMPONENT')),
  parent_item_id VARCHAR2(36)
);
```
Bundle tetap memakai tabel `products`, sehingga `outlet_id`, kategori outlet, gambar, aktif/nonaktif, SKU dan nama unik per outlet, harga, daftar produk kasir, dan keranjang langsung bisa dipakai. Bundle **tidak pernah** punya baris di `outlet_product_stock`. `unlimited_stock` dan `min_stock_threshold` milik bundle diabaikan, dan disimpan 0/NULL. Kesamaan outlet antara bundle dan komponen dijaga di service, karena Oracle tidak bisa memeriksanya dengan CHECK lintas baris.

**Aturan bisnis (MVP):**
1. Komponen harus produk SINGLE (**tidak boleh bersarang**), jumlahnya ≥ 2, aktif, dan **milik outlet yang sama** dengan bundle.
2. Stok paket = `FLOOR(MIN(stok_outlet_komponen / qty))`. Komponen `unlimited_stock` diabaikan. Kalau semua komponen unlimited, paket juga unlimited. Penjualan **ditolak** bila salah satu komponen kurang (`INSUFFICIENT_STOCK`, sama dengan produk satuan).
3. Checkout:
   - Kunci baris `products` untuk bundle dan komponennya (urut id), lalu `lockOutletStocks` untuk komponen.
   - Tulis satu baris `BUNDLE`: harga paket, `line_total` = harga × qty, `cost_price` = NULL.
   - Tulis N baris `COMPONENT`: qty = qty paket × qty komponen, `sell_price` = harga satuan snapshot, `line_total` = **pendapatan teralokasi**, `cost_price` = HPP komponen snapshot.
4. `stock_history` SALE untuk komponen di outlet order. `deductStock` menulis **satu baris agregat per produk** (qty paket dan qty satuan sudah dijumlah), jadi `note` diisi "Termasuk via paket: <nama> ×<qty>, …" hanya bila ada qty dari paket. Catatan "via paket <nama>" tunggal akan menyesatkan bila produk yang sama juga terjual satuan atau lewat paket lain.
5. Diskon order tetap di level order seperti sekarang (tidak dialokasikan ke item).
6. Refund tetap per order utuh (refund sebagian di luar cakupan PRD). `restoreOrderStock` hanya membaca baris `SINGLE`/`COMPONENT`.
7. Edit komposisi/harga paket diperbolehkan. Order lama tidak berubah karena memakai snapshot.
8. Komponen yang dipakai bundle **aktif** tidak boleh dihapus atau dinonaktifkan (`409`). Nonaktifkan bundlenya dulu.
9. `adjustStock` untuk produk BUNDLE ditolak (`409 CONFLICT`, sama seperti produk tanpa stok).
10. Salin katalog (PRD-11) ikut menyalin bundle aktif sumber beserta komposisinya. Komponen dipetakan dari id sumber ke id salinan baru. Bundle yang komponennya tidak ikut tersalin (karena nonaktif di sumber) dilewati dan dihitung di respons. Saat reset, produk tujuan dengan `ever_sold = 1` **atau** punya `stock_history` dinonaktifkan, bukan dihapus.
11. `ever_sold = 1` diisi saat checkout untuk **semua** produk yang terjual, termasuk bundle dan produk unlimited. Ini sekaligus menutup temuan audit #15.
12. **Urutan kunci checkout.** Id komponen baru diketahui setelah membaca `bundle_components`, padahal komposisi bisa diedit di antara pembacaan dan penguncian. Mengunci paket dulu lalu komponennya melanggar urut id dan berisiko deadlock. Alurnya: baca komposisi tanpa kunci → kunci paket + semua komponen dalam satu `findProductsForCheckout` (urut id) → `lockOutletStocks` komponen → baca ulang komposisi. Bila berbeda, tolak `409 CONFLICT` agar klien memvalidasi ulang keranjang. Edit komposisi wajib mengunci baris produk paket (`FOR UPDATE`), seperti `updateProduct`.
13. **Salin katalog wajib menangani paket sejak hari pertama.** Tanpa perubahan, `listActiveProductsForOutlet` mengembalikan paket dan `insertProduct` menyalinnya tanpa `product_type`, sehingga paket jadi produk SINGLE berstok 0 di outlet tujuan. Kalau penyalinan paket (aturan #10) ditunda, paket minimal harus dikecualikan.
14. **FK `bundle_components` saat hapus.** Aturan #8 hanya melindungi komponen dari paket **aktif**. Menghapus komponen dari paket **nonaktif** akan ditolak FK (500). Aturannya: produk yang dirujuk paket mana pun tidak bisa dihapus (`409 PRODUCT_USED_IN_BUNDLE`). Saat reset salin katalog, baris komposisi yang merujuk produk yang akan dihapus dihapus lebih dulu. Contoh kasus: paket yang sudah laku dinonaktifkan, tetapi komponen yang ditambahkan setelah penjualan (belum pernah laku) dihapus.
15. **Mengaktifkan kembali paket.** `setProductStatus(active: true)` untuk paket ditolak (`409 PRODUCT_INACTIVE`) bila ada komponen nonaktif. Checkout juga memeriksa status aktif komponen sebagai pengaman, tidak hanya item di keranjang (`validateCheckoutItems`).
16. **`product_type` tidak bisa diubah** setelah produk dibuat. Produk SINGLE yang berubah jadi BUNDLE akan meninggalkan `outlet_product_stock` dan riwayat yatim. Ditolak di `updateProduct` dan di impor CSV (CSV selalu SINGLE).
17. Kode galat baru hanya satu: `PRODUCT_USED_IN_BUNDLE` (409). Sisanya memakai kode yang ada: komponen tidak valid → `422 VALIDATION_ERROR` per `components.<i>.productId`, adjust stok paket → `409 CONFLICT`, aktifkan paket berkomponen nonaktif → `409 PRODUCT_INACTIVE`.

**Laporan, agar tidak ada titik buta:**
- `topProducts` dan HPP/laba: baca baris `SINGLE` + `COMPONENT` (abaikan `BUNDLE`). Koreksi: query laba kotor sekarang (`SUM(cost_price × qty)`) sebenarnya tidak terhitung ganda karena SUM mengabaikan NULL. Yang terhitung ganda adalah `topProducts`. Filter tetap wajib karena begitu temuan #14 diperbaiki (HPP kosong ⇒ laba `null`), baris `BUNDLE` yang HPP-nya NULL akan membuat laba selalu `null`.
- Bagian baru **Penjualan Paket**: baris `BUNDLE` (nama, qty terjual, pendapatan), per outlet.
- **Rincian Produk** di laporan POS dan rekap PDF/CSV: Outlet | Produk | Qty satuan | Qty via paket | Pendapatan (termasuk alokasi) | HPP. Contohnya: "Kopi (Outlet 01) terjual 120: 80 satuan + 40 dari Paket Hemat".
- Invarian yang wajib dites:
  - Σ `line_total` COMPONENT per paket = `line_total` BUNDLE.
  - Total per produk + paket tidak terhitung ganda terhadap `orders.gross_total`.
  - Stok komponen di outlet lain tidak tersentuh.

## 6. Keputusan (22 Des 2026, usulan default; bisa ditinjau ulang)

1. **Cakupan** → masuk PRD v2.5 sebagai **M12** (PRD-12, BC-54 sampai BC-56). Paket ditegaskan **bukan promo** (harga tetap, bukan diskon bersyarat), jadi pengecualian "promo" di §Di luar cakupan tetap berlaku.
2. **Komponen habis** → **tolak penjualan**. Sudah sesuai dengan `CHECK (stock_current >= 0)`.
3. **Basis alokasi pendapatan** → proporsional terhadap **harga jual** satuan × qty (BC-56). Bila semua harga 0, pakai proporsi qty.
4. ~~Harga paket per outlet~~ → **sudah terjawab oleh M11**. Bundle milik satu outlet, jadi harganya otomatis per outlet.
5. **Salin katalog** → paket ikut disalin (aturan #10, #13).
6. **Laporan** → laporan POS + rekap PDF/CSV. Dashboard analytics tidak terdampak, karena dari hasil grep hanya `pos.repository.js` yang membaca `order_items`.
7. **Prasyarat** → **#15 (`ever_sold`) wajib**, karena aturan hapus dan reset paket bergantung padanya. #14 sebaiknya sekalian. #13 tidak berkaitan langsung.

## 7. Langkah berikutnya (urutan sesuai alur repo)

1. ✅ Putuskan poin §6, lalu perbarui **PRD (v2.5) terlebih dahulu**, kemudian `docs/IMPLEMENTATION_PLAN.md` (M12) dan `docs/TESTING_STRATEGY.md`. Dokumen klien: `fe-web/docs/BUNDLE-PRODUK-FE.md` dan `fe-mobile/docs/bundle-produk-handoff.md`.
2. (Opsional, disarankan) Perbaiki prasyarat #15, #14, #13 di PR terpisah.
3. ✅ Kontrak: `docs/openapi/**`. Ditambahkan `productType` dan `components[]` di `Product`, `productType` + `components[]` (bersarang) di `OrderItem` alih-alih `itemType`/`parentItemId` datar, supaya klien lama tetap melihat paket sebagai satu baris; `bundlesCopied`/`bundlesSkipped` di `CopyCatalogResult`; `bundleSales` + `productBreakdown` di `SalesReport`; kode galat `PRODUCT_USED_IN_BUNDLE`. `npm run bundle:api` + `lint:api` lulus tanpa peringatan.
4. Migrasi aditif (§5).
5. POS:
   - CRUD komposisi dengan validasi outlet sama dan tidak bersarang.
   - Expand paket di `buildOrder`/`deductStock`, dan kunci bundle + komponen sesuai konvensi urutan.
   - `validateCart` dan `ever_sold`.
   - Filter `restoreOrderStock`, tolak `adjustStock` untuk bundle, guard hapus/nonaktif komponen.
   - Stok turunan bundle di daftar/detail produk, dan pengelompokan item paket di detail order/struk.
   - `copyCatalog` dengan pemetaan komponen dan kriteria reset `ever_sold`.
6. Laporan: `getSalesReport`, rekap PDF/CSV (per outlet).
7. Tes:
   - Unit: alokasi pembulatan dan stok turunan.
   - Integrasi (di `pos.test.js` / `pos-outlet-stock.test.js`): checkout paket memotong stok komponen di outlet order saja, lalu refund mengembalikan stok, dan laporan tidak terhitung ganda.
   - Integrasi: komponen beda outlet ditolak, dan salin katalog membawa bundle dengan komponen yang sudah dipetakan.
