# PRD v2 — wondr Merchant: Aplikasi Merchant, Dashboard Merchant & POS (Mobile dan Web)

Dec 3, 2026 · @Ashari

PRD v2 hanya memuat kebutuhan fungsional (FR) dan business constraint untuk aplikasi milik merchant: aplikasi mobile dan dashboard web, masing-masing dengan menu POS untuk pemilik dan mode Kasir untuk kasir. Dokumen ini disusun dari PRD lama ditambah keputusan tim tanggal 3 Des 2026. PRD lama tidak diubah. ID requirement lama tetap dipakai supaya rujukan di ClickUp dan kontrak API tidak putus. ID baru diberi nomor lanjutan.

**Pembaruan 15 Des 2026 (v2.1):** ditambahkan simulasi rekening nasabah wondr dan settlement (pencairan dana) simulasi ke rekening tersebut, beserta laporan email ke OWNER. Lihat bagian 3.14, BC-42 sampai BC-46, ONB-12, ONB-13, NOTIF-06, dan keputusan di bagian 5. ID requirement lama tidak berubah.

**Pembaruan 15 Des 2026 (v2.2):** satu merchant kini bisa punya **beberapa outlet**. Setiap outlet punya QRIS statis dan NMID sendiri serta rekening pencairan yang dipilih dari rekening milik OWNER. Menambah atau mengubah outlet, termasuk mengganti rekening, wajib diverifikasi dengan OTP email. Dashboard, mutasi, laporan, dan settlement bisa dilihat per outlet. Kasir ditempatkan di satu outlet dan login memakai kode outlet tersebut. Satu nasabah simulasi bisa punya beberapa rekening. Lihat bagian 3.15 (OUT-01 sampai OUT-09), CSH-04, SIM-06, ANL-06, NOTIF-07, bagian 4.7 (BC-47 sampai BC-53), revisi pada BC-01, BC-03, BC-10, BC-45, AUTH-05, AUTH-07, AUTH-08, SIM-01 sampai SIM-04, STL-01 sampai STL-05, NOTIF-06, dan keputusan di bagian 5. Requirement yang direvisi ditandai *(v2.2)*.

**Pembaruan 21 Des 2026 (v2.3):** stok kini dicatat **per outlet**. Kategori, produk, dan harga tetap satu katalog per merchant, tetapi jumlah stok, stok menipis, dan riwayat stok terpisah untuk setiap outlet. Penjualan, reservasi QRIS, pelepasan reservasi, dan refund hanya memengaruhi stok outlet tempat order dibuat. Kasir bisa melihat stok outletnya dan mencatat stok masuk di outletnya. Transfer stok antaroutlet tetap di luar cakupan. Lihat PRD-10, POS-18, revisi pada PRD-04 sampai PRD-06, PRD-09, POS-01 sampai POS-05, POS-10, BC-23, BC-28, BC-51, tabel hak akses dan notifikasi, serta keputusan di bagian 5. Requirement yang direvisi ditandai *(v2.3)*.

**Pembaruan 21 Des 2026 (v2.4):** **katalog kini per outlet**. Kategori, produk, dan harga tidak lagi berlaku bersama satu merchant — setiap outlet punya katalognya sendiri yang berdiri sendiri, sehingga produk, harga jual, kategori, dan batas stok minimum boleh berbeda di tiap outlet (boleh pula 100% sama). Outlet baru mulai dengan katalog kosong; OWNER mengisinya dengan menambah produk sendiri atau **menyalin seluruh katalog** dari outlet lain milik merchant yang sama (mode ganti-total/reset). Saat menambah produk, OWNER juga bisa langsung menempatkannya ke **beberapa outlet sekaligus** (satu produk per outlet, stok awal sama). Katalog merchant lama dipindahkan ke outlet utama saat migrasi, dan outlet lain mulai kosong. Lihat PRD-11, revisi pada PRD-01, PRD-02, BC-51, bagian 3.9, ruang lingkup bagian 1, dan keputusan di bagian 5. Requirement yang direvisi ditandai *(v2.4)*. Masih di luar cakupan: sinkronisasi katalog antar-outlet, mode salin gabung (merge), transfer stok antaroutlet, dan peran manajer outlet.

**Pembaruan 23 Des 2026 (v2.6):** kasir bisa membayar **keranjang** dengan memindai QR pelanggan (**checkout QRIS CPM**, POS-19). Stok terpotong dan penjualan masuk laporan POS, sama seperti checkout QRIS biasa. CPM nominal bebas (QR-16) tetap ada. Lihat POS-19, revisi pada QR-16, POS-05, POS-14, POS-17, BC-23, BC-34, BC-37, dan BC-40, serta keputusan di bagian 5. Requirement yang direvisi ditandai *(v2.6)*. (v2.5 dipakai paket produk.)

**Pembaruan 23 Des 2026 (v2.7):** ditambahkan **template catatan kasir** (POS-20) di aplikasi mobile, disimpan per outlet di Cloud Firestore. Backend hanya menerbitkan token akses sementara dan tidak membaca isi template. Lihat POS-20 dan keputusan di bagian 5.

**Pembaruan 22 Des 2026 (v2.5):** OWNER bisa membuat **paket produk** (bundle): satu produk berharga tetap yang berisi beberapa produk satuan dari outlet yang sama, misalnya "Paket Hemat" = 1 Kopi Susu + 2 Roti Bakar. Paket tidak punya stok sendiri. Ketersediaannya dihitung dari stok komponennya, dan penjualan, reservasi QRIS, pelepasan reservasi, serta refund paket mengubah stok komponen di outlet order. Laporan penjualan menampilkan penjualan per paket dan rincian per produk (terjual satuan vs lewat paket), dengan pendapatan paket dialokasikan ke komponennya agar tidak ada titik buta maupun hitungan ganda. Paket ikut disalin saat salin katalog. Lihat PRD-12, BC-54 sampai BC-56, revisi pada PRD-02, PRD-03, PRD-04, PRD-06, PRD-09, PRD-11, POS-01, POS-02, POS-06, POS-08, POS-11, ANL-03, BC-25, ruang lingkup bagian 1, tabel hak akses, dan keputusan di bagian 5. Requirement yang direvisi ditandai *(v2.5)*. Di luar cakupan: paket bersarang, paket lintas outlet, pilihan komponen saat transaksi (mis. pilih rasa), harga paket yang mengikuti harga komponen secara otomatis, refund sebagian per paket, dan impor paket lewat CSV.

**Pembaruan 27 Des 2026 (v2.8):** kasir bisa menulis **catatan per item** di keranjang (mis. “less sugar” pada satu produk), terpisah dari catatan per pesanan. Catatan tersimpan di order dan tampil di detail order serta struk. Lihat revisi pada POS-02, POS-06, dan POS-07. Requirement yang direvisi ditandai *(v2.8)*.

**Pembaruan 28 Des 2026 (v2.9):** perbaikan dari temuan QA mobile. Pembayaran yang perlu ditinjau kini mencatat outlet, sebab, dan pembayaran asalnya, dan memicu notifikasi ke OWNER. Catatan pembayaran tetap tampil di detail setelah lunas. SKU yang dikosongkan dibuat otomatis. Riwayat stok menyebut nama pelakunya, dan notifikasi pembayaran diterima menyebut nama outlet sesuai NOTIF-03. Daftar stok menipis kini memuat semua produk aktif yang habis. Lihat NOTIF-08 dan revisi pada QR-10, QR-11, QR-13, QR-14, PRD-02, dan PRD-06. Requirement yang direvisi ditandai *(v2.9)*.

Prioritas memakai MoSCoW: **M** = inti, produk tidak berfungsi tanpanya; **S** = penting, tetapi produk tetap berfungsi tanpanya; **C** = nilai tambah.

## 1. Ruang lingkup

Sistem merchant terdiri dari satu aplikasi mobile dan satu aplikasi web. Fitur POS tertanam sebagai menu di kedua aplikasi dan baru tampil setelah modul POS aktif. Menu yang tampil ditentukan oleh role pengguna dan status modul POS.

Produk ini adalah prototipe pengembangan wondr Merchant milik BNI, dengan fokus pada penambahan fitur POS yang tertanam di aplikasi merchant. Sistem berdiri sendiri dan tidak terhubung ke wondr Merchant maupun wondr by BNI yang sudah berjalan.

| Aplikasi / area | Pengguna | Isi utama |
| --- | --- | --- |
| Aplikasi mobile merchant | OWNER; CASHIER hanya untuk mode Kasir | Registrasi & OTP, onboarding KYC & KYB, status pengajuan, revisi berkas, beranda, QRIS statis per outlet, Terima Pembayaran, mutasi, ringkasan uang masuk, manajemen outlet, notifikasi, profil; menu POS dan mode Kasir (baris di bawah) juga tersedia di aplikasi ini |
| Web — Dashboard Merchant | OWNER | Analitik uang masuk per outlet atau semua outlet, mutasi, unduh QRIS siap cetak per outlet, manajemen outlet, profil usaha, aktivasi dan nonaktivasi modul POS; menu POS dan mode Kasir (baris di bawah) juga tersedia di dashboard ini |
| Manajemen outlet (mobile & web) | OWNER | Daftar outlet, tambah dan ubah outlet, pilih dan ganti rekening pencairan, nonaktifkan outlet; setiap perubahan dikonfirmasi dengan OTP email (bagian 3.15) |
| Menu POS (mobile & web) | OWNER, setelah POS aktif | Kategori, produk, paket produk *(v2.5)*, stok, riwayat stok, akun kasir dan penempatan outlet-nya, riwayat transaksi semua kasir, refund, laporan penjualan per outlet atau semua outlet |
| Mode Kasir (mobile & web) | CASHIER, dan OWNER setelah POS aktif | Grid produk, keranjang, checkout tunai & QRIS, struk digital, riwayat transaksi milik sendiri |
| Riwayat pencairan dana (mobile & web) | OWNER | Daftar dan rincian settlement simulasi yang masuk ke rekening pencairan (STL-04) |
| Simulasi aplikasi nasabah wondr (di simulator QRIS) | NASABAH (simulasi) | Login, daftar rekening, saldo, dan mutasi setiap rekening simulasi untuk melihat hasil settlement (SIM-04) |

Di mobile maupun web, menu POS tampil di navigasi yang sama dengan menu merchant lain, tanpa switcher. Kasir login di aplikasi mobile atau web, di ponsel sendiri maupun perangkat toko, memakai kode outlet tempat ia ditempatkan, dan hanya melihat mode Kasir untuk outlet tersebut.

Aplikasi mobile ditargetkan untuk Android versi 10 ke atas; iOS ikut didukung jika tim memakai framework lintas platform.

Backoffice mengirim keputusan pengajuan lewat API internal berisi status (IN\_REVIEW, APPROVED, NEED\_REVISION, atau REJECTED), catatan, dan daftar field atau berkas yang harus direvisi. Sistem merchant memvalidasi transisi (BC-06), menjalankan QR-01 saat APPROVED, dan mengirim NOTIF-01. Lewat API yang sama, backoffice bisa mengubah status merchant ke SUSPENDED atau kembali ke ACTIVE (BC-04). Detail API ada di dokumen backoffice.

**Di luar cakupan PRD ini:**

- Backoffice verifikator (antrian, review berkas, keputusan) dan super admin. Keduanya dibuat sebagai dokumen terpisah. PRD ini hanya memuat dampak keputusan verifikator ke sisi merchant.
- Simulator pembayaran QRIS. Simulator diperlakukan sebagai sistem eksternal yang menggantikan aplikasi pembeli dan switching QRIS, dan spesifikasinya ditulis di dokumen terpisah. Kontrak penerimaan callback tetap ada di PRD ini (bagian 3.13).
- Semua fitur untuk pembeli (customer).
- Integrasi produksi: e-KYC, Dukcapil/OSS, switching QRIS atau PJSP asli, serta settlement dana sungguhan. Settlement **simulasi** ke rekening simulasi masuk cakupan (bagian 3.14).
- Varian produk, promo (diskon bersyarat, harga coret, beli X gratis Y), mode offline, cetak struk ke printer thermal, dan pengelolaan kas laci per shift. Paket produk berharga tetap **bukan** promo dan masuk cakupan sejak v2.5 (PRD-12).
- Untuk paket produk *(v2.5)*: paket bersarang (paket berisi paket), paket lintas outlet, pilihan komponen saat transaksi (mis. pilih rasa atau ukuran), harga paket yang mengikuti harga komponen secara otomatis, refund sebagian per paket atau per komponen, dan impor paket lewat CSV.
- Untuk multi-outlet *(v2.2, direvisi v2.3 & v2.4)*: transfer stok antaroutlet, sinkronisasi katalog antar-outlet, mode salin katalog gabung (merge), peran manajer outlet, MID atau jenis usaha (MCC) berbeda per outlet, dan peninjauan verifikator untuk outlet tambahan. Sejak v2.4, katalog, harga, dan batas stok minimum dicatat **per outlet** (BC-51) — tiap outlet punya katalog sendiri yang berdiri sendiri tanpa sinkronisasi — dan stok tetap per outlet (v2.3).
- Peran pengguna merchant selain OWNER dan CASHIER, misalnya Manajer atau Admin. Peran NASABAH hanya ada untuk simulasi rekening (bagian 3.14) dan tidak punya akses ke aplikasi merchant.
- PIN untuk ganti kasir di perangkat bersama; kasir login dengan username dan password (AUTH-08).
- Penyelesaian pembayaran berstatus NEEDS\_REVIEW. Di produksi, kasus ini mengikuti alur pengaduan BNI sesuai ketentuan perlindungan konsumen Bank Indonesia.
- Refund sebagian.
- Penjualan per berat atau kuantitas pecahan.
- Pajak dan biaya layanan; harga jual dianggap sudah termasuk pajak.
- Perubahan email atau nomor HP OWNER, dan penghapusan akun.
- Kebutuhan non-fungsional (performa, keamanan, ketersediaan) ditulis di dokumen terpisah.

## 2. Role dan hak akses

Ada dua role di sisi merchant. OWNER dan CASHIER sama-sama bisa memakai mobile dan web. Akun CASHIER hanya ada kalau modul POS aktif. Pembatasan akses berlaku di API, bukan hanya dengan menyembunyikan menu.

| Fitur | OWNER (mobile) | OWNER (web) | CASHIER (mobile & web) |
| --- | --- | --- | --- |
| Registrasi, OTP, onboarding KYC & KYB, revisi | Ya | Tidak | Tidak |
| Lihat status pengajuan | Ya | Ya, hanya baca | Tidak |
| QRIS statis per outlet: tampil, unduh, bagikan | Ya | Ya, unduh siap cetak | Tidak |
| Terima Pembayaran (QRIS dinamis bernominal) | Ya, pilih outlet | Tidak | Tidak |
| Mutasi pembayaran | Ya, per outlet atau semua outlet | Ya, per outlet atau semua outlet | Tidak |
| Analitik uang masuk | Ringkasan dan grafik 7 hari, per outlet atau semua outlet | Lengkap, per outlet atau semua outlet | Tidak |
| Kelola outlet dan rekening pencairan outlet (dengan OTP email) | Ya | Ya | Tidak |
| Aktivasi / nonaktivasi modul POS | Ya | Ya | Tidak |
| Kategori, produk, dan paket produk *(v2.5)* | Ya | Ya | Tidak, hanya lihat di grid POS |
| Stok dan riwayat stok *(v2.3)* | Ya, semua outlet: stok masuk dan koreksi | Ya, semua outlet: stok masuk dan koreksi | Lihat stok outletnya dan catat stok masuk di outletnya (POS-18); tidak bisa koreksi |
| Kelola akun kasir dan penempatan outlet-nya | Ya | Ya | Tidak |
| Transaksi di mode Kasir | Ya, setelah memilih outlet | Ya, setelah memilih outlet | Ya, hanya di outlet tempat ia ditempatkan |
| Riwayat transaksi POS | Semua kasir, per outlet atau semua outlet | Semua kasir, per outlet atau semua outlet | Milik sendiri |
| Batalkan order QRIS PENDING | Ya | Ya | Ya, order miliknya sendiri |
| Buka kembali order QRIS PENDING | Ya | Ya | Ya, order miliknya sendiri |
| Riwayat login dan buka kunci akun kasir | Ya | Ya | Tidak |
| Ubah password sendiri | Ya | Ya | Ya |
| Refund transaksi lunas | Ya | Ya | Tidak |
| Laporan penjualan POS | Ya, per outlet atau semua outlet | Ya, per outlet atau semua outlet | Tidak |
| Riwayat pencairan dana (settlement) | Ya, per outlet atau semua outlet | Ya, per outlet atau semua outlet | Tidak |
| Notifikasi | Push, in-app, email | In-app | Status pembayaran di layar POS |

Di luar aplikasi merchant ada dua peran tambahan untuk simulasi rekening (bagian 3.14): **SUPER\_ADMIN** di backoffice membuat dan mengelola akun nasabah simulasi beserta satu atau lebih rekeningnya, dan **NASABAH** hanya bisa login ke halaman nasabah wondr di simulator untuk melihat saldo dan mutasi rekening-rekeningnya sendiri. NASABAH ditolak di semua API merchant dan backoffice.

## 3. Kebutuhan fungsional

Kebutuhan dikelompokkan per aplikasi. Bagian 3.1 berlaku untuk mobile dan web, bagian 3.2–3.5 terutama untuk aplikasi mobile (3.4 dan sebagian 3.5 juga berlaku di web), bagian 3.6–3.7 untuk Dashboard Merchant web, bagian 3.8 untuk aktivasi POS di mobile dan web, bagian 3.9–3.12 untuk fitur POS di mobile dan web, bagian 3.13 untuk proses sistem di belakang layar, bagian 3.14 untuk simulasi rekening dan settlement, dan bagian 3.15 untuk manajemen outlet di mobile dan web.

Sejak v2.2, setiap data uang masuk dan transaksi tercatat pada satu outlet. Di semua layar OWNER yang menampilkan angka atau daftar (beranda, mutasi, analitik, laporan penjualan, riwayat transaksi POS, riwayat settlement), OWNER bisa memilih satu outlet atau "Semua outlet" (OUT-09).

### 3.1 Akun dan autentikasi (mobile & web)

| ID | Kebutuhan | Prioritas | Kriteria penerimaan |
| --- | --- | --- | --- |
| AUTH-01 | Registrasi pemilik dengan nama, email, nomor HP, dan password | M | Hanya lewat aplikasi mobile; email dan nomor HP unik; password minimal 8 karakter berisi huruf dan angka |
| AUTH-02 | Verifikasi OTP | M | OTP 6 digit, berlaku 5 menit, maksimal 3 kali kirim ulang per 15 menit; akun yang belum lolos OTP tidak bisa login; OTP dikirim ke email yang didaftarkan; SMS dan WhatsApp di luar cakupan |
| AUTH-03 | Login dan refresh token | M | Satu akun OWNER bisa login di mobile dan web; access token berumur 15 menit, refresh token 7 hari; logout mencabut refresh token; untuk CASHIER, access token berumur 15 menit dan refresh token 12 jam, setelah itu kasir harus login ulang |
| AUTH-04 | Lupa password | S | Link atau OTP reset berlaku 15 menit dan hanya sekali pakai; berlaku untuk OWNER; CASHIER yang lupa password meminta reset kepada OWNER (CSH-02) |
| AUTH-06 | Kunci akun setelah gagal login berulang | S | 5 kali gagal berturut-turut mengunci login 15 menit; berlaku untuk OWNER dan CASHIER; OWNER bisa membuka kunci akun kasir lebih awal dari halaman Akun Kasir |
| AUTH-07 | Pembatasan aplikasi berdasarkan role | M | OWNER dan CASHIER bisa login di mobile maupun web; setelah login, OWNER masuk ke beranda merchant dan CASHIER langsung ke mode Kasir outlet-nya tanpa akses ke menu lain; layar login punya dua tab: “Pemilik” (email dan password) dan “Kasir” (kode outlet, username, dan password) *(v2.2)* |
| AUTH-08 | Login kasir *(v2.2)* | M | Kasir login dengan kode outlet, username, dan password tanpa email maupun OTP. Kode outlet (BC-49) harus sama dengan outlet tempat kasir ditempatkan (CSH-04); jika berbeda, login ditolak dengan pesan umum “Kode outlet, username, atau password salah” dan dihitung sebagai gagal login (AUTH-06). Login juga ditolak jika akun kasir nonaktif, outlet-nya nonaktif (pesan “Outlet tidak aktif”), atau modul POS merchant nonaktif. Aplikasi boleh mengingat kode outlet terakhir di perangkat. Berlaku sama di aplikasi mobile dan web, di ponsel pribadi maupun perangkat toko; satu akun kasir hanya boleh punya satu sesi aktif, sehingga login di perangkat baru otomatis mengakhiri sesi di perangkat sebelumnya; perangkat yang sesinya diakhiri menampilkan pesan “Sesi berakhir karena akun login di perangkat lain”. Sesi kasir hanya berlaku untuk outlet tersebut |
| AUTH-09 | Akses sebelum merchant aktif | M | Sebelum berstatus ACTIVE, OWNER hanya bisa membuka onboarding dan status pengajuan di mobile; di web hanya tampil halaman status pengajuan |
| AUTH-10 | Profil dan ubah password | S | OWNER bisa melihat profil, mengubah password dengan memasukkan password lama, dan logout dari semua perangkat |
| AUTH-11 | Kasir mengubah password sendiri | S | CASHIER bisa mengubah password di mobile maupun web dengan memasukkan password lama; password baru mengikuti aturan AUTH-01 |

### 3.2 Onboarding merchant: KYC & KYB (mobile)

KYC memeriksa identitas pemilik, sedangkan KYB memeriksa usahanya. Keduanya diisi dalam satu pengajuan.

| ID | Kebutuhan | Prioritas | Kriteria penerimaan |
| --- | --- | --- | --- |
| ONB-01 | Form pengajuan bertahap | M | Urutan langkah: (1) data pemilik/KYC: nama sesuai KTP, NIK, alamat; (2) data usaha/KYB: nama usaha, nama tampilan QRIS (maksimal 25 karakter), jenis usaha, kota/kabupaten usaha (dipilih dari master data), alamat usaha, titik lokasi di peta, omzet per bulan, nomor NPWP (opsional), nomor NIB (opsional); (3) rekening pencairan: nomor rekening BNI dan nama pemilik rekening, yang menjadi rekening pencairan outlet utama (OUT-01) *(v2.2)*; (4) berkas KYC; (5) berkas KYB; (6) ringkasan dan persetujuan. Data tersimpan sebagai DRAFT di setiap langkah dan bisa dilanjutkan kemudian; draft yang tidak dilanjutkan selama 30 hari dihapus beserta berkasnya |
| ONB-02 | Validasi format data | M | Dijalankan di setiap langkah: NIK 16 digit angka, NPWP 15/16 digit dan NIB 13 digit jika diisi, nomor rekening hanya angka; nama tampilan QRIS maksimal 25 karakter dan hanya berisi huruf, angka, spasi, titik, koma, serta tanda hubung; pesan galat jelas per field |
| ONB-03 | Upload berkas wajib | M | Berkas KYC: foto KTP dan selfie dengan KTP. Berkas KYB: foto tampak depan usaha dan foto produk/aktivitas usaha (wajib), serta NPWP dan NIB (wajib diunggah hanya jika nomornya diisi). Bisa dari kamera atau galeri; tipe JPG/PNG/PDF, maksimal 5 MB per berkas |
| ONB-09 | Ringkasan kelengkapan sebelum kirim | S | Menampilkan data dan berkas yang belum lengkap beserta tautan langsung ke langkahnya |
| ONB-04 | Kirim pengajuan | M | Persetujuan syarat & ketentuan dan persetujuan pengolahan data pribadi wajib dicentang sebagai dua centang terpisah (BC-11); pengajuan tidak bisa dikirim jika ada data atau berkas wajib kosong; status berubah ke SUBMITTED, data terkunci, nomor pengajuan dibuat (mis. REG-20261203-0001) |
| ONB-05 | Halaman status pengajuan dengan linimasa | M | Menampilkan setiap perubahan status, waktu, catatan verifikator, dan perkiraan waktu tahap berjalan (mis. “biasanya ditinjau dalam 1–2 hari kerja”) |
| ONB-12 | Validasi rekening pencairan ke rekening simulasi | M | Nomor rekening di langkah (3) ONB-01 harus terdaftar dan aktif di rekening simulasi wondr (SIM-01) serta belum dipakai merchant lain; jika tidak, ditolak dengan pesan per field. Nama pemilik rekening di pengajuan harus sama dengan nama pemegang rekening simulasi (BC-03). Sejak v2.2, nasabah bisa punya beberapa rekening (SIM-06); calon merchant boleh memakai salah satu rekeningnya, dan data pemilik (nama, NIK, alamat) diambil dari data nasabah pemilik rekening tersebut. Pengecekan diulang saat pengajuan dikirim (ONB-04) dan saat verifikator menyetujui (QR-01), karena rekening bisa dinonaktifkan di antaranya |
| ONB-13 | Cek rekening dan nomor HP sebelum registrasi | M | Di langkah pertama pendaftaran (mobile), sebelum akun dibuat, calon merchant memasukkan nomor rekening wondr dan nomor HP. Sistem menjawab: rekening valid (terdaftar, aktif, belum dipakai merchant), tidak ditemukan, atau sudah dipakai merchant lain; untuk rekening valid juga apakah nomor HP cocok dengan HP terdaftar milik nasabah pemegang rekening (tidak cocok → alur "No. HP beda dengan data rekening"; rekening tanpa data HP → pengecekan HP dilewati). Nama pemegang hanya ditampilkan termasking dan hanya bila HP tidak terbukti beda. Endpoint publik dengan batas 10 percobaan per 15 menit per IP. Pembaruan HP digital (foto KTP + liveness) tetap disimulasikan di aplikasi dan tidak mengubah data rekening. Validasi final tetap ONB-12 |
| ONB-11 | Pratinjau berkas yang sudah diunggah | S | OWNER bisa membuka kembali berkas miliknya selama pengajuan berjalan; berkas dibuka lewat URL bertanda tangan berumur 5 menit |
| ONB-06 | Revisi berkas | M | Saat NEED\_REVISION, hanya field dan berkas yang ditandai verifikator yang bisa diubah, masing-masing disertai catatannya; kirim ulang mengubah status ke SUBMITTED; revisi harus dikirim paling lambat 14 hari setelah status NEED\_REVISION, dan jika lewat pengajuan otomatis berubah ke REJECTED dengan alasan batas waktu revisi terlewati |
| ONB-10 | Pengajuan ditolak | S | Alasan penolakan tampil di halaman status; tombol ajukan ulang baru aktif 30 hari setelah penolakan |
| ONB-07 | Satu pengajuan aktif per NIK | S | Pengajuan baru ditolak jika masih ada pengajuan berjalan untuk NIK yang sama |
| ONB-08 | Validasi otomatis tambahan | C | OCR KTP dan cek foto blur; hasilnya hanya menjadi pembanding bagi verifikator, bukan keputusan otomatis |

### 3.3 Beranda, QRIS, dan Terima Pembayaran (mobile)

| ID | Kebutuhan | Prioritas | Kriteria penerimaan |
| --- | --- | --- | --- |
| HOME-01 | Beranda merchant aktif *(v2.2)* | M | Menampilkan nama usaha, pemilih outlet (default “Semua outlet”, OUT-09), total uang masuk hari ini (bisa disembunyikan), tombol Terima Pembayaran, akses QRIS statis outlet, dan 5 pembayaran terakhir beserta nama outlet-nya |
| QR-01 | QRIS statis otomatis saat pengajuan disetujui *(v2.2)* | M | Dalam satu transaksi: merchant berstatus ACTIVE, MID simulasi dibuat, outlet utama dibuat dari data pengajuan (OUT-01) beserta NMID simulasi dan QRIS statisnya. Outlet berikutnya mendapat NMID dan QRIS statis sendiri saat dibuat (OUT-03). Payload mengikuti struktur EMVCo/QRIS (TLV, tag 26–51 info merchant, 52 MCC, 53 mata uang 360, 58 ID, 59 nama, 60 kota, 63 CRC16-CCITT). Tag 52 diisi MCC dari jenis usaha merchant lewat master data, tag 59 dari nama tampilan QRIS outlet (maksimal 25 karakter), dan tag 60 dari label QRIS kota/kabupaten outlet di master data (maksimal 15 karakter) |
| QR-02 | Tampilkan, unduh, dan bagikan QRIS statis *(v2.2)* | M | OWNER memilih outlet, lalu QR outlet itu tampil beserta nama outlet, nama tampilan QRIS, dan NMID outlet; bisa diunduh sebagai gambar dan dibagikan. Setiap outlet punya QR dan NMID yang berbeda (BC-48) |
| QR-03 | QRIS dinamis per transaksi | M | Tag 54 berisi nominal, tag 62 berisi nomor referensi tagihan (partnerReferenceNo); berlaku 15 menit sejak dibuat dan dicatat sebagai validityPeriod (waktu kedaluwarsa absolut, ISO 8601); callback yang diterima setelah validityPeriod diverifikasi dengan inquiry, dan pembayaran menjadi SUCCESS jika paidTime tidak melewati validityPeriod atau NEEDS\_REVIEW jika lewat (QR-14); dipakai oleh Terima Pembayaran (QR-09) dan checkout POS (POS-04) |
| QR-09 | Terima Pembayaran (QRIS dinamis dengan nominal diketik) *(v2.2)* | M | Pemilik memilih outlet aktif (otomatis jika hanya ada satu outlet aktif), lalu mengetik nominal lewat keypad; QR memakai NMID dan nama tampilan outlet itu dan pembayarannya tercatat pada outlet tersebut; QR dinamis tampil dengan hitung mundur 15 menit, layar berubah ke “Lunas” setelah callback valid; pemilik bisa membatalkan QR yang masih menunggu atau membuat QR baru setelah kedaluwarsa; tercatat di mutasi sebagai pembayaran tanpa order; OWNER boleh memiliki lebih dari satu QR Terima Pembayaran aktif, masing-masing dengan masa berlakunya sendiri |
| QR-16 | QRIS CPM (merchant memindai QR pelanggan) *(v2.3, v2.6)* | M | Kebalikan dari MPM: **pelanggan** menampilkan QR sekali pakai dari aplikasi pembayarnya dan **merchant yang memindai** (use-case kasir cepat/antre, selaras Livin' Merchant & GoPay Merchant). OWNER atau CASHIER memilih outlet aktif (CASHIER dikunci ke outlet penempatannya) dan mengetik nominal, lalu memindai QR pelanggan; nominal tunduk pada BC-37 dan batas CPM per transaksi (awal Rp5.000.000, master data). Tidak ada webhook callback — backend memanggil penyedia mengikuti SNAP BI `qr-cpm-payment` (Service Code 60) membawa `partnerReferenceNo`, `qrContent` (string QR pelanggan, kredensial sekali pakai yang **tidak pernah disimpan**), nominal, dan merchantId; hasil **sinkron** `latestTransactionStatus`: `00` → SUCCESS, `06` → FAILED, `03` → PENDING yang dituntaskan lewat `qr-cpm-query` (poll singkat saat transaksi lalu job berkala; pending melewati batas waktu → FAILED). Penyedia timeout/tak terjangkau membuat transaksi tetap PENDING agar tidak terjadi dobel debit; bila penyedia menjawab transaksi **tidak dikenal** (permintaan tidak pernah sampai), transaksi menjadi FAILED setelah batas waktu yang sama *(v2.6)*. Klien boleh mengirim `requestId` (UUID, menjadi ID pembayaran): permintaan ulang dengan `requestId` yang sama mengembalikan transaksi pertama tanpa menagih lagi *(v2.6)*. Selama PENDING, pembayaran CPM tidak bisa dibatalkan pengguna karena pelanggan mungkin sudah terdebit *(v2.6)*. CPM nominal bebas tercatat di mutasi sebagai pembayaran tanpa order dengan `qrMode=CPM`; CPM dari keranjang tertaut ke order (POS-19); MDR, mutasi, dan settlement sama dengan MPM (QR-08, QR-10, STL-02). QR CPM pelanggan tidak memuat `partnerReferenceNo` merchant maupun tag 62 |
| HOME-02 | Menu POS di beranda mobile | M | Setelah modul POS aktif, beranda mobile menampilkan pintasan Kasir, Produk, dan Laporan Penjualan; sebelum aktif, tampil kartu ajakan aktivasi POS (FEAT-01) |
| HOME-03 | Menu POS di navigasi mobile | M | Menu Produk, Stok, Akun Kasir, Transaksi, dan Laporan Penjualan tampil di navigasi utama aplikasi mobile hanya untuk OWNER pada merchant yang modul POS-nya aktif, setara dengan WEB-02 |
| ANL-05 | Grafik uang masuk 7 hari di mobile | S | Aplikasi mobile menampilkan grafik uang masuk 7 hari terakhir, per outlet atau semua outlet (OUT-09); grafik 30 hari, jam ramai, dan rincian per sumber tetap di web (ANL-01, ANL-02, ANL-04) |
| QR-08 | Estimasi potongan MDR | C | Menampilkan estimasi MDR dan dana bersih per pembayaran. Tarif diambil dari master data per skala usaha (mikro, kecil, menengah), yang diturunkan dari omzet per bulan di ONB-01 dan dikonfirmasi verifikator saat pengajuan disetujui, dan berlaku untuk seluruh nominal transaksi. Nilai awal mengikuti ketentuan BI sejak 1 Okt 2026: usaha mikro 0% sampai Rp500.000 dan 0,3% di atasnya; usaha kecil dan menengah 0% sampai Rp100.000 dan 0,7% di atasnya. **Di luar cakupan**: kategori **Khusus** QRIS (Pendidikan 0,6%, SPBU 0,4%, BLU/PSO/G2P/P2G 0%) dan skala **Usaha Besar** tidak didukung — tarif Khusus ditentukan acquirer berbasis sektor/MCC lewat onboarding korporat, bukan alur self-onboarding merchant UMKM ini (sejalan dengan wondr Merchant & Livin' Merchant yang juga tidak mengeksposnya di aplikasi). Usaha besar mengikuti tarif Menengah (0,7%) |

### 3.4 Mutasi pembayaran (mobile & web)

| ID | Kebutuhan | Prioritas | Kriteria penerimaan |
| --- | --- | --- | --- |
| QR-10 | Daftar mutasi pembayaran *(v2.2)* | M | Daftar pembayaran QRIS masuk milik merchant dengan filter outlet (OUT-09), tanggal, sumber (QRIS statis, Terima Pembayaran, POS), dan status; setiap baris menampilkan nama outlet; paginasi 20 item; hanya OWNER; secara default hanya menampilkan pembayaran SUCCESS, sedangkan status PENDING, EXPIRED, CANCELLED, dan NEEDS\_REVIEW tersedia lewat filter; baris NEEDS\_REVIEW menyebut sebab dan pembayaran asalnya *(v2.9)* |
| QR-11 | Detail pembayaran *(v2.2)* | M | Menampilkan outlet dan NMID-nya, nominal, waktu, nomor referensi penyedia (referenceNo), nomor referensi tagihan (partnerReferenceNo) untuk QRIS dinamis, sumber, status, catatan pembayaran jika diisi *(v2.9)*, dan nomor order jika sumbernya POS; untuk NEEDS\_REVIEW juga sebab dan pembayaran asalnya *(v2.9)* |

### 3.5 Notifikasi

| ID | Kebutuhan | Prioritas | Kriteria penerimaan |
| --- | --- | --- | --- |
| NOTIF-01 | Notifikasi perubahan status pengajuan | M | Terkirim lewat in-app dan email, serta push di mobile (NOTIF-02); berisi status baru dan alasan jika ada |
| NOTIF-02 | Push notification mobile | S | Lewat Firebase Cloud Messaging ke perangkat OWNER; ketuk notifikasi membuka halaman terkait |
| NOTIF-03 | Notifikasi pembayaran diterima | M | Layar Terima Pembayaran (mobile) dan layar checkout mode Kasir (mobile & web) berubah ke “Lunas” dalam ≤ 3 detik setelah callback valid; semua pembayaran QRIS (QRIS statis, Terima Pembayaran, dan checkout POS) juga memicu notifikasi ke OWNER yang menyebut nama outlet penerima *(v2.2)* |
| NOTIF-04 | Pusat notifikasi | S | Daftar notifikasi di mobile dan web dengan tanda sudah/belum dibaca dan aksi tandai semua dibaca |
| NOTIF-06 | Laporan settlement berhasil *(v2.2)* | M | Setiap jadwal settlement (STL-01) yang menghasilkan minimal satu settlement berhasil (STL-02) mengirim **satu** email laporan ke email OWNER dan **satu** notifikasi in-app SETTLEMENT\_SUCCESS per merchant, berisi rincian per outlet: nama outlet, periode, jumlah transaksi, total bruto, total MDR, dana bersih, rekening tujuan termasking, dan waktu pencairan, ditambah total semua outlet; pengiriman email lewat penyedia email transaksional (Brevo) dan kegagalannya tidak membatalkan settlement |
| NOTIF-07 | Email OTP dan pemberitahuan perubahan outlet | M | OTP perubahan outlet (OUT-07) dikirim ke email OWNER dengan ringkasan perubahan yang diminta (mis. “Ganti rekening outlet Kopi Senja Tebet ke ••8812”). Setelah perubahan diterapkan, OWNER menerima email pemberitahuan dan notifikasi in-app OUTLET\_CHANGED berisi jenis perubahan, outlet, dan waktu; rekening hanya ditampilkan termasking (BC-32) |
| NOTIF-08 | Notifikasi pembayaran perlu ditinjau *(v2.9)* | M | Setiap pembayaran yang dicatat NEEDS\_REVIEW (dibayar setelah QR berakhir, nominal berbeda, atau pembayaran kedua untuk QR yang sama) mengirim notifikasi in-app PAYMENT\_NEEDS\_REVIEW ke OWNER berisi nominal, nama outlet, dan sebabnya; ketuk notifikasi membuka detail pembayaran |
| NOTIF-05 | Pengiriman asinkron dengan retry | M | Dikirim lewat queue; yang gagal dicoba ulang maksimal 3 kali tanpa memperlambat respons API |

Daftar kejadian yang memicu notifikasi:

| Kejadian | Penerima | Kanal | Frekuensi |
| --- | --- | --- | --- |
| Status pengajuan berubah (NOTIF-01) | OWNER | In-app, email, push | Setiap perubahan status |
| Pembayaran QRIS berhasil dari QRIS statis, Terima Pembayaran, atau checkout POS (NOTIF-03) | OWNER | Push, in-app | Setiap pembayaran |
| Pembayaran checkout QRIS berhasil (NOTIF-03) | Pengguna yang membuka layar checkout | Layar mode Kasir | Setiap order QRIS |
| Pembayaran perlu ditinjau (NOTIF-08) *(v2.9)* | OWNER | In-app, menyebut nama outlet | Setiap pembayaran berstatus NEEDS\_REVIEW |
| Stok menipis (PRD-06) *(v2.3)* | OWNER | In-app, menyebut nama outlet | Sekali setiap kali stok suatu outlet turun melewati batas |
| Settlement berhasil (NOTIF-06) | OWNER | In-app, email | Satu ringkasan per jadwal settlement untuk semua outlet (maks. 5 kali sehari) |
| OTP perubahan outlet (OUT-07, NOTIF-07) | OWNER | Email | Setiap permintaan tambah, ubah, ganti rekening, nonaktifkan, atau aktifkan outlet |
| Perubahan outlet diterapkan (NOTIF-07) | OWNER | In-app, email | Setiap perubahan outlet yang berhasil dikonfirmasi |

### 3.6 Dashboard web: navigasi

| ID | Kebutuhan | Prioritas | Kriteria penerimaan |
| --- | --- | --- | --- |
| WEB-01 | Navigasi per menu | M | Setiap menu web, termasuk menu POS dan mode Kasir, punya alamat URL sendiri; setelah refresh, pengguna tetap di halaman yang sama |
| WEB-02 | Menu POS di navigasi utama web | M | Menu Produk, Stok, Akun Kasir, Transaksi, dan Laporan Penjualan tampil di navigasi utama hanya untuk OWNER pada merchant yang modul POS-nya aktif; tidak ada switcher atau login ulang |
| WEB-03 | Membuka mode Kasir *(v2.2)* | M | OWNER bisa membuka mode Kasir lewat menu atau pintasan “Kasir” di beranda dan navigasi, di mobile maupun web, lalu kembali ke beranda. Sebelum bertransaksi, OWNER memilih outlet aktif (otomatis jika hanya ada satu); semua order di sesi itu tercatat pada outlet terpilih dan outlet bisa diganti dari layar mode Kasir |
| WEB-04 | Penolakan akses area | M | Membuka URL menu yang tidak diizinkan untuk role atau status POS pengguna diarahkan ke halaman awal role-nya; API yang terkait menolak dengan HTTP 403 |
| WEB-05 | Profil usaha *(v2.2)* | S | Menampilkan data usaha, MID, kode merchant, dan ringkasan outlet (nama, NMID, rekening pencairan termasking) dengan tautan ke manajemen outlet (bagian 3.15); data usaha tidak bisa diubah di final project, sedangkan data outlet diubah lewat OUT-04 dan OUT-05 |

### 3.7 Dashboard Merchant: analitik dan QRIS

| ID | Kebutuhan | Prioritas | Kriteria penerimaan |
| --- | --- | --- | --- |
| ANL-01 | Dashboard uang masuk *(v2.2)* | M | Total pembayaran QRIS berhasil untuk hari ini, 7 hari, dan 30 hari terakhir; jumlah transaksi; rata-rata nominal; grafik per hari; per outlet atau semua outlet (OUT-09); hanya OWNER |
| ANL-02 | Jam ramai | S | Sebaran jumlah transaksi per jam dalam 7 hari terakhir, per outlet atau semua outlet |
| ANL-04 | Rincian per sumber pembayaran | S | Total dan jumlah transaksi dipisah per sumber: QRIS statis, Terima Pembayaran, dan POS (khusus merchant yang mengaktifkan POS), per outlet atau semua outlet |
| ANL-06 | Perbandingan antaroutlet | S | Saat “Semua outlet” dipilih, dashboard web menampilkan total uang masuk dan jumlah transaksi per outlet untuk periode terpilih, diurutkan dari terbesar; outlet nonaktif tetap tampil jika punya transaksi di periode itu |
| QR-12 | Unduh QRIS statis siap cetak *(v2.2)* | M | Per outlet: berkas PDF berisi QR outlet, logo QRIS, nama tampilan QRIS outlet, nama outlet, dan NMID outlet, siap dicetak dan ditempel di outlet tersebut |
| ANL-03 | Unduh rekap bulanan *(v2.5)* | C | Rekap uang masuk, ditambah penjualan jika POS aktif, per outlet atau semua outlet (dengan kolom outlet), bisa diunduh sebagai PDF atau CSV. Jika POS aktif, rekap juga memuat penjualan per paket dan rincian per produk per outlet dengan aturan yang sama seperti POS-08. PDF memuat semua bagian sekaligus: ringkasan dengan pembanding bulan lalu, sumber, outlet, penjualan kasir (tunai, QRIS, diskon, refund), produk dan paket per outlet, serta semua tanggal. CSV berisi satu tabel per berkas yang dipilih saat mengunduh (uang masuk, order kasir, produk, atau paket), berpemisah titik koma dan UTF-8 BOM |

Mutasi pembayaran di web mengikuti QR-10 dan QR-11 (bagian 3.4).

### 3.8 Aktivasi modul POS (mobile & web)

| ID | Kebutuhan | Prioritas | Kriteria penerimaan |
| --- | --- | --- | --- |
| FEAT-01 | Aktifkan modul POS | M | Kartu “Kasir (POS)” tampil di beranda mobile dan Dashboard Merchant web bagi merchant yang belum mengaktifkan POS. Layar penjelasan menampilkan apa yang didapat: katalog, stok, akun kasir, laporan penjualan. Setelah konfirmasi, menu POS muncul di mobile dan web tanpa login ulang |
| FEAT-02 | Batasi akses fitur POS | M | Semua fungsi menu POS dan mode Kasir, di mobile maupun web, menolak permintaan dari merchant yang belum mengaktifkan POS |
| FEAT-03 | Nonaktifkan modul POS | S | Dari pengaturan di mobile atau web; ditolak jika masih ada order QRIS berstatus PENDING; setelah berhasil, menu POS hilang, akun kasir dinonaktifkan, sesi kasir di semua perangkat dicabut, dan data produk serta penjualan tetap tersimpan |
| FEAT-04 | Panduan aktivasi singkat | C | Setelah aktivasi, pemilik dipandu membuat kategori dan produk pertama; boleh dilewati |

### 3.9 POS: katalog dan stok (mobile & web)

Semua kebutuhan di bagian 3.9–3.11 hanya untuk OWNER pada merchant yang modul POS-nya aktif, kecuali stok masuk oleh kasir dari mode Kasir (POS-18). Kebutuhan ini tersedia di aplikasi mobile dan web, kecuali import CSV (PRD-09) yang hanya di web. Sejak v2.4 kategori, produk, harga, dan stok semuanya dicatat **per outlet** (BC-51, PRD-11): setiap outlet punya katalog sendiri yang berdiri sendiri — produk, harga jual, kategori, dan batas stok minimum boleh berbeda antar-outlet (boleh pula sama). Semua kriteria di bawah (PRD-01 sampai PRD-12) berlaku dalam konteks satu outlet yang sedang dikelola OWNER; penjualan hanya mengurangi stok outlet tempat order dibuat, dan setiap catatan riwayat stok menyebut outletnya.

| ID | Kebutuhan | Prioritas | Kriteria penerimaan |
| --- | --- | --- | --- |
| PRD-01 | CRUD kategori produk *(v2.4)* | M | Nama kategori unik per outlet; kategori milik satu outlet; kategori yang masih berisi produk tidak bisa dihapus |
| PRD-02 | CRUD produk *(v2.4, v2.5)* | M | Produk milik satu outlet. Field: nama (unik per outlet di antara produk aktif), SKU (opsional, unik per outlet, dibuat otomatis jika kosong saat produk ditambah atau diimpor, mis. SKU-9F2C41AB *(v2.9)*), kategori (wajib, milik outlet yang sama), harga jual (minimal Rp1), harga modal (opsional), satuan, deskripsi, foto (maksimal 3, masing-masing 2 MB); produk yang sudah pernah terjual, termasuk lewat paket *(v2.5)*, tidak bisa dihapus, hanya dinonaktifkan; produk yang masih menjadi komponen paket tidak bisa dihapus (BC-55) |
| PRD-03 | Aktif/nonaktif produk *(v2.5)* | M | Produk nonaktif tidak muncul di mode Kasir tetapi tetap tampil di riwayat transaksi. Produk yang menjadi komponen paket aktif tidak bisa dinonaktifkan sebelum paketnya dinonaktifkan, dan paket tidak bisa diaktifkan selama ada komponennya yang nonaktif (BC-55) |
| PRD-04 | Manajemen stok *(v2.3, v2.5)* | M | Stok awal diisi saat membuat produk dan masuk ke outlet yang dipilih (default outlet utama); pemilik memilih outlet lalu menambah stok masuk atau mengoreksi stok outlet itu dengan catatan wajib; stok setiap outlet tidak boleh negatif; ada opsi “tanpa stok” untuk produk jasa atau tak terbatas, dan mengubah produk menjadi “tanpa stok” menolkan stoknya di semua outlet; stok dan jumlah di keranjang selalu bilangan bulat; paket tidak punya stok sendiri sehingga tidak bisa diberi stok masuk atau dikoreksi *(v2.5, BC-54)* |
| PRD-05 | Riwayat pergerakan stok *(v2.3)* | M | Setiap perubahan tercatat: outlet, tipe (IN, SALE, ADJUSTMENT, RELEASE, REFUND), jumlah, stok outlet sebelum/sesudah, pelaku, waktu, dan referensi order jika ada; refund dicatat sebagai tipe REFUND dengan referensi order; OWNER bisa memfilter riwayat per outlet atau melihat semua outlet |
| PRD-06 | Peringatan stok menipis *(v2.3, v2.5)* | S | Batas minimum diatur per produk dan berlaku untuk setiap outlet; produk dengan stok outlet ≤ batas ditandai di daftar produk outlet itu dan di daftar stok menipis (per outlet atau semua outlet aktif); daftar stok menipis hanya memuat produk aktif dan juga memuat produk yang stoknya habis walau batasnya tidak diisi *(v2.9)*; stok yang turun melewati batas memicu notifikasi in-app ke OWNER yang menyebut nama outlet, sekali setiap kali stok outlet itu turun melewati batas, bukan di setiap transaksi; paket tidak punya batas minimum dan tidak tampil di daftar stok menipis, yang dipantau adalah komponennya *(v2.5)* |
| PRD-07 | Pencarian dan filter produk | M | Cari nama/SKU, filter kategori dan status; paginasi 20 item |
| PRD-09 | Import produk dari CSV *(v2.3, v2.5)* | C | Template CSV disediakan; baris galat dilaporkan tanpa membatalkan baris yang valid; stok awal dari CSV masuk ke outlet utama; CSV hanya membuat produk satuan, paket dibuat lewat form (PRD-12) |
| PRD-10 | Stok per outlet *(v2.3)* | M | Daftar dan detail produk menampilkan stok outlet terpilih (default outlet utama), dan OWNER bisa mengganti outlet; detail produk juga menampilkan total stok semua outlet serta stok setiap outlet beserta tanda stok menipis. Outlet baru mulai dengan stok 0 untuk semua produk. Outlet nonaktif tetap menyimpan stoknya dan stoknya tetap bisa dikoreksi OWNER. Stok tidak bisa dipindahkan antaroutlet; pemindahan fisik dicatat manual sebagai koreksi di outlet asal dan stok masuk di outlet tujuan |
| PRD-11 | Katalog per outlet dan salin katalog *(v2.4, v2.5)* | M | Setiap kategori dan produk milik satu outlet; katalog, harga jual, kategori, dan batas stok minimum berdiri sendiri per outlet dan boleh berbeda (boleh pula identik). Outlet baru mulai dengan katalog kosong. OWNER memilih outlet yang dikelola (OUT-09), lalu bisa menambah produk/kategori sendiri atau **menyalin seluruh katalog** dari outlet lain milik merchant yang sama; sumber dipilih OWNER dan hanya OWNER yang boleh menyalin. Salin bersifat **ganti-total (reset)**: isi katalog outlet tujuan diganti salinan baru yang berdiri sendiri, dan perubahan di tujuan tidak memengaruhi sumber (tanpa sinkronisasi). Reset tidak merusak stok, riwayat transaksi, maupun referensi produk yang sudah dipakai: produk yang pernah terjual dinonaktifkan (tetap tampil di riwayat, PRD-03) bukan dihapus, produk tanpa riwayat dihapus, lalu salinan baru dimasukkan sebagai produk aktif. Katalog merchant lama dipindahkan ke outlet utama saat migrasi; outlet lain mulai kosong. **Saat menambah produk**, OWNER bisa langsung menempatkannya ke **beberapa outlet sekaligus**: dibuat satu produk per outlet terpilih (saling berdiri sendiri setelahnya), dengan **stok awal sama** dan kategori dibuat/dipakai-ulang per outlet berdasarkan nama; paket (PRD-12) hanya bisa dibuat di satu outlet karena isinya merujuk produk outlet itu. Sinkronisasi katalog antar-outlet dan mode salin gabung (merge) di luar cakupan. *(v2.5)* Paket aktif di outlet sumber ikut disalin, dan isinya menunjuk salinan produk di outlet tujuan; paket yang komponennya tidak ikut tersalin karena nonaktif di sumber dilewati dan jumlahnya dilaporkan ke OWNER. Paket yang pernah terjual di outlet tujuan ikut dinonaktifkan saat reset, bukan dihapus |
| PRD-12 | Paket produk (bundle) *(v2.5)* | S | OWNER membuat paket di outlet yang sedang dikelola dengan field seperti produk biasa (nama, SKU, kategori, harga paket, satuan, deskripsi, foto) ditambah isi paket: minimal 2 produk satuan yang aktif dan milik outlet yang sama, masing-masing dengan jumlah per paket (bilangan bulat ≥ 1); paket tidak bisa berisi paket lain. Jenis produk (satuan atau paket) dipilih saat membuat dan tidak bisa diubah. Paket tidak punya stok sendiri: stok paket di daftar produk, detail produk, dan grid mode Kasir dihitung dari stok komponen di outlet itu (BC-54), dan harga modal paket dihitung dari harga modal komponennya. Detail paket menampilkan setiap komponen beserta jumlah, harga satuan, stok, dan statusnya. Isi dan harga paket boleh diubah kapan saja tanpa mengubah order lama (BC-24); perubahan harga komponen tidak mengubah harga paket. Di mode Kasir, paket dipilih dan dijual seperti produk biasa; struk dan detail order menampilkan paket sebagai satu baris dengan harga paket dan rincian komponen di bawahnya. Laporan penjualan menampilkan penjualan per paket dan rincian per produk (POS-08) |

### 3.10 POS: akun kasir (mobile & web)

| ID | Kebutuhan | Prioritas | Kriteria penerimaan |
| --- | --- | --- | --- |
| AUTH-05 | Pemilik membuat akun kasir *(v2.2)* | M | Field: nama kasir, outlet penempatan (wajib, dipilih dari outlet aktif; CSH-04), username, password awal; username dibuat sistem dengan format kodemerchant.nama (mis. k7q2.andi) dan unik secara global, OWNER hanya mengisi bagian nama (3–15 karakter huruf kecil dan angka); password mengikuti aturan AUTH-01 dan wajib diganti kasir saat login pertama; akun kasir hanya bisa dibuat jika modul POS aktif |
| CSH-01 | Daftar akun kasir *(v2.2)* | M | Menampilkan nama, username, outlet penempatan beserta kode outlet-nya, status (aktif/nonaktif), dan waktu login terakhir, dengan filter outlet; OWNER bisa membuka riwayat login setiap kasir (waktu dan perangkat) |
| CSH-02 | Ubah data dan reset password kasir | S | Pemilik bisa mengubah nama kasir dan mengatur ulang password; username tidak bisa diubah; password hasil reset wajib diganti kasir saat login berikutnya |
| CSH-03 | Nonaktifkan dan aktifkan kembali kasir | M | Kasir nonaktif tidak bisa login dan sesi yang sedang berjalan dicabut; riwayat transaksinya tetap tersimpan; username kasir tidak bisa dipakai ulang, termasuk setelah kasir dinonaktifkan |
| CSH-04 | Penempatan kasir di outlet *(v2.2)* | M | Setiap kasir ditempatkan di tepat satu outlet aktif milik merchant yang sama. OWNER bisa memindahkan kasir ke outlet aktif lain dari halaman Akun Kasir tanpa OTP; pemindahan langsung mencabut sesi kasir di semua perangkat sehingga ia harus login ulang dengan kode outlet baru. Order QRIS PENDING yang dibuat kasir di outlet lama tetap milik outlet lama, dan hanya OWNER yang bisa membatalkan atau membukanya kembali (POS-05, POS-17). Riwayat transaksi kasir tetap mencatat outlet tempat setiap order dibuat |

### 3.11 POS: transaksi dan laporan penjualan (mobile & web)

| ID | Kebutuhan | Prioritas | Kriteria penerimaan |
| --- | --- | --- | --- |
| POS-07 | Riwayat transaksi semua kasir *(v2.2, v2.8)* | M | Filter outlet, tanggal, status, metode bayar, dan kasir; detail menampilkan outlet, item dengan harga saat transaksi dan catatannya *(v2.8)*, kasir, metode bayar, status, dan nomor referensi pembayaran |
| POS-10 | Refund transaksi lunas | M | Hanya OWNER, dari mobile atau web; alasan wajib; status berubah ke REFUNDED; stok dikembalikan ke outlet tempat order dibuat *(v2.3)* dan tercatat di riwayat stok dengan referensi order; untuk QRIS hanya berupa pencatatan, tanpa pengembalian dana sungguhan; refund order QRIS tidak mengubah status pembayarannya (tetap SUCCESS), dan mutasi serta analitik uang masuk tetap menghitungnya; refund hanya untuk seluruh order, paling lambat 7 hari kalender (WIB) setelah tanggal transaksi |
| POS-08 | Laporan penjualan *(v2.2, v2.5)* | M | Per outlet atau semua outlet (OUT-09), per hari atau rentang tanggal; saat “Semua outlet” dipilih, ditambah rincian penjualan bersih dan jumlah transaksi per outlet; penjualan kotor dan bersih, jumlah transaksi, rincian tunai dan QRIS, 5 produk terlaris; pembayaran QRIS di luar kasir (QRIS statis dan Terima Pembayaran) ditampilkan sebagai baris terpisah dan tidak dijumlahkan ke total penjualan. Laporan menampilkan penjualan kotor, refund, dan penjualan bersih (penjualan kotor, yaitu harga item sebelum diskon, dikurangi diskon dan refund). Order yang direfund tetap dihitung di penjualan kotor pada tanggal transaksinya, sedangkan refund dicatat sebagai baris terpisah pada tanggal refund. Rincian tunai dan QRIS serta 5 produk terlaris memakai angka bersih. *(v2.5)* Laporan juga menampilkan **penjualan per paket** (nama, outlet, jumlah terjual, pendapatan) dan **rincian per produk** (outlet, produk, jumlah terjual satuan, jumlah terjual lewat paket, pendapatan termasuk alokasi dari paket, harga modal). Penjualan komponen lewat paket ikut dihitung di 5 produk terlaris, dan paket tidak dihitung dua kali terhadap penjualan kotor (BC-56) |
| POS-12 | Rincian penjualan per kasir *(v2.2)* | S | Penjualan bersih, jumlah transaksi, dan total tunai per kasir untuk rentang tanggal dan outlet terpilih (angka dihitung dari outlet tempat order dibuat, sehingga kasir yang dipindah bisa muncul di dua outlet), sebagai acuan pencocokan kas manual; OWNER yang bertransaksi di mode Kasir tampil sebagai baris tersendiri; refund tampil di baris OWNER karena OWNER yang melakukannya, dan angka kasir order asal tidak berubah |
| POS-11 | Perkiraan laba kotor *(v2.5)* | C | Penjualan bersih dikurangi harga modal, dihitung hanya untuk produk yang harga modalnya diisi; harga modal paket diambil dari harga modal komponennya saat transaksi |

### 3.12 Mode Kasir (mobile & web)

Dipakai CASHIER, dan OWNER lewat menu “Kasir”, di aplikasi mobile maupun web. Setiap transaksi mencatat siapa kasir yang membuatnya dan di outlet mana order dibuat *(v2.2)*. Untuk CASHIER, outlet diambil dari penempatannya (CSH-04); untuk OWNER, dari outlet yang dipilih saat membuka mode Kasir (WEB-03). Checkout ditolak jika outlet nonaktif (BC-50). QR dinamis checkout memakai NMID dan nama tampilan outlet tersebut.

| ID | Kebutuhan | Prioritas | Kriteria penerimaan |
| --- | --- | --- | --- |
| POS-01 | Grid produk dengan pencarian dan tab kategori *(v2.3, v2.5)* | M | Hanya produk aktif; stok yang ditampilkan adalah stok outlet tempat mode Kasir dibuka; produk yang stok outletnya habis tampil abu-abu dan tidak bisa dipilih; paket ikut tampil dengan stok yang dihitung dari komponennya dan ditandai sebagai paket *(v2.5)* |
| POS-02 | Keranjang *(v2.5, v2.8)* | M | Tambah/kurangi jumlah, hapus item, catatan per pesanan; catatan per item, opsional, maksimal 40 karakter, berlaku untuk checkout tunai, QRIS, dan CPM; catatan pada paket melekat di paketnya, bukan di komponennya *(v2.8)*; jumlah tidak boleh melebihi stok tersedia di outlet tersebut *(v2.3)*; bila paket dan produk satuan di keranjang memakai komponen yang sama, jumlah gabungannya tidak boleh melebihi stok komponen, dan pesan stok tidak cukup menyebut komponennya *(v2.5)*; saat checkout, harga, status, dan stok produk diambil dari data server terbaru, dan jika ada yang berubah checkout ditolak dengan pesan lalu keranjang diperbarui |
| POS-03 | Checkout tunai | M | Input uang diterima (tidak boleh kurang dari total) dengan tombol cepat “Uang pas”; kembalian dihitung otomatis; transaksi langsung PAID dan stok berkurang; checkout tunai membuat catatan pembayaran dengan metode TUNAI yang tidak muncul di mutasi QRIS maupun analitik uang masuk; selesai dalam ≤ 4 klik atau ketukan setelah produk dipilih; jika beberapa checkout bersamaan memperebutkan stok yang sama, hanya checkout yang masih mendapat stok tersedia yang berhasil; yang lain ditolak dengan pesan stok tidak cukup yang menyebut produknya, dan keranjangnya tetap utuh. Stok tersedia adalah stok outlet tempat order dibuat dikurangi reservasi order QRIS outlet itu yang masih PENDING *(v2.3)* |
| POS-04 | Checkout QRIS | M | Membuat order PENDING dan QR dinamis yang bisa ditampilkan layar penuh agar mudah dipindai pembeli, dengan hitung mundur 15 menit; stok direservasi sampai lunas, dibatalkan, atau kedaluwarsa; jika beberapa checkout bersamaan memperebutkan stok yang sama, hanya checkout yang masih mendapat stok tersedia yang berhasil; yang lain ditolak dengan pesan stok tidak cukup yang menyebut produknya, dan keranjangnya tetap utuh. Stok tersedia adalah stok outlet tempat order dibuat dikurangi reservasi order QRIS outlet itu yang masih PENDING *(v2.3)* |
| POS-14 | Cek status pembayaran manual | S | Tombol “Cek status” memanggil inquiry qr-mpm-query ke penyedia jika layar belum berubah, misalnya saat koneksi real-time terputus; jika hasilnya 00, status diperbarui seperti callback valid; berlaku juga di layar Terima Pembayaran (QR-09). Untuk QRIS CPM, tombol ini tidak mengubah status; hasil akhir datang dari job berkala (QR-16) *(v2.6)* |
| POS-05 | Batalkan transaksi pending | M | Status menjadi CANCELLED dan stok yang direservasi dilepas kembali ke outlet tempat order dibuat *(v2.3)*; bisa dilakukan kasir pembuat order atau OWNER dan tercatat di riwayat order; order QRIS PENDING tidak bisa diubah ke tunai, kasir membatalkannya lalu checkout ulang dengan tunai. Pengecualian: order QRIS CPM (POS-19) yang masih PENDING **tidak bisa dibatalkan** oleh kasir maupun OWNER, karena pelanggan mungkin sudah terdebit dan CPM tidak punya callback; sistem yang menuntaskannya (QR-16) *(v2.6)* |
| POS-06 | Struk digital *(v2.2, v2.5, v2.8)* | M | Berisi nama merchant, nama dan alamat outlet, nomor transaksi (format TRX-YYYYMMDD-NNNN, urutan direset setiap hari per merchant), nama kasir, item (paket dicetak satu baris dengan harga paket dan rincian komponen tanpa harga di bawahnya, *v2.5*; catatan item bila diisi, *v2.8*), total, metode bayar, uang diterima dan kembalian (tunai), waktu; bisa diunduh sebagai gambar/PDF dan dicetak lewat dialog cetak browser; di mobile, struk bisa dibagikan lewat menu bagikan perangkat |
| POS-13 | Riwayat transaksi milik sendiri | M | CASHIER hanya melihat transaksi yang ia buat, dengan filter tanggal dan status; bisa membuka ulang struk; tidak ada aksi refund |
| POS-15 | Tampilan untuk layar kasir | S | Mode Kasir nyaman dipakai di ponsel dan tablet lewat aplikasi mobile, serta di desktop dan tablet lanskap dengan lebar layar mulai 1024 px lewat web |
| POS-16 | Ganti kasir dengan cepat | S | Tombol logout selalu terlihat di mode Kasir; logout tetap bisa dilakukan saat ada order QRIS yang menunggu pembayaran, dan order itu tetap PENDING serta bisa dibuka lagi lewat POS-17 |
| POS-17 | Buka kembali order QRIS PENDING | M | Order QRIS berstatus PENDING bisa dibuka lagi dari riwayat transaksi oleh kasir pembuatnya (selama ia masih ditempatkan di outlet order itu, CSH-04) atau OWNER, dan QR ditampilkan ulang dengan sisa masa berlakunya; sesi yang berakhir (logout, aplikasi ditutup, atau login di perangkat lain) tidak membatalkan order. Order QRIS CPM (POS-19) yang dibuka lagi hanya menampilkan status karena tidak punya QR merchant *(v2.6)* |
| POS-09 | Diskon per transaksi | C | Diskon nominal atau persen; tidak boleh membuat total negatif; order dengan total Rp0 setelah diskon hanya bisa diselesaikan lewat checkout tunai karena QRIS minimal Rp1 (BC-37) |
| POS-18 | Stok masuk dari mode Kasir *(v2.3)* | S | CASHIER bisa melihat stok produk di outletnya, riwayat stok outletnya, dan daftar stok menipis outletnya, serta mencatat stok masuk (tipe IN, jumlah lebih dari 0, catatan opsional) misalnya saat menerima barang dari pemasok. Stok masuk selalu tercatat di outlet penempatan kasir (CSH-04) dengan kasir sebagai pelaku. Kasir tidak bisa mengoreksi stok (ADJUSTMENT), mengubah batas minimum, atau melihat stok outlet lain |
| POS-19 | Checkout QRIS CPM *(v2.6)* | M | Dari keranjang yang sama dengan POS-04, kasir memilih “Pindai QR pelanggan” lalu memindai QR sekali pakai di aplikasi pelanggan (QR-16). Nominal = total keranjang setelah diskon, tunduk pada BC-37 dan batas CPM per transaksi; keranjang yang melebihi batas atau stoknya kurang ditolak **sebelum** pelanggan ditagih. Order dibuat PENDING dan stok direservasi dulu, baru penyedia dipanggil: berhasil → order PAID; ditolak → pembayaran FAILED, order CANCELLED, dan stok kembali; belum pasti → order tetap PENDING dengan stok tertahan sampai sistem menuntaskannya, dan tidak bisa dibatalkan (POS-05). Penjualan masuk laporan POS (POS-08, POS-12) dan analitik sumber POS dengan `qrMode=CPM`. Permintaan ulang dengan `requestId` yang sama tidak membuat order atau tagihan kedua. OWNER dan CASHIER (outlet penempatannya) |
| POS-20 | Template catatan kasir *(v2.7)* | C | Aplikasi mobile menyediakan daftar catatan siap pakai per outlet, untuk satu pesanan (mis. “Takeaway”) dan untuk satu produk (mis. “Tanpa gula”), agar kasir tidak mengetik ulang. OWNER dan CASHIER bisa menambah, mengubah, dan menghapus; maksimal 20 template per jenis per outlet dan 20 karakter per template. OWNER bisa membuka template outlet aktif miliknya, CASHIER hanya outlet penempatannya (CSH-04), dan merchant lain tidak bisa membacanya. Hanya tersedia saat merchant dan modul POS aktif. Bila layanan template tidak tersedia, transaksi tetap berjalan dan catatan bisa diketik manual |

### 3.13 Sistem: penerimaan pembayaran

Callback pembayaran datang dari penyedia pembayaran QRIS. Pada final project, penyedia ini diperankan simulator eksternal, tetapi aturan di bawah berlaku sama untuk penyedia mana pun. QR-04 (simulator) dipindah ke dokumen spesifikasi simulator.

| ID | Kebutuhan | Prioritas | Kriteria penerimaan |
| --- | --- | --- | --- |
| QR-05 | Webhook callback pembayaran | M | Callback mengikuti SNAP Bank Indonesia dalam dua langkah: (1) penyedia meminta access token B2B ke endpoint /access-token/b2b dengan tanda tangan SHA256withRSA atas clientId\|X-TIMESTAMP, dan token berlaku 15 menit; (2) penyedia mengirim notifikasi dengan header Authorization (Bearer token), X-TIMESTAMP, X-SIGNATURE, dan X-EXTERNAL-ID. X-SIGNATURE adalah HMAC-SHA512 dengan clientSecret atas HTTPMethod:path:accessToken:hex(SHA-256(body yang di-minify)):X-TIMESTAMP. Callback dengan token atau tanda tangan tidak valid ditolak. Idempotensi memakai X-EXTERNAL-ID, sehingga callback ganda tidak diproses ulang dan mendapat respons yang sama dengan yang pertama. Body memuat originalReferenceNo (referenceNo penyedia), originalPartnerReferenceNo (partnerReferenceNo, kosong untuk QRIS statis), latestTransactionStatus, transactionStatusDesc, amount (value dengan dua desimal dan currency IDR), serta additionalInfo berisi issuerName, issuerRrn, dan nmid (wajib untuk QRIS statis); nominal disimpan sebagai rupiah bilangan bulat (BC-15). Respons memakai responseCode SNAP: callback terlambat (QR-14), beda nominal (QR-13), gagal (QR-15), dan duplikat dijawab 2005200 setelah dicatat; 4005201 atau 4005202 hanya untuk format atau field wajib yang salah; 401 untuk token atau tanda tangan tidak valid; 5005200 atau 5005201 hanya untuk kegagalan internal agar penyedia mengirim ulang |
| QR-13 | Pencocokan callback QRIS dinamis | M | Nominal di callback harus sama dengan nominal transaksi; callback dengan referensi tidak dikenal atau nominal berbeda tidak mengubah transaksi dan dicatat di log; callback dengan nominal berbeda untuk referensi yang dikenal juga tampil di mutasi OWNER dengan status NEEDS\_REVIEW, tercatat di outlet transaksi asal, dan memicu notifikasi ke OWNER (NOTIF-08) *(v2.9)* |
| QR-07 | Pembayaran ke QRIS statis *(v2.2)* | M | Callback valid dengan nominal bebas langsung tercatat SUCCESS di mutasi sebagai pembayaran tanpa order (sumber QRIS statis) pada **outlet** pemilik NMID di `additionalInfo.nmid`, dan memicu notifikasi ke OWNER. Pembayaran ke QRIS statis outlet nonaktif tetap dicatat SUCCESS dan ikut settlement (BC-50) |
| QR-06 | Kedaluwarsa transaksi | M | Job terjadwal setiap menit memproses QRIS dinamis berstatus PENDING yang sudah melewati validityPeriod: sistem melakukan satu kali inquiry ke penyedia, lalu mengubahnya ke SUCCESS jika hasilnya 00 dengan paidTime tidak melewati validityPeriod, atau ke EXPIRED jika tidak; untuk order POS yang EXPIRED, stok yang direservasi dilepas |
| QR-14 | Callback untuk transaksi yang sudah berakhir | S | Callback untuk transaksi EXPIRED atau CANCELLED tidak mengubah status maupun stok, dan dicatat sebagai pembayaran terlambat dan tampil di mutasi OWNER dengan status NEEDS\_REVIEW, tercatat di outlet transaksi asal, dan memicu notifikasi ke OWNER (NOTIF-08) *(v2.9)* |
| QR-15 | Callback pembayaran gagal | M | Callback berstatus gagal tidak mengubah status transaksi maupun stok; transaksi tetap PENDING sampai ada callback sukses atau kedaluwarsa (QR-06). Callback gagal dicatat di log dan tidak dihitung sebagai callback ganda menurut QR-05, sehingga callback sukses berikutnya dengan referensi yang sama tetap diproses. Untuk QRIS statis, callback gagal hanya dicatat di log |

### 3.14 Simulasi rekening wondr dan settlement

Karena tidak ada uang sungguhan yang berpindah (BC-18), dana hasil pembayaran QRIS dicairkan ke **rekening simulasi wondr**. Rekening ini dibuat SUPER\_ADMIN di backoffice seolah-olah nasabah BNI sudah punya rekening tersebut. Sejak v2.2, data diri (nama, NIK, alamat, nomor HP, login) melekat pada **nasabah**, dan satu nasabah bisa punya **beberapa rekening**. Rekening dipakai sebagai rekening pencairan outlet merchant (ONB-12, OUT-05), menerima dana settlement (STL-02), dan bisa dilihat pemiliknya lewat halaman nasabah wondr di simulator QRIS (SIM-04).

| ID | Kebutuhan | Prioritas | Kriteria penerimaan |
| --- | --- | --- | --- |
| SIM-01 | Tambah nasabah simulasi beserta rekening pertamanya *(v2.2)* | M | Hanya SUPER\_ADMIN, lewat menu “Rekening Simulasi” di backoffice. Isian data nasabah: nama nasabah (sekaligus nama pemegang semua rekeningnya), NIK (16 digit, unik per nasabah), alamat sesuai KTP, nomor HP terdaftar (dipakai ONB-13; disarankan diisi), username (unik global), dan password awal. Isian rekening pertama: nomor rekening (10 digit angka, dibuat otomatis jika dikosongkan, unik) dan saldo awal opsional. Sistem membuat akun NASABAH yang wajib mengganti password saat login pertama. Jika NIK sudah terdaftar, form diarahkan ke SIM-06 |
| SIM-06 | Tambah rekening untuk nasabah yang sudah ada *(v2.2)* | M | Hanya SUPER\_ADMIN, dari halaman detail nasabah (tombol “Tambah rekening”). Isian: nomor rekening (10 digit angka, dibuat otomatis jika dikosongkan, unik) dan saldo awal opsional; nama pemegang mengikuti nama nasabah. Tidak ada batas jumlah rekening per nasabah. Rekening baru langsung aktif dan bisa dipilih OWNER yang NIK-nya sama dengan NIK nasabah sebagai rekening pencairan outlet (OUT-05) |
| SIM-02 | Daftar dan detail nasabah serta rekening simulasi *(v2.2)* | M | Daftar nasabah berpaginasi dengan pencarian nama, username, atau nomor rekening dan filter status; detail nasabah menampilkan data diri (NIK termasking), status login, dan daftar rekeningnya. Detail rekening menampilkan saldo, status, merchant dan outlet yang memakai rekening ini (jika ada), dan mutasi rekening |
| SIM-03 | Kelola nasabah dan rekening simulasi *(v2.2)* | M | Di level **nasabah**, SUPER\_ADMIN bisa menonaktifkan dan mengaktifkan kembali login nasabah (sesi aktif dicabut), mengubah nama selama belum ada rekeningnya yang dipakai merchant, mengubah nomor HP dan alamat, serta mereset password. Di level **rekening**, SUPER\_ADMIN bisa menonaktifkan dan mengaktifkan kembali rekening. Rekening nonaktif, atau rekening milik nasabah nonaktif, tidak bisa dipakai di onboarding maupun dipilih untuk outlet, dan settlement ke rekening itu dicatat FAILED (STL-03); menonaktifkan satu rekening tidak memblokir login nasabah. Nasabah dan rekening tidak bisa dihapus |
| SIM-04 | Aplikasi nasabah wondr (simulasi) *(v2.2)* | M | Halaman di simulator QRIS. NASABAH login dengan username dan password, mengganti password jika diminta, lalu melihat daftar rekeningnya (nomor, saldo, status). Setelah memilih satu rekening, NASABAH melihat nama, saldo, dan mutasi (kredit settlement beserta merchant dan outlet asal serta periode) dengan paginasi dan filter tanggal |
| STL-01 | Jadwal settlement 5 kali sehari *(v2.2)* | M | Settlement berjalan otomatis per **outlet** 5 kali sehari pada pukul 08.00, 11.00, 14.00, 17.00, dan 20.00 WIB. Setiap settlement berisi transaksi sejak jadwal sebelumnya sampai jam jadwal tersebut (mis. settlement 11.00 berisi transaksi 08.00–11.00; settlement 08.00 berisi transaksi sejak 20.00 hari sebelumnya). Jadwal diatur lewat konfigurasi; job memeriksa setiap menit sehingga dana masuk paling lambat beberapa menit setelah jam jadwal. Jadwal yang terlewat (mis. server mati) diproses pada putaran job berikutnya tanpa menggandakan settlement |
| STL-02 | Proses settlement *(v2.2)* | M | Satu settlement per **outlet** per siklus mencakup semua pembayaran QRIS SUCCESS outlet itu yang belum pernah disettle sampai waktu proses, kecuali pembayaran yang order-nya sudah REFUNDED. Total bruto = jumlah nominal; MDR = jumlah MDR per pembayaran (QR-08); dana bersih = bruto − MDR. Dana bersih dikreditkan ke rekening pencairan yang **terpasang pada outlet saat settlement diproses** (BC-52), dicatat sebagai mutasi rekening, dan setiap pembayaran ditandai sudah disettle, semuanya dalam satu transaksi database. Settlement menyimpan salinan rekening tujuan (termasking di tampilan) sebagai riwayat. Outlet nonaktif tetap disettle. Outlet yang baru dibuat mulai dihitung sejak waktu dibuat |
| STL-03 | Settlement gagal *(v2.2)* | S | Jika rekening outlet tidak ada, nonaktif, atau milik nasabah nonaktif, settlement outlet itu dicatat FAILED beserta alasannya; pembayaran tetap belum disettle dan ikut di siklus berikutnya (ke rekening yang terpasang saat itu). Outlet lain di merchant yang sama tetap diproses. Siklus tanpa pembayaran tidak membuat catatan settlement |
| STL-04 | Riwayat pencairan dana untuk OWNER *(v2.2)* | M | Di mobile dan web, OWNER melihat daftar settlement per outlet atau semua outlet (outlet, periode, jumlah transaksi, bruto, MDR, dana bersih, rekening tujuan termasking, status, waktu) dan rinciannya, termasuk daftar pembayaran yang dicakup |
| STL-05 | Settlement manual oleh SUPER\_ADMIN *(v2.2)* | S | Untuk demo, SUPER\_ADMIN bisa menjalankan settlement saat itu juga untuk semua outlet satu merchant atau semua merchant tanpa menunggu jadwal berikutnya (mencakup transaksi sampai saat tombol ditekan), dan melihat daftar seluruh settlement dengan filter merchant dan outlet |

### 3.15 Manajemen outlet (mobile & web) *(v2.2)*

Outlet adalah lokasi usaha milik satu merchant. Data usaha (nama usaha, jenis usaha/MCC, skala usaha/MDR, MID, kode merchant, status ACTIVE/SUSPENDED) tetap di level merchant. Data berikut melekat pada outlet: nama outlet, kode outlet, nama tampilan QRIS, alamat, kota/kabupaten, titik lokasi, NMID dan QRIS statis, rekening pencairan, status outlet (ACTIVE/INACTIVE), serta kasir yang ditempatkan. Semua kebutuhan di bagian ini hanya untuk OWNER pada merchant ACTIVE, di aplikasi mobile maupun web.

| ID | Kebutuhan | Prioritas | Kriteria penerimaan |
| --- | --- | --- | --- |
| OUT-01 | Outlet utama otomatis | M | Saat pengajuan disetujui (QR-01), sistem membuat outlet pertama bertanda “Utama” dari data pengajuan: nama outlet = nama usaha, nama tampilan QRIS, alamat, kota/kabupaten, dan titik lokasi dari langkah (2) ONB-01, rekening pencairan dari langkah (3), kode outlet `<kode merchant>-01`, serta NMID dan QRIS statis. Merchant yang sudah ACTIVE sebelum v2.2 dimigrasikan dengan cara yang sama, memakai NMID, QRIS statis, dan rekening pencairan yang sudah ada sehingga QR yang sudah tercetak tetap berlaku |
| OUT-02 | Daftar dan detail outlet | M | Daftar menampilkan nama outlet, kode outlet, alamat, NMID, rekening pencairan termasking, jumlah kasir, dan status; detail menambahkan kota, titik lokasi, QRIS statis (QR-02), dan daftar kasir yang ditempatkan |
| OUT-03 | Tambah outlet | M | Isian: nama outlet (3–40 karakter, unik per merchant), nama tampilan QRIS (aturan ONB-02), alamat, kota/kabupaten (master data), titik lokasi di peta, dan rekening pencairan (OUT-05). Maksimal 10 outlet per merchant (BC-47). Permintaan dikonfirmasi dengan OTP email (OUT-07); setelah OTP valid, outlet dibuat berstatus ACTIVE dengan kode outlet berikutnya (mis. `k7q2-02`), NMID simulasi baru, dan QRIS statis sendiri dalam satu transaksi database. Outlet baru tidak ditinjau verifikator |
| OUT-04 | Ubah data outlet | M | OWNER bisa mengubah nama outlet, nama tampilan QRIS, alamat, kota/kabupaten, dan titik lokasi; kode outlet dan NMID tidak bisa diubah. Perubahan dikonfirmasi dengan OTP email (OUT-07). Jika nama tampilan QRIS atau kota berubah, QRIS statis outlet dibuat ulang dengan NMID yang sama; aplikasi memperingatkan sebelum OTP diminta bahwa QR yang sudah tercetak tetap bisa dibayar (NMID sama) tetapi menampilkan nama atau kota lama di aplikasi pembayar, sehingga sebaiknya dicetak ulang (QR-12) |
| OUT-05 | Pilih dan ganti rekening pencairan outlet | M | Pilihan rekening hanya berisi rekening simulasi aktif milik nasabah dengan NIK yang sama dengan NIK OWNER (BC-03) dan tidak dipakai merchant lain (BC-45), ditampilkan termasking dengan saldo disembunyikan. Beberapa outlet boleh memakai rekening yang sama. Mengganti rekening dikonfirmasi dengan OTP email (OUT-07) dan berlaku sejak dikonfirmasi: pembayaran outlet yang belum disettle ikut ke rekening baru pada settlement berikutnya (BC-52). Settlement yang sudah selesai tidak berubah |
| OUT-06 | Nonaktifkan dan aktifkan kembali outlet | S | Dikonfirmasi dengan OTP email (OUT-07). Penonaktifan ditolak jika outlet masih punya QRIS dinamis atau order QRIS berstatus PENDING, atau jika outlet itu satu-satunya outlet aktif. Setelah nonaktif: QRIS dinamis dan checkout baru di outlet itu ditolak, kasir yang ditempatkan di sana tidak bisa login dan sesinya dicabut (akun kasir tetap aktif dan bisa dipindah, CSH-04), pembayaran ke QRIS statis-nya tetap dicatat (BC-50), dan data serta riwayatnya tetap tampil. Outlet tidak bisa dihapus |
| OUT-07 | Verifikasi OTP email untuk perubahan outlet | M | Berlaku untuk tambah outlet (OUT-03), ubah data (OUT-04), ganti rekening (OUT-05), dan nonaktifkan atau aktifkan kembali (OUT-06). Alurnya dua langkah: OWNER mengirim perubahan, sistem menyimpannya sebagai perubahan tertunda dan mengirim OTP 6 digit ke email OWNER (NOTIF-07), lalu OWNER memasukkan OTP dan perubahan baru diterapkan. OTP berlaku 5 menit, kirim ulang maksimal 3 kali per 15 menit, dan hangus setelah 5 kali salah. OTP hanya berlaku untuk isi perubahan yang dimintakan (tidak bisa dipakai untuk perubahan lain) dan hanya sekali pakai. Perubahan tertunda hangus bersama OTP-nya; permintaan baru untuk outlet yang sama menggantikan permintaan lama. Konfirmasi ditolak jika data outlet sudah berubah sejak permintaan dibuat, dan OWNER harus mengajukan ulang |
| OUT-08 | Riwayat perubahan outlet | S | Setiap perubahan yang diterapkan tercatat permanen (BC-33): jenis perubahan, nilai sebelum dan sesudah (rekening termasking), pelaku, waktu, dan bahwa perubahan telah diverifikasi OTP; tampil di detail outlet |
| OUT-09 | Pemilih outlet di dashboard dan laporan | M | Beranda (HOME-01, ANL-05), mutasi (QR-10), analitik (ANL-01 sampai ANL-04, ANL-06), riwayat transaksi POS (POS-07), laporan penjualan (POS-08, POS-12), dan riwayat settlement (STL-04) punya pemilih outlet dengan pilihan “Semua outlet” (default) dan setiap outlet, termasuk outlet nonaktif. Angka “Semua outlet” sama dengan jumlah angka setiap outlet. Di web, pilihan outlet ikut tersimpan di URL (WEB-01) |

## 4. Business constraint

Aturan di bawah berlaku untuk semua requirement di bagian 3. Kalau ada kebutuhan yang bertentangan dengan aturan ini, yang dipakai adalah aturannya.

### 4.1 Merchant dan akun

| ID | Aturan |
| --- | --- |
| BC-01 | Satu pemilik memiliki satu merchant, dan satu merchant bisa memiliki satu atau lebih outlet (maksimal BC-47) *(v2.2; sebelumnya satu outlet)* |
| BC-02 | Yang dilayani hanya usaha perorangan (UMKM); badan usaha seperti CV atau PT di luar cakupan |
| BC-03 | Rekening pencairan wajib rekening BNI atas nama pemilik usaha yang sama dengan nama di KTP. Pada final project, "rekening BNI" berarti rekening simulasi wondr yang terdaftar dan aktif (ONB-12), dan nama pemegangnya harus sama dengan nama pemilik rekening di pengajuan. Berlaku juga untuk rekening pencairan setiap outlet: rekening harus milik nasabah dengan NIK yang sama dengan NIK OWNER *(v2.2)* |
| BC-04 | Fitur inti dan modul POS hanya bisa dipakai merchant berstatus ACTIVE. Status merchant hanya ACTIVE atau SUSPENDED; SUSPENDED hanya ditetapkan dari backoffice dan berlaku untuk semua outlet. Selama SUSPENDED, OWNER hanya bisa melihat data dan tidak bisa membuat QRIS dinamis baru, bertransaksi di mode Kasir, atau mengubah data, termasuk data outlet; kasir tidak bisa login; pembayaran ke QRIS statis tetap tercatat |
| BC-05 | Jenis merchant tidak disimpan sebagai tipe akun; sistem hanya memeriksa apakah modul POS aktif |

### 4.2 Onboarding

| ID | Aturan |
| --- | --- |
| BC-06 | Status pengajuan hanya boleh berpindah: DRAFT → SUBMITTED → IN\_REVIEW → APPROVED, NEED\_REVISION, atau REJECTED; NEED\_REVISION → SUBMITTED, atau REJECTED otomatis jika batas waktu revisi terlewati (ONB-06). APPROVED dan REJECTED adalah status akhir. Transisi lain ditolak |
| BC-07 | Setelah SUBMITTED, data dan berkas terkunci, kecuali yang ditandai verifikator saat NEED\_REVISION |
| BC-08 | Satu NIK hanya boleh punya satu pengajuan berjalan; NIK yang ditolak baru boleh mengajukan lagi 30 hari setelah penolakan |
| BC-09 | Keputusan pengajuan dibuat verifikator di backoffice terpisah; aplikasi merchant hanya menerima dan menampilkan hasilnya |
| BC-10 | MID dan kode merchant (4 karakter huruf kecil dan angka, unik) dibuat otomatis tepat satu kali, saat pengajuan disetujui. NMID simulasi dan QRIS statis dibuat tepat satu kali per outlet: untuk outlet utama saat pengajuan disetujui, untuk outlet lain saat outlet dibuat (OUT-03) *(v2.2)* |
| BC-11 | Persetujuan syarat & ketentuan serta pengolahan data pribadi wajib diberikan sebelum pengajuan dikirim; persetujuan dicatat beserta waktu dan versi teksnya, mengacu pada UU No. 27 Tahun 2022 tentang Pelindungan Data Pribadi |

### 4.3 Pembayaran

| ID | Aturan |
| --- | --- |
| BC-12 | Pembayaran adalah inti, order adalah lapisan POS: setiap uang masuk tercatat sebagai pembayaran, dan POS menambahkan order di atasnya |
| BC-13 | Pembayaran ke QRIS statis dan lewat Terima Pembayaran tidak pernah menjadi order dan tidak memengaruhi stok, termasuk pada merchant yang mengaktifkan POS |
| BC-14 | Merchant tanpa POS tidak mencatat penjualan tunai; aplikasi hanya mencatat uang yang masuk lewat QRIS |
| BC-15 | Semua nominal dalam rupiah bilangan bulat; nominal desimal dibulatkan ke rupiah terdekat (setengah ke atas) |
| BC-16 | Satu QRIS dinamis hanya untuk satu transaksi, berlaku 15 menit, dan tidak bisa dipakai ulang |
| BC-17 | Status pembayaran tanpa order: Terima Pembayaran PENDING → SUCCESS, EXPIRED, atau CANCELLED; pembayaran ke QRIS statis langsung SUCCESS |
| BC-34 | Status order QRIS dan pembayarannya berubah bersamaan dalam satu transaksi database: pembayaran SUCCESS membuat order PAID, pembayaran EXPIRED membuat order EXPIRED, pembayaran FAILED (khusus CPM) membuat order CANCELLED *(v2.6)*, dan order CANCELLED oleh pengguna membuat pembayarannya CANCELLED |
| BC-18 | Tidak ada uang sungguhan yang berpindah; pembayaran diuji lewat simulator eksternal. Settlement dana disimulasikan: dana bersih dikreditkan ke saldo rekening simulasi wondr (bagian 3.14), bukan ke rekening sungguhan |
| BC-42 | Settlement berjalan per outlet *(v2.2; sebelumnya per merchant)* 5 kali sehari pada jadwal tetap WIB (STL-01). Satu pembayaran hanya bisa masuk ke satu settlement; settlement yang dijalankan ganda (job paralel atau tombol manual) tidak boleh mengkredit dana dua kali |
| BC-43 | Yang disettle hanya pembayaran QRIS berstatus SUCCESS. Pembayaran tunai, NEEDS\_REVIEW, dan pembayaran yang order-nya sudah REFUNDED sebelum settlement tidak ikut. Refund setelah pembayaran disettle tidak membalik settlement (di luar cakupan) |
| BC-44 | Merchant SUSPENDED tidak disettle di semua outlet-nya; pembayarannya ditahan dan ikut di siklus pertama setelah merchant ACTIVE kembali |
| BC-36 | Setiap pembayaran menyimpan referenceNo dari penyedia pembayaran; pembayaran QRIS dinamis juga menyimpan partnerReferenceNo buatan sistem yang dimuat di tag 62. Kedua istilah mengikuti SNAP Bank Indonesia |
| BC-37 | Nominal setiap transaksi QRIS minimal Rp1 dan maksimal Rp10.000.000, disimpan di master data; berlaku untuk Terima Pembayaran dan checkout POS. QRIS CPM punya batas tambahan per transaksi, awal Rp5.000.000 (QR-16, POS-19) *(v2.6)* |
| BC-40 | Status pembayaran internal: PENDING, SUCCESS, EXPIRED, CANCELLED, NEEDS\_REVIEW, dan FAILED. Pemetaan kode latestTransactionStatus SNAP bergantung mode: untuk **MPM** (callback/inquiry), 00 menjadi SUCCESS, 06 tidak mengubah status (QR-15), kode lain hanya dicatat di log; untuk **CPM** (respons sinkron penyedia, QR-16), 00 menjadi SUCCESS, 06 menjadi FAILED, dan 03 tetap PENDING sampai dituntaskan (FAILED bila melewati batas waktu, begitu juga transaksi yang tidak dikenal penyedia). FAILED hanya dipakai CPM. Hanya pembayaran SUCCESS yang dihitung di beranda (HOME-01), analitik (ANL-01), tampilan default mutasi (QR-10), dan laporan penjualan (POS-08); PENDING, EXPIRED, CANCELLED, NEEDS\_REVIEW, dan FAILED tersedia lewat filter mutasi |

### 4.4 Modul POS

| ID | Aturan |
| --- | --- |
| BC-19 | Modul POS tidak aktif secara default dan hanya bisa diaktifkan sendiri oleh OWNER lewat aplikasi mobile atau web |
| BC-20 | Fungsi POS tersedia di aplikasi mobile dan web dengan aturan yang sama; perbedaannya hanya pada tampilan |
| BC-21 | POS tidak bisa dinonaktifkan selama masih ada order QRIS PENDING. Saat POS nonaktif, akun kasir dinonaktifkan dan data produk serta penjualan tetap tersimpan. Saat diaktifkan lagi, data itu muncul kembali, sedangkan akun kasir tetap nonaktif sampai diaktifkan pemilik satu per satu |
| BC-22 | Status order hanya boleh berpindah: tunai langsung PAID; QRIS PENDING → PAID, EXPIRED, atau CANCELLED; PAID → REFUNDED oleh OWNER. Transisi lain ditolak |
| BC-23 | Stok tidak boleh negatif. Checkout QRIS (termasuk CPM, POS-19) mereservasi stok, PAID membuatnya final, EXPIRED dan CANCELLED melepasnya, REFUNDED mengembalikannya. Semua pergerakan itu terjadi pada stok outlet tempat order dibuat *(v2.3)*. Produk bertanda “tanpa stok” tidak mengikuti aturan stok |
| BC-24 | Nama, harga jual, dan harga modal produk di order adalah nilai saat transaksi; perubahan produk tidak mengubah order, struk, atau riwayat yang sudah ada |
| BC-25 *(v2.5)* | Produk yang pernah terjual, termasuk paket dan produk yang terjual lewat paket *(v2.5)*, serta kategori yang masih berisi produk tidak bisa dihapus |
| BC-54 *(v2.5)* | Paket adalah produk milik satu outlet yang berisi minimal 2 produk satuan aktif dari outlet yang sama, tanpa paket bersarang. Paket tidak punya stok, batas stok minimum, maupun opsi "tanpa stok" sendiri. Stok paket = pembulatan ke bawah dari nilai terkecil (stok komponen di outlet ÷ jumlah komponen per paket); komponen bertanda "tanpa stok" diabaikan, dan jika semua komponen "tanpa stok", paket juga tanpa batas stok. Menjual paket mengurangi stok setiap komponen di outlet order sebanyak jumlah paket × jumlah komponen, dijumlah dengan produk satuan yang sama di order itu; checkout ditolak jika salah satu komponen kurang, dan stok tidak pernah negatif (BC-23). Reservasi, pelepasan, dan refund paket berlaku pada stok komponennya, dan riwayat stok komponen mencatat nama paketnya |
| BC-55 *(v2.5)* | Produk yang masih menjadi komponen paket mana pun tidak bisa dihapus. Produk yang menjadi komponen paket aktif tidak bisa dinonaktifkan; paketnya harus dinonaktifkan dulu. Paket tidak bisa diaktifkan selama ada komponennya yang nonaktif. Sistem menandai setiap produk yang pernah terjual, baik satuan, paket, maupun komponen lewat paket, dan tanda ini dipakai untuk aturan hapus (BC-25) serta reset salin katalog (PRD-11) |
| BC-56 *(v2.5)* | Order menyimpan snapshot paket dan setiap komponennya: nama, harga, harga modal, dan jumlah (BC-24). Pendapatan paket dialokasikan ke komponen secara proporsional terhadap harga jual satuan × jumlah setiap komponen saat transaksi; setiap alokasi dibulatkan ke bawah ke rupiah, lalu sisanya diberikan ke komponen bernilai terbesar sehingga jumlah alokasi sama persis dengan harga paket. Jika semua komponen berharga Rp0, alokasi memakai proporsi jumlah. Alokasi dihitung sekali saat transaksi dan tidak berubah saat paket diubah. Diskon order tetap di level order dan tidak dialokasikan ke item |

### 4.5 Kasir

| ID | Aturan |
| --- | --- |
| BC-26 | Akun kasir hanya ada pada merchant yang mengaktifkan POS, dibuat dan dikelola OWNER, dengan username unik secara global yang dibuat sistem (AUTH-05), dan selalu ditempatkan di tepat satu outlet merchant tersebut (CSH-04) *(v2.2)* |
| BC-27 | CASHIER bisa login di aplikasi mobile maupun web, di ponsel pribadi atau perangkat toko, hanya dengan kode outlet tempat ia ditempatkan (AUTH-08), dan hanya membuka mode Kasir outlet itu serta riwayat transaksi yang ia buat sendiri *(v2.2)* |
| BC-28 | CASHIER tidak bisa mengubah harga atau data merchant, tidak bisa mengoreksi stok, tidak bisa melakukan refund, dan tidak bisa melihat mutasi, analitik, maupun laporan penjualan. Satu-satunya perubahan stok yang boleh dilakukan CASHIER adalah mencatat stok masuk di outlet penempatannya (POS-18) *(v2.3)* |
| BC-29 | Menu POS (katalog, stok, akun kasir, refund, dan laporan penjualan) hanya tersedia untuk OWNER |

### 4.6 Data dan keamanan

| ID | Aturan |
| --- | --- |
| BC-30 | Mutasi, analitik, dan laporan penjualan hanya bisa dilihat OWNER karena memuat omzet usaha |
| BC-31 | Setiap pengguna hanya bisa mengakses data milik merchant-nya sendiri. CASHIER juga hanya bisa bertransaksi di outlet tempat ia ditempatkan; outlet milik merchant lain dibalas tidak ditemukan *(v2.2)* |
| BC-32 | Berkas KYC dan KYB disimpan privat dan hanya dibuka lewat URL bertanda tangan berumur 5 menit; NIK dan nomor rekening ditampilkan termasking (mis. 3201\*\*\*\*\*\*\*\*0001) |
| BC-35 | NIK dan nomor rekening disimpan terenkripsi per kolom di database. Pengecekan NIK ganda (BC-08, ONB-07) memakai hash berkunci dari NIK, bukan NIK asli |
| BC-33 | Riwayat status pengajuan, pergerakan stok, transaksi, dan refund tidak bisa diubah atau dihapus. Setiap catatan menyimpan pelaku (pengguna atau sistem), waktu, dan alasan jika ada |
| BC-38 | Semua waktu disimpan dalam UTC; batas hari untuk beranda, analitik, mutasi, laporan penjualan, dan tanggal refund memakai WIB (Asia/Jakarta) |
| BC-39 | Filter riwayat transaksi, mutasi, dan laporan mencakup paling jauh 6 bulan ke belakang; data yang lebih lama tetap tersimpan |
| BC-45 | Satu rekening simulasi hanya bisa dipakai satu merchant, tetapi boleh dipakai beberapa outlet dalam merchant yang sama. Satu nasabah (satu NIK) boleh punya beberapa rekening *(v2.2)*. Saldo rekening simulasi hanya bertambah lewat settlement atau saldo awal yang diisi SUPER\_ADMIN, dan setiap perubahan saldo tercatat sebagai mutasi yang tidak bisa diubah atau dihapus (BC-33) |
| BC-46 | Nomor rekening simulasi disimpan terenkripsi dengan hash berkunci untuk pencarian dan cek keunikan (BC-35). Di aplikasi merchant dan email ditampilkan termasking (BC-32); NASABAH melihat nomor rekeningnya sendiri secara utuh |
| BC-41 | Master data (jenis usaha ke MCC menurut ISO 18245, kota/kabupaten ke label QRIS, tarif MDR per skala usaha, dan batas nominal transaksi) diisi lewat seed saat deploy dan hanya diubah lewat migrasi. Setiap tarif punya tanggal mulai berlaku, sehingga estimasi MDR memakai tarif yang berlaku pada tanggal transaksi. Antarmuka pengelolaan master data di luar cakupan |

### 4.7 Outlet *(v2.2)*

| ID | Aturan |
| --- | --- |
| BC-47 | Satu merchant memiliki minimal satu outlet aktif dan maksimal 10 outlet (aktif maupun nonaktif). Outlet tidak bisa dihapus |
| BC-48 | Setiap outlet punya kode outlet, NMID, dan QRIS statis sendiri yang unik secara global. Setiap pembayaran dan order tercatat pada tepat satu outlet: QRIS statis lewat NMID outlet, Terima Pembayaran lewat outlet yang dipilih OWNER, dan checkout POS lewat outlet kasir atau outlet yang dipilih OWNER |
| BC-49 | Kode outlet berformat `<kode merchant>-<nomor urut 2 digit>` (mis. `k7q2-01`), dibuat sistem, dan tidak bisa diubah maupun dipakai ulang |
| BC-50 | Status outlet hanya ACTIVE atau INACTIVE dan diatur OWNER (OUT-06), terpisah dari status merchant (BC-04). Outlet INACTIVE tidak bisa membuat QRIS dinamis, checkout POS, atau menerima login kasir, tetapi pembayaran ke QRIS statis-nya tetap tercatat dan disettle |
| BC-51 *(direvisi v2.4)* | Sejak v2.4, kategori, produk, harga, status aktif produk, dan batas stok minimum dicatat **per outlet**: setiap outlet punya katalog sendiri yang berdiri sendiri, tanpa sinkronisasi ke outlet lain. Nama kategori, nama produk (di antara produk aktif), dan SKU unik **per outlet**. Katalog diisi lewat tambah manual atau salin-ganti-total dari outlet lain merchant yang sama (PRD-11). Jumlah stok tetap per outlet (v2.3): stok satu outlet tidak bisa dipakai untuk transaksi di outlet lain, dan transfer stok antaroutlet di luar cakupan |
| BC-52 | Settlement mengkreditkan rekening yang terpasang pada outlet saat settlement diproses, bukan saat pembayaran terjadi. Penggantian rekening tidak mengubah settlement yang sudah selesai |
| BC-53 | Menambah outlet, mengubah data outlet, mengganti rekening pencairan outlet, serta menonaktifkan atau mengaktifkan kembali outlet hanya berlaku setelah diverifikasi dengan OTP yang dikirim ke email OWNER (OUT-07). Menempatkan atau memindahkan kasir tidak memerlukan OTP |

## 5. Pertanyaan terbuka

Requirement terkait sudah ditulis memakai usulan di bawah. Kalau tim memilih lain, requirement tersebut perlu disesuaikan.

- [x] Login kasir memakai kode merchant, username, dan password tanpa email (AUTH-08). Setuju?

  Diputuskan 6 Des 2026: username dan password, berlaku di mobile dan web.
- [x] OWNER membuka layar kasir lewat menu “Buka Kasir” di Dashboard POS (WEB-03), atau switcher dibuat tiga pilihan (Merchant, POS, Kasir)?

  Tidak relevan lagi sejak 6 Des 2026: switcher dihapus, menu POS dan mode Kasir tertanam di navigasi mobile dan web.
- [x] Perangkat kasir yang ditargetkan: laptop/desktop saja, atau tablet juga (POS-15)?

  Diputuskan 6 Des 2026: ponsel, tablet, dan desktop (POS-15).
- [x] KYB hanya untuk usaha perorangan (BC-02). Apakah NPWP dan NIB tetap wajib untuk semua merchant, atau opsional untuk usaha mikro?

  Diputuskan 7 Des 2026: NPWP dan NIB opsional untuk usaha perorangan (ONB-01, ONB-02, ONB-03).
- [x] Prioritas refund (POS-10): PRD lama menulis M, ClickUp menulis C, dan kontrak API v1 belum punya endpoint-nya.

  Diputuskan 7 Des 2026: refund tetap prioritas M.
- [x] Analitik di mobile cukup ringkasan hari ini (HOME-01), atau perlu grafik 7 dan 30 hari seperti di web?

  Diputuskan 7 Des 2026: grafik 7 hari di mobile (ANL-05, prioritas S); grafik 30 hari tetap di web.
- [x] Apakah pembayaran QRIS dari POS juga dikirim sebagai notifikasi ke OWNER? Saat ini hanya QRIS statis dan Terima Pembayaran (NOTIF-03).

  Diputuskan 7 Des 2026: ya, semua pembayaran QRIS termasuk dari POS memicu notifikasi ke OWNER (NOTIF-03).
- [x] Apakah sistem ini terhubung dengan wondr Merchant atau wondr by BNI yang sudah berjalan?

  Diputuskan 7 Des 2026: tidak. Proyek ini adalah prototipe ide pengembangan wondr Merchant. Nama, istilah, dan alurnya mengikuti wondr Merchant, tetapi akun, data merchant, dan pembayaran berjalan di sistem sendiri dan disimulasikan, tanpa koneksi ke sistem BNI yang sudah ada.
- [x] Skala usaha merchant (mikro, kecil, menengah) untuk tarif MDR ditentukan dari omzet per bulan di ONB-01, atau ditetapkan verifikator saat menyetujui pengajuan (QR-08)? Terkait dengan pertanyaan NPWP dan NIB untuk usaha mikro.

  Diputuskan 7 Des 2026: diturunkan dari omzet per bulan di ONB-01 dan dikonfirmasi verifikator (QR-08).
- [x] Refund dilakukan OWNER (POS-10). Di rincian per kasir (POS-12), refund dibebankan ke kasir yang membuat order asal, atau ditampilkan terpisah?

  Diputuskan 7 Des 2026: refund tampil di baris OWNER; angka kasir order asal tidak berubah (POS-12).
- [x] ONB-04 hanya mewajibkan centang syarat & ketentuan, sedangkan BC-11 juga mewajibkan persetujuan pengolahan data pribadi. Apakah keduanya dibuat sebagai dua centang terpisah?

  Diputuskan 7 Des 2026: dua centang terpisah (ONB-04).
- [x] Status merchant apa saja selain ACTIVE (mis. ditangguhkan), dan siapa yang bisa mengubahnya (AUTH-09, BC-04)?

  Diputuskan 7 Des 2026: ACTIVE dan SUSPENDED; SUSPENDED hanya dari backoffice (BC-04).
- [x] Apakah checkout tunai juga membuat catatan pembayaran sesuai BC-12, padahal mutasi dan analitik hanya menghitung QRIS (QR-10, ANL-01)?

  Diputuskan 7 Des 2026: ya, dengan metode TUNAI, tanpa muncul di mutasi QRIS maupun analitik uang masuk (POS-03).
- [x] Kedaluwarsa QRIS dinamis dihitung dari waktu berakhir QR atau dari status hasil job tiap menit? Callback yang datang di antara keduanya saat ini bisa diterima sebagai lunas (QR-03, QR-06, QR-14).

  Diputuskan 7 Des 2026: kedaluwarsa ditentukan dari validityPeriod; callback terlambat dan job kedaluwarsa diverifikasi dengan inquiry (QR-03, QR-06).
- [x] Nominal desimal dibulatkan ke atas, ke bawah, atau ke terdekat (BC-15)? Ini memengaruhi hitungan MDR di QR-08.

  Diputuskan 7 Des 2026: dibulatkan ke rupiah terdekat, setengah ke atas (BC-15).
- [x] Apakah void berbeda dari refund (matriks hak akses, POS-10), atau cukup satu istilah refund dengan status REFUNDED?

  Diputuskan 7 Des 2026: cukup satu istilah, refund (status REFUNDED); kata void dihapus.
- [x] Berapa umur access token dan refresh token CASHIER? AUTH-03 hanya mengatur OWNER.

  Diputuskan 7 Des 2026: access token 15 menit dan refresh token 12 jam (AUTH-03).
- [x] Apakah perlu simulasi rekening nasabah agar hasil settlement bisa dilihat?

  Diputuskan 15 Des 2026: ya. Rekening simulasi wondr dibuat SUPER\_ADMIN (hanya SUPER\_ADMIN, bukan VERIFIER), dipakai sebagai rekening pencairan merchant, dan dirujuk dari tabel merchant (bagian 3.14).
- [x] Apakah nasabah rekening simulasi bisa login sendiri, dan di aplikasi mana?

  Diputuskan 15 Des 2026: ya, sebagai peran NASABAH dengan username dan password, di halaman nasabah wondr pada simulator QRIS (SIM-04), bukan di aplikasi merchant.
- [x] Settlement dijalankan per transaksi, harian, atau periodik?

  Diputuskan 15 Des 2026 (revisi setelah diskusi tim, menggantikan keputusan awal "setiap 5 hari"): 5 kali sehari pada pukul 08.00, 11.00, 14.00, 17.00, dan 20.00 WIB (STL-01), ditambah tombol settlement manual untuk demo (STL-05).
- [x] Di mana OWNER melihat hasil settlement?

  Diputuskan 15 Des 2026: di aplikasi owner, mobile dan web (STL-04), ditambah laporan email ke OWNER (NOTIF-06) lewat Brevo.
- [x] Apakah verifikasi rekening dan nomor HP di langkah pertama pendaftaran mobile bisa memakai API?

  Diputuskan 15 Des 2026: ya. Rekening simulasi menyimpan nomor HP terdaftar (diisi SUPER\_ADMIN) dan ada endpoint publik pengecekan rekening + HP sebelum registrasi (ONB-13). OCR KTP dan liveness tetap simulasi (e-KYC produksi di luar cakupan).
- [x] Apakah satu merchant boleh punya beberapa outlet, dengan dashboard dan laporan per outlet?

  Diputuskan 15 Des 2026 (v2.2): ya. Multi-outlet masuk cakupan; BC-01 diubah, bagian 3.15 ditambahkan, dan semua layar angka OWNER punya pemilih outlet (OUT-09).
- [x] Apakah QRIS statis dibuat per outlet?

  Diputuskan 15 Des 2026 (v2.2): ya, setiap outlet punya NMID dan QRIS statis sendiri (BC-48); MID dan MCC tetap per merchant. Outlet yang sudah ada dimigrasikan sebagai outlet utama dengan NMID lama (OUT-01).
- [x] Apakah penambahan dan perubahan outlet perlu verifikasi?

  Diputuskan 15 Des 2026 (v2.2): ya, dengan OTP email ke OWNER untuk tambah, ubah, ganti rekening, dan nonaktif/aktifkan outlet (OUT-07, BC-53). Outlet tambahan tidak ditinjau verifikator karena KYB sudah dilakukan di level merchant.
- [x] Apakah satu orang bisa punya beberapa rekening, dan apakah setiap outlet bisa memakai rekening berbeda?

  Diputuskan 15 Des 2026 (v2.2): ya. Data diri pindah ke level nasabah dan SUPER\_ADMIN bisa menambah rekening ke nasabah yang sudah ada (SIM-06). OWNER memilih rekening per outlet dari rekening milik NIK-nya sendiri (OUT-05), dan settlement dijalankan per outlet (STL-02).
- [x] Katalog dan stok dibuat per merchant atau per outlet?

  Diputuskan 15 Des 2026 (v2.2, usulan default; bisa ditinjau ulang): per merchant, berlaku bersama untuk semua outlet (BC-51). Stok per outlet dan transfer stok di luar cakupan iterasi ini karena dampaknya besar ke reservasi stok, peringatan stok menipis, dan import CSV.

  Ditinjau ulang 21 Des 2026 (v2.3): katalog dan harga tetap per merchant, tetapi **stok per outlet** (BC-51, PRD-10). Stok lama dipindahkan ke outlet utama, dan outlet lain mulai dari 0. Kasir boleh mencatat stok masuk di outletnya (POS-18). Transfer stok antaroutlet tetap di luar cakupan; pemindahan fisik dicatat manual sebagai koreksi dan stok masuk. Batas stok minimum per outlet dan pemilihan outlet untuk import CSV ditunda ke iterasi berikutnya.

  Ditinjau ulang 21 Des 2026 (v2.4): **katalog kini per outlet** (BC-51, PRD-11). Kategori, produk, dan harga tidak lagi berlaku bersama satu merchant; setiap outlet punya katalog sendiri yang berdiri sendiri — produk, harga jual, kategori, dan batas stok minimum boleh berbeda atau sama. Outlet baru mulai kosong dan diisi dengan menambah produk atau menyalin katalog (ganti-total/reset) dari outlet lain merchant yang sama; pengelola dan penyalin = OWNER saja (tidak ada peran manajer outlet). Katalog lama dipindahkan ke outlet utama; outlet lain mulai kosong. Reset menjaga integritas: produk yang pernah terjual dinonaktifkan bukan dihapus, sehingga stok, riwayat transaksi, dan referensi produk tetap utuh. Alternatif yang **tidak** dipilih: master katalog merchant dengan override dan sinkronisasi per outlet (ditolak karena tim tidak menginginkan sinkronisasi — salin bersifat template sekali-jalan). Masih di luar cakupan: sinkronisasi katalog antar-outlet, mode salin gabung (merge), dan transfer stok antaroutlet.
- [x] Apakah POS mendukung paket produk (bundle), dan bagaimana aturannya?

  Diputuskan 22 Des 2026 (v2.5, usulan default; bisa ditinjau ulang): ya, sebagai produk berjenis paket milik satu outlet dengan komponen dari outlet yang sama (PRD-12, BC-54 sampai BC-56). Rinciannya: (1) paket bukan promo, jadi pengecualian promo di bagian 1 tetap berlaku; (2) penjualan paket **ditolak** jika salah satu komponen kurang, bukan dibiarkan negatif, karena stok outlet tidak boleh negatif (BC-23); (3) pendapatan paket dialokasikan ke komponen secara proporsional terhadap **harga jual** satuan, mengikuti praktik akuntansi (*relative standalone selling price*), bukan terhadap harga modal; (4) paket ikut disalin saat salin katalog (PRD-11); (5) laporan paket dan rincian produk tersedia di laporan penjualan POS dan rekap bulanan, sedangkan analitik uang masuk tidak berubah karena tidak membaca item order. Alternatif yang **tidak** dipilih: stok paket diisi manual terpisah dari komponen (stok bisa tidak sinkron dan komponen bisa oversell), dan paket dicatat sebagai satu baris tanpa rincian komponen (penjualan komponen tidak terlihat di laporan per produk). Riset pasar dan rancangan teknis ada di `docs/research/bundle-produk.md`.
- [x] Bagaimana kasir “login sesuai outlet”?

  Diputuskan 15 Des 2026 (v2.2, usulan default; bisa ditinjau ulang): kasir ditempatkan di satu outlet (CSH-04) dan login dengan kode outlet + username + password (AUTH-08). Kode outlet yang tidak cocok ditolak dengan pesan umum agar tidak membocorkan penempatan kasir. Alternatif yang tidak dipilih: outlet ditentukan otomatis dari akun tanpa input kode.
- [x] Nomor transaksi POS diurutkan per merchant atau per outlet?

  Diputuskan 15 Des 2026 (v2.2, usulan default): tetap per merchant (POS-06), struk menambahkan nama dan alamat outlet.
- [x] Apakah pembayaran ke QRIS statis outlet nonaktif tetap diterima?

  Diputuskan 15 Des 2026 (v2.2, usulan default): ya, tetap dicatat SUCCESS dan disettle, mengikuti perlakuan merchant SUSPENDED di BC-04, karena dana pembeli sudah terdebit (BC-50).
- [x] Jika rekening outlet diganti di tengah siklus, ke mana dana yang belum disettle?

  Diputuskan 15 Des 2026 (v2.2): ke rekening yang terpasang saat settlement diproses (BC-52).
- [x] Bolehkah order atau pembayaran QRIS CPM yang masih PENDING dibatalkan?

  Diputuskan 23 Des 2026 (v2.6): tidak, baik oleh kasir maupun OWNER (POS-05, QR-16). Pelanggan mungkin sudah terdebit dan CPM tidak punya callback yang bisa mencatat uang masuk setelah pembatalan. Konsekuensinya, bila penyedia tidak terjangkau lama, stok order itu tertahan sampai penyedia pulih.
- [x] Di mana template catatan kasir disimpan, dan siapa yang mengatur aksesnya?

  Diputuskan 23 Des 2026 (v2.7): di Cloud Firestore, diakses langsung oleh aplikasi mobile (POS-20). Firestore dipakai untuk memenuhi syarat proyek dan hanya memuat data sekunder non-finansial; order, pembayaran, stok, dan data pribadi tetap di backend. Hak akses tetap ditentukan backend: aplikasi meminta token yang hanya berlaku untuk satu outlet selama 5 menit, lalu Firestore Security Rules memeriksa outlet dan batas waktunya. Konsekuensinya, setelah akses dicabut, token yang sudah terbit masih bisa dipakai paling lama 5 menit.
- [x] Settlement per outlet memicu banyak email. Bagaimana laporannya?

  Diputuskan 15 Des 2026 (v2.2): satu email dan satu notifikasi ringkasan per merchant per jadwal, berisi rincian per outlet (NOTIF-06).
