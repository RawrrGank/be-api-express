# PRD v2 — wondr Merchant: Aplikasi Merchant, Dashboard Merchant & POS (Mobile dan Web)

Dec 3, 2026 · @Ashari

PRD v2 hanya memuat kebutuhan fungsional (FR) dan business constraint untuk aplikasi milik merchant: aplikasi mobile dan dashboard web, masing-masing dengan menu POS untuk pemilik dan mode Kasir untuk kasir. Dokumen ini disusun dari PRD lama ditambah keputusan tim tanggal 3 Des 2026. PRD lama tidak diubah. ID requirement lama tetap dipakai supaya rujukan di ClickUp dan kontrak API tidak putus. ID baru diberi nomor lanjutan.

**Pembaruan 15 Des 2026 (v2.1):** ditambahkan simulasi rekening nasabah wondr dan settlement (pencairan dana) simulasi ke rekening tersebut, beserta laporan email ke OWNER. Lihat bagian 3.14, BC-42 sampai BC-46, ONB-12, ONB-13, NOTIF-06, dan keputusan di bagian 5. ID requirement lama tidak berubah.

Prioritas memakai MoSCoW: **M** = inti, produk tidak berfungsi tanpanya; **S** = penting, tetapi produk tetap berfungsi tanpanya; **C** = nilai tambah.

## 1. Ruang lingkup

Sistem merchant terdiri dari satu aplikasi mobile dan satu aplikasi web. Fitur POS tertanam sebagai menu di kedua aplikasi dan baru tampil setelah modul POS aktif. Menu yang tampil ditentukan oleh role pengguna dan status modul POS.

Produk ini adalah prototipe pengembangan wondr Merchant milik BNI, dengan fokus pada penambahan fitur POS yang tertanam di aplikasi merchant. Sistem berdiri sendiri dan tidak terhubung ke wondr Merchant maupun wondr by BNI yang sudah berjalan.

| Aplikasi / area | Pengguna | Isi utama |
| --- | --- | --- |
| Aplikasi mobile merchant | OWNER; CASHIER hanya untuk mode Kasir | Registrasi & OTP, onboarding KYC & KYB, status pengajuan, revisi berkas, beranda, QRIS statis, Terima Pembayaran, mutasi, ringkasan uang masuk, notifikasi, profil; menu POS dan mode Kasir (baris di bawah) juga tersedia di aplikasi ini |
| Web — Dashboard Merchant | OWNER | Analitik uang masuk, mutasi, unduh QRIS siap cetak, profil usaha, aktivasi dan nonaktivasi modul POS; menu POS dan mode Kasir (baris di bawah) juga tersedia di dashboard ini |
| Menu POS (mobile & web) | OWNER, setelah POS aktif | Kategori, produk, stok, riwayat stok, akun kasir, riwayat transaksi semua kasir, refund, laporan penjualan |
| Mode Kasir (mobile & web) | CASHIER, dan OWNER setelah POS aktif | Grid produk, keranjang, checkout tunai & QRIS, struk digital, riwayat transaksi milik sendiri |
| Riwayat pencairan dana (mobile & web) | OWNER | Daftar dan rincian settlement simulasi yang masuk ke rekening pencairan (STL-04) |
| Simulasi aplikasi nasabah wondr (di simulator QRIS) | NASABAH (simulasi) | Login, saldo, dan mutasi rekening simulasi untuk melihat hasil settlement (SIM-04) |

Di mobile maupun web, menu POS tampil di navigasi yang sama dengan menu merchant lain, tanpa switcher. Kasir login di aplikasi mobile atau web, di ponsel sendiri maupun perangkat toko, dan hanya melihat mode Kasir.

Aplikasi mobile ditargetkan untuk Android versi 10 ke atas; iOS ikut didukung jika tim memakai framework lintas platform.

Backoffice mengirim keputusan pengajuan lewat API internal berisi status (IN\_REVIEW, APPROVED, NEED\_REVISION, atau REJECTED), catatan, dan daftar field atau berkas yang harus direvisi. Sistem merchant memvalidasi transisi (BC-06), menjalankan QR-01 saat APPROVED, dan mengirim NOTIF-01. Lewat API yang sama, backoffice bisa mengubah status merchant ke SUSPENDED atau kembali ke ACTIVE (BC-04). Detail API ada di dokumen backoffice.

**Di luar cakupan PRD ini:**

- Backoffice verifikator (antrian, review berkas, keputusan) dan super admin. Keduanya dibuat sebagai dokumen terpisah. PRD ini hanya memuat dampak keputusan verifikator ke sisi merchant.
- Simulator pembayaran QRIS. Simulator diperlakukan sebagai sistem eksternal yang menggantikan aplikasi pembeli dan switching QRIS, dan spesifikasinya ditulis di dokumen terpisah. Kontrak penerimaan callback tetap ada di PRD ini (bagian 3.13).
- Semua fitur untuk pembeli (customer).
- Integrasi produksi: e-KYC, Dukcapil/OSS, switching QRIS atau PJSP asli, serta settlement dana sungguhan. Settlement **simulasi** ke rekening simulasi masuk cakupan (bagian 3.14).
- Varian produk, promo, multi-outlet, mode offline, cetak struk ke printer thermal, dan pengelolaan kas laci per shift.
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
| QRIS statis: tampil, unduh, bagikan | Ya | Ya, unduh siap cetak | Tidak |
| Terima Pembayaran (QRIS dinamis bernominal) | Ya | Tidak | Tidak |
| Mutasi pembayaran | Ya | Ya | Tidak |
| Analitik uang masuk | Ringkasan dan grafik 7 hari | Lengkap | Tidak |
| Aktivasi / nonaktivasi modul POS | Ya | Ya | Tidak |
| Kategori, produk, stok, riwayat stok | Ya | Ya | Tidak, hanya lihat di grid POS |
| Kelola akun kasir | Ya | Ya | Tidak |
| Transaksi di mode Kasir | Ya | Ya | Ya |
| Riwayat transaksi POS | Semua kasir | Semua kasir | Milik sendiri |
| Batalkan order QRIS PENDING | Ya | Ya | Ya, order miliknya sendiri |
| Buka kembali order QRIS PENDING | Ya | Ya | Ya, order miliknya sendiri |
| Riwayat login dan buka kunci akun kasir | Ya | Ya | Tidak |
| Ubah password sendiri | Ya | Ya | Ya |
| Refund transaksi lunas | Ya | Ya | Tidak |
| Laporan penjualan POS | Ya | Ya | Tidak |
| Riwayat pencairan dana (settlement) | Ya | Ya | Tidak |
| Notifikasi | Push, in-app, email | In-app | Status pembayaran di layar POS |

Di luar aplikasi merchant ada dua peran tambahan untuk simulasi rekening (bagian 3.14): **SUPER\_ADMIN** di backoffice membuat dan mengelola akun serta rekening nasabah simulasi, dan **NASABAH** hanya bisa login ke halaman nasabah wondr di simulator untuk melihat saldo dan mutasi rekeningnya sendiri. NASABAH ditolak di semua API merchant dan backoffice.

## 3. Kebutuhan fungsional

Kebutuhan dikelompokkan per aplikasi. Bagian 3.1 berlaku untuk mobile dan web, bagian 3.2–3.5 terutama untuk aplikasi mobile (3.4 dan sebagian 3.5 juga berlaku di web), bagian 3.6–3.7 untuk Dashboard Merchant web, bagian 3.8 untuk aktivasi POS di mobile dan web, bagian 3.9–3.12 untuk fitur POS di mobile dan web, dan bagian 3.13 untuk proses sistem di belakang layar.

### 3.1 Akun dan autentikasi (mobile & web)

| ID | Kebutuhan | Prioritas | Kriteria penerimaan |
| --- | --- | --- | --- |
| AUTH-01 | Registrasi pemilik dengan nama, email, nomor HP, dan password | M | Hanya lewat aplikasi mobile; email dan nomor HP unik; password minimal 8 karakter berisi huruf dan angka |
| AUTH-02 | Verifikasi OTP | M | OTP 6 digit, berlaku 5 menit, maksimal 3 kali kirim ulang per 15 menit; akun yang belum lolos OTP tidak bisa login; OTP dikirim ke email yang didaftarkan; SMS dan WhatsApp di luar cakupan |
| AUTH-03 | Login dan refresh token | M | Satu akun OWNER bisa login di mobile dan web; access token berumur 15 menit, refresh token 7 hari; logout mencabut refresh token; untuk CASHIER, access token berumur 15 menit dan refresh token 12 jam, setelah itu kasir harus login ulang |
| AUTH-04 | Lupa password | S | Link atau OTP reset berlaku 15 menit dan hanya sekali pakai; berlaku untuk OWNER; CASHIER yang lupa password meminta reset kepada OWNER (CSH-02) |
| AUTH-06 | Kunci akun setelah gagal login berulang | S | 5 kali gagal berturut-turut mengunci login 15 menit; berlaku untuk OWNER dan CASHIER; OWNER bisa membuka kunci akun kasir lebih awal dari halaman Akun Kasir |
| AUTH-07 | Pembatasan aplikasi berdasarkan role | M | OWNER dan CASHIER bisa login di mobile maupun web; setelah login, OWNER masuk ke beranda merchant dan CASHIER langsung ke mode Kasir tanpa akses ke menu lain; layar login punya dua tab: “Pemilik” (email dan password) dan “Kasir” (username dan password) |
| AUTH-08 | Login kasir | M | Kasir login dengan username dan password tanpa email maupun OTP; login ditolak jika akun kasir nonaktif atau modul POS merchant nonaktif; berlaku sama di aplikasi mobile dan web, di ponsel pribadi maupun perangkat toko; satu akun kasir hanya boleh punya satu sesi aktif, sehingga login di perangkat baru otomatis mengakhiri sesi di perangkat sebelumnya; perangkat yang sesinya diakhiri menampilkan pesan “Sesi berakhir karena akun login di perangkat lain” |
| AUTH-09 | Akses sebelum merchant aktif | M | Sebelum berstatus ACTIVE, OWNER hanya bisa membuka onboarding dan status pengajuan di mobile; di web hanya tampil halaman status pengajuan |
| AUTH-10 | Profil dan ubah password | S | OWNER bisa melihat profil, mengubah password dengan memasukkan password lama, dan logout dari semua perangkat |
| AUTH-11 | Kasir mengubah password sendiri | S | CASHIER bisa mengubah password di mobile maupun web dengan memasukkan password lama; password baru mengikuti aturan AUTH-01 |

### 3.2 Onboarding merchant: KYC & KYB (mobile)

KYC memeriksa identitas pemilik, sedangkan KYB memeriksa usahanya. Keduanya diisi dalam satu pengajuan.

| ID | Kebutuhan | Prioritas | Kriteria penerimaan |
| --- | --- | --- | --- |
| ONB-01 | Form pengajuan bertahap | M | Urutan langkah: (1) data pemilik/KYC: nama sesuai KTP, NIK, alamat; (2) data usaha/KYB: nama usaha, nama tampilan QRIS (maksimal 25 karakter), jenis usaha, kota/kabupaten usaha (dipilih dari master data), alamat usaha, titik lokasi di peta, omzet per bulan, nomor NPWP (opsional), nomor NIB (opsional); (3) rekening pencairan: nomor rekening BNI dan nama pemilik rekening; (4) berkas KYC; (5) berkas KYB; (6) ringkasan dan persetujuan. Data tersimpan sebagai DRAFT di setiap langkah dan bisa dilanjutkan kemudian; draft yang tidak dilanjutkan selama 30 hari dihapus beserta berkasnya |
| ONB-02 | Validasi format data | M | Dijalankan di setiap langkah: NIK 16 digit angka, NPWP 15/16 digit dan NIB 13 digit jika diisi, nomor rekening hanya angka; nama tampilan QRIS maksimal 25 karakter dan hanya berisi huruf, angka, spasi, titik, koma, serta tanda hubung; pesan galat jelas per field |
| ONB-03 | Upload berkas wajib | M | Berkas KYC: foto KTP dan selfie dengan KTP. Berkas KYB: foto tampak depan usaha dan foto produk/aktivitas usaha (wajib), serta NPWP dan NIB (wajib diunggah hanya jika nomornya diisi). Bisa dari kamera atau galeri; tipe JPG/PNG/PDF, maksimal 5 MB per berkas |
| ONB-09 | Ringkasan kelengkapan sebelum kirim | S | Menampilkan data dan berkas yang belum lengkap beserta tautan langsung ke langkahnya |
| ONB-04 | Kirim pengajuan | M | Persetujuan syarat & ketentuan dan persetujuan pengolahan data pribadi wajib dicentang sebagai dua centang terpisah (BC-11); pengajuan tidak bisa dikirim jika ada data atau berkas wajib kosong; status berubah ke SUBMITTED, data terkunci, nomor pengajuan dibuat (mis. REG-20261203-0001) |
| ONB-05 | Halaman status pengajuan dengan linimasa | M | Menampilkan setiap perubahan status, waktu, catatan verifikator, dan perkiraan waktu tahap berjalan (mis. “biasanya ditinjau dalam 1–2 hari kerja”) |
| ONB-12 | Validasi rekening pencairan ke rekening simulasi | M | Nomor rekening di langkah (3) ONB-01 harus terdaftar dan aktif di rekening simulasi wondr (SIM-01) serta belum dipakai merchant lain; jika tidak, ditolak dengan pesan per field. Nama pemilik rekening di pengajuan harus sama dengan nama pemegang rekening simulasi (BC-03). Pengecekan diulang saat pengajuan dikirim (ONB-04) dan saat verifikator menyetujui (QR-01), karena rekening bisa dinonaktifkan di antaranya |
| ONB-13 | Cek rekening dan nomor HP sebelum registrasi | M | Di langkah pertama pendaftaran (mobile), sebelum akun dibuat, calon merchant memasukkan nomor rekening wondr dan nomor HP. Sistem menjawab: rekening valid (terdaftar, aktif, belum dipakai merchant), tidak ditemukan, atau sudah dipakai merchant lain; untuk rekening valid juga apakah nomor HP cocok dengan HP terdaftar di rekening (tidak cocok → alur "No. HP beda dengan data rekening"; rekening tanpa data HP → pengecekan HP dilewati). Nama pemegang hanya ditampilkan termasking dan hanya bila HP tidak terbukti beda. Endpoint publik dengan batas 10 percobaan per 15 menit per IP. Pembaruan HP digital (foto KTP + liveness) tetap disimulasikan di aplikasi dan tidak mengubah data rekening. Validasi final tetap ONB-12 |
| ONB-11 | Pratinjau berkas yang sudah diunggah | S | OWNER bisa membuka kembali berkas miliknya selama pengajuan berjalan; berkas dibuka lewat URL bertanda tangan berumur 5 menit |
| ONB-06 | Revisi berkas | M | Saat NEED\_REVISION, hanya field dan berkas yang ditandai verifikator yang bisa diubah, masing-masing disertai catatannya; kirim ulang mengubah status ke SUBMITTED; revisi harus dikirim paling lambat 14 hari setelah status NEED\_REVISION, dan jika lewat pengajuan otomatis berubah ke REJECTED dengan alasan batas waktu revisi terlewati |
| ONB-10 | Pengajuan ditolak | S | Alasan penolakan tampil di halaman status; tombol ajukan ulang baru aktif 30 hari setelah penolakan |
| ONB-07 | Satu pengajuan aktif per NIK | S | Pengajuan baru ditolak jika masih ada pengajuan berjalan untuk NIK yang sama |
| ONB-08 | Validasi otomatis tambahan | C | OCR KTP dan cek foto blur; hasilnya hanya menjadi pembanding bagi verifikator, bukan keputusan otomatis |

### 3.3 Beranda, QRIS, dan Terima Pembayaran (mobile)

| ID | Kebutuhan | Prioritas | Kriteria penerimaan |
| --- | --- | --- | --- |
| HOME-01 | Beranda merchant aktif | M | Menampilkan nama usaha, total uang masuk hari ini (bisa disembunyikan), tombol Terima Pembayaran, akses QRIS statis, dan 5 pembayaran terakhir |
| QR-01 | QRIS statis otomatis saat pengajuan disetujui | M | Dalam satu transaksi: merchant berstatus ACTIVE, MID dan NMID simulasi dibuat, QRIS statis dibuat. Payload mengikuti struktur EMVCo/QRIS (TLV, tag 26–51 info merchant, 52 MCC, 53 mata uang 360, 58 ID, 59 nama, 60 kota, 63 CRC16-CCITT). Tag 52 diisi MCC dari jenis usaha lewat master data, tag 59 dari nama tampilan QRIS (maksimal 25 karakter), dan tag 60 dari label QRIS kota/kabupaten di master data (maksimal 15 karakter) |
| QR-02 | Tampilkan, unduh, dan bagikan QRIS statis | M | QR tampil di aplikasi beserta nama merchant dan NMID; bisa diunduh sebagai gambar dan dibagikan |
| QR-03 | QRIS dinamis per transaksi | M | Tag 54 berisi nominal, tag 62 berisi nomor referensi tagihan (partnerReferenceNo); berlaku 15 menit sejak dibuat dan dicatat sebagai validityPeriod (waktu kedaluwarsa absolut, ISO 8601); callback yang diterima setelah validityPeriod diverifikasi dengan inquiry, dan pembayaran menjadi SUCCESS jika paidTime tidak melewati validityPeriod atau NEEDS\_REVIEW jika lewat (QR-14); dipakai oleh Terima Pembayaran (QR-09) dan checkout POS (POS-04) |
| QR-09 | Terima Pembayaran (QRIS dinamis dengan nominal diketik) | M | Pemilik mengetik nominal lewat keypad, QR dinamis tampil dengan hitung mundur 15 menit, layar berubah ke “Lunas” setelah callback valid; pemilik bisa membatalkan QR yang masih menunggu atau membuat QR baru setelah kedaluwarsa; tercatat di mutasi sebagai pembayaran tanpa order; OWNER boleh memiliki lebih dari satu QR Terima Pembayaran aktif, masing-masing dengan masa berlakunya sendiri |
| HOME-02 | Menu POS di beranda mobile | M | Setelah modul POS aktif, beranda mobile menampilkan pintasan Kasir, Produk, dan Laporan Penjualan; sebelum aktif, tampil kartu ajakan aktivasi POS (FEAT-01) |
| HOME-03 | Menu POS di navigasi mobile | M | Menu Produk, Stok, Akun Kasir, Transaksi, dan Laporan Penjualan tampil di navigasi utama aplikasi mobile hanya untuk OWNER pada merchant yang modul POS-nya aktif, setara dengan WEB-02 |
| ANL-05 | Grafik uang masuk 7 hari di mobile | S | Aplikasi mobile menampilkan grafik uang masuk 7 hari terakhir; grafik 30 hari, jam ramai, dan rincian per sumber tetap di web (ANL-01, ANL-02, ANL-04) |
| QR-08 | Estimasi potongan MDR | C | Menampilkan estimasi MDR dan dana bersih per pembayaran. Tarif diambil dari master data per skala usaha (mikro, kecil, menengah), yang diturunkan dari omzet per bulan di ONB-01 dan dikonfirmasi verifikator saat pengajuan disetujui, dan berlaku untuk seluruh nominal transaksi. Nilai awal mengikuti ketentuan BI sejak 1 Okt 2026: usaha mikro 0% sampai Rp500.000 dan 0,3% di atasnya; usaha kecil dan menengah 0% sampai Rp100.000 dan 0,7% di atasnya |

### 3.4 Mutasi pembayaran (mobile & web)

| ID | Kebutuhan | Prioritas | Kriteria penerimaan |
| --- | --- | --- | --- |
| QR-10 | Daftar mutasi pembayaran | M | Daftar pembayaran QRIS masuk milik merchant dengan filter tanggal, sumber (QRIS statis, Terima Pembayaran, POS), dan status; paginasi 20 item; hanya OWNER; secara default hanya menampilkan pembayaran SUCCESS, sedangkan status PENDING, EXPIRED, CANCELLED, dan NEEDS\_REVIEW tersedia lewat filter |
| QR-11 | Detail pembayaran | M | Menampilkan nominal, waktu, nomor referensi penyedia (referenceNo), nomor referensi tagihan (partnerReferenceNo) untuk QRIS dinamis, sumber, status, dan nomor order jika sumbernya POS |

### 3.5 Notifikasi

| ID | Kebutuhan | Prioritas | Kriteria penerimaan |
| --- | --- | --- | --- |
| NOTIF-01 | Notifikasi perubahan status pengajuan | M | Terkirim lewat in-app dan email, serta push di mobile (NOTIF-02); berisi status baru dan alasan jika ada |
| NOTIF-02 | Push notification mobile | S | Lewat Firebase Cloud Messaging ke perangkat OWNER; ketuk notifikasi membuka halaman terkait |
| NOTIF-03 | Notifikasi pembayaran diterima | M | Layar Terima Pembayaran (mobile) dan layar checkout mode Kasir (mobile & web) berubah ke “Lunas” dalam ≤ 3 detik setelah callback valid; semua pembayaran QRIS (QRIS statis, Terima Pembayaran, dan checkout POS) juga memicu notifikasi ke OWNER |
| NOTIF-04 | Pusat notifikasi | S | Daftar notifikasi di mobile dan web dengan tanda sudah/belum dibaca dan aksi tandai semua dibaca |
| NOTIF-06 | Laporan settlement berhasil | M | Setiap settlement berhasil (STL-02) mengirim email laporan ke email OWNER dan notifikasi in-app SETTLEMENT\_SUCCESS; email memuat periode, jumlah transaksi, total bruto, total MDR, dana bersih, rekening tujuan termasking, dan waktu pencairan; pengiriman email lewat penyedia email transaksional (Brevo) dan kegagalannya tidak membatalkan settlement |
| NOTIF-05 | Pengiriman asinkron dengan retry | M | Dikirim lewat queue; yang gagal dicoba ulang maksimal 3 kali tanpa memperlambat respons API |

Daftar kejadian yang memicu notifikasi:

| Kejadian | Penerima | Kanal | Frekuensi |
| --- | --- | --- | --- |
| Status pengajuan berubah (NOTIF-01) | OWNER | In-app, email, push | Setiap perubahan status |
| Pembayaran QRIS berhasil dari QRIS statis, Terima Pembayaran, atau checkout POS (NOTIF-03) | OWNER | Push, in-app | Setiap pembayaran |
| Pembayaran checkout QRIS berhasil (NOTIF-03) | Pengguna yang membuka layar checkout | Layar mode Kasir | Setiap order QRIS |
| Stok menipis (PRD-06) | OWNER | In-app | Sekali setiap kali stok turun melewati batas |
| Settlement berhasil (NOTIF-06) | OWNER | In-app, email | Setiap settlement berhasil (maks. 5 kali sehari) |

### 3.6 Dashboard web: navigasi

| ID | Kebutuhan | Prioritas | Kriteria penerimaan |
| --- | --- | --- | --- |
| WEB-01 | Navigasi per menu | M | Setiap menu web, termasuk menu POS dan mode Kasir, punya alamat URL sendiri; setelah refresh, pengguna tetap di halaman yang sama |
| WEB-02 | Menu POS di navigasi utama web | M | Menu Produk, Stok, Akun Kasir, Transaksi, dan Laporan Penjualan tampil di navigasi utama hanya untuk OWNER pada merchant yang modul POS-nya aktif; tidak ada switcher atau login ulang |
| WEB-03 | Membuka mode Kasir | M | OWNER bisa membuka mode Kasir lewat menu atau pintasan “Kasir” di beranda dan navigasi, di mobile maupun web, lalu kembali ke beranda |
| WEB-04 | Penolakan akses area | M | Membuka URL menu yang tidak diizinkan untuk role atau status POS pengguna diarahkan ke halaman awal role-nya; API yang terkait menolak dengan HTTP 403 |
| WEB-05 | Profil usaha | S | Menampilkan data usaha, MID, NMID, kode merchant, dan rekening pencairan yang termasking; data tidak bisa diubah di final project |

### 3.7 Dashboard Merchant: analitik dan QRIS

| ID | Kebutuhan | Prioritas | Kriteria penerimaan |
| --- | --- | --- | --- |
| ANL-01 | Dashboard uang masuk | M | Total pembayaran QRIS berhasil untuk hari ini, 7 hari, dan 30 hari terakhir; jumlah transaksi; rata-rata nominal; grafik per hari; hanya OWNER |
| ANL-02 | Jam ramai | S | Sebaran jumlah transaksi per jam dalam 7 hari terakhir |
| ANL-04 | Rincian per sumber pembayaran | S | Total dan jumlah transaksi dipisah per sumber: QRIS statis, Terima Pembayaran, dan POS (khusus merchant yang mengaktifkan POS) |
| QR-12 | Unduh QRIS statis siap cetak | M | Berkas PDF berisi QR, logo QRIS, nama merchant, dan NMID, siap dicetak dan ditempel di tempat usaha |
| ANL-03 | Unduh rekap bulanan | C | Rekap uang masuk, ditambah penjualan jika POS aktif, bisa diunduh sebagai PDF atau CSV |

Mutasi pembayaran di web mengikuti QR-10 dan QR-11 (bagian 3.4).

### 3.8 Aktivasi modul POS (mobile & web)

| ID | Kebutuhan | Prioritas | Kriteria penerimaan |
| --- | --- | --- | --- |
| FEAT-01 | Aktifkan modul POS | M | Kartu “Kasir (POS)” tampil di beranda mobile dan Dashboard Merchant web bagi merchant yang belum mengaktifkan POS. Layar penjelasan menampilkan apa yang didapat: katalog, stok, akun kasir, laporan penjualan. Setelah konfirmasi, menu POS muncul di mobile dan web tanpa login ulang |
| FEAT-02 | Batasi akses fitur POS | M | Semua fungsi menu POS dan mode Kasir, di mobile maupun web, menolak permintaan dari merchant yang belum mengaktifkan POS |
| FEAT-03 | Nonaktifkan modul POS | S | Dari pengaturan di mobile atau web; ditolak jika masih ada order QRIS berstatus PENDING; setelah berhasil, menu POS hilang, akun kasir dinonaktifkan, sesi kasir di semua perangkat dicabut, dan data produk serta penjualan tetap tersimpan |
| FEAT-04 | Panduan aktivasi singkat | C | Setelah aktivasi, pemilik dipandu membuat kategori dan produk pertama; boleh dilewati |

### 3.9 POS: katalog dan stok (mobile & web)

Semua kebutuhan di bagian 3.9–3.11 hanya untuk OWNER pada merchant yang modul POS-nya aktif. Kebutuhan ini tersedia di aplikasi mobile dan web, kecuali import CSV (PRD-09) yang hanya di web.

| ID | Kebutuhan | Prioritas | Kriteria penerimaan |
| --- | --- | --- | --- |
| PRD-01 | CRUD kategori produk | M | Nama kategori unik per merchant; kategori yang masih berisi produk tidak bisa dihapus |
| PRD-02 | CRUD produk | M | Field: nama, SKU (opsional, unik per merchant, dibuat otomatis jika kosong), kategori (wajib), harga jual (minimal Rp1), harga modal (opsional), satuan, deskripsi, foto (maksimal 3, masing-masing 2 MB); produk yang sudah pernah terjual tidak bisa dihapus, hanya dinonaktifkan |
| PRD-03 | Aktif/nonaktif produk | M | Produk nonaktif tidak muncul di mode Kasir tetapi tetap tampil di riwayat transaksi |
| PRD-04 | Manajemen stok | M | Stok awal diisi saat membuat produk; pemilik bisa menambah stok masuk dan mengoreksi stok dengan catatan wajib; stok tidak boleh negatif; ada opsi “tanpa stok” untuk produk jasa atau tak terbatas; stok dan jumlah di keranjang selalu bilangan bulat |
| PRD-05 | Riwayat pergerakan stok | M | Setiap perubahan tercatat: tipe (IN, SALE, ADJUSTMENT, RELEASE, REFUND), jumlah, stok sebelum/sesudah, pelaku, waktu, dan referensi order jika ada; refund dicatat sebagai tipe REFUND dengan referensi order |
| PRD-06 | Peringatan stok menipis | S | Batas minimum diatur per produk; produk dengan stok ≤ batas ditandai di daftar produk dan memicu notifikasi in-app ke OWNER sekali setiap kali stok turun melewati batas, bukan di setiap transaksi |
| PRD-07 | Pencarian dan filter produk | M | Cari nama/SKU, filter kategori dan status; paginasi 20 item |
| PRD-09 | Import produk dari CSV | C | Template CSV disediakan; baris galat dilaporkan tanpa membatalkan baris yang valid |

### 3.10 POS: akun kasir (mobile & web)

| ID | Kebutuhan | Prioritas | Kriteria penerimaan |
| --- | --- | --- | --- |
| AUTH-05 | Pemilik membuat akun kasir | M | Field: nama kasir, username, password awal; username dibuat sistem dengan format kodemerchant.nama (mis. k7q2.andi) dan unik secara global, OWNER hanya mengisi bagian nama (3–15 karakter huruf kecil dan angka); password mengikuti aturan AUTH-01 dan wajib diganti kasir saat login pertama; akun kasir hanya bisa dibuat jika modul POS aktif |
| CSH-01 | Daftar akun kasir | M | Menampilkan nama, username, status (aktif/nonaktif), dan waktu login terakhir; OWNER bisa membuka riwayat login setiap kasir (waktu dan perangkat) |
| CSH-02 | Ubah data dan reset password kasir | S | Pemilik bisa mengubah nama kasir dan mengatur ulang password; username tidak bisa diubah; password hasil reset wajib diganti kasir saat login berikutnya |
| CSH-03 | Nonaktifkan dan aktifkan kembali kasir | M | Kasir nonaktif tidak bisa login dan sesi yang sedang berjalan dicabut; riwayat transaksinya tetap tersimpan; username kasir tidak bisa dipakai ulang, termasuk setelah kasir dinonaktifkan |

### 3.11 POS: transaksi dan laporan penjualan (mobile & web)

| ID | Kebutuhan | Prioritas | Kriteria penerimaan |
| --- | --- | --- | --- |
| POS-07 | Riwayat transaksi semua kasir | M | Filter tanggal, status, metode bayar, dan kasir; detail menampilkan item dengan harga saat transaksi, kasir, metode bayar, status, dan nomor referensi pembayaran |
| POS-10 | Refund transaksi lunas | M | Hanya OWNER, dari mobile atau web; alasan wajib; status berubah ke REFUNDED; stok dikembalikan dan tercatat di riwayat stok dengan referensi order; untuk QRIS hanya berupa pencatatan, tanpa pengembalian dana sungguhan; refund order QRIS tidak mengubah status pembayarannya (tetap SUCCESS), dan mutasi serta analitik uang masuk tetap menghitungnya; refund hanya untuk seluruh order, paling lambat 7 hari kalender (WIB) setelah tanggal transaksi |
| POS-08 | Laporan penjualan | M | Per hari atau rentang tanggal: penjualan kotor dan bersih, jumlah transaksi, rincian tunai dan QRIS, 5 produk terlaris; pembayaran QRIS di luar kasir (QRIS statis dan Terima Pembayaran) ditampilkan sebagai baris terpisah dan tidak dijumlahkan ke total penjualan. Laporan menampilkan penjualan kotor, refund, dan penjualan bersih (penjualan kotor, yaitu harga item sebelum diskon, dikurangi diskon dan refund). Order yang direfund tetap dihitung di penjualan kotor pada tanggal transaksinya, sedangkan refund dicatat sebagai baris terpisah pada tanggal refund. Rincian tunai dan QRIS serta 5 produk terlaris memakai angka bersih |
| POS-12 | Rincian penjualan per kasir | S | Penjualan bersih, jumlah transaksi, dan total tunai per kasir untuk rentang tanggal terpilih, sebagai acuan pencocokan kas manual; OWNER yang bertransaksi di mode Kasir tampil sebagai baris tersendiri; refund tampil di baris OWNER karena OWNER yang melakukannya, dan angka kasir order asal tidak berubah |
| POS-11 | Perkiraan laba kotor | C | Penjualan bersih dikurangi harga modal, dihitung hanya untuk produk yang harga modalnya diisi |

### 3.12 Mode Kasir (mobile & web)

Dipakai CASHIER, dan OWNER lewat menu “Kasir”, di aplikasi mobile maupun web. Setiap transaksi mencatat siapa kasir yang membuatnya.

| ID | Kebutuhan | Prioritas | Kriteria penerimaan |
| --- | --- | --- | --- |
| POS-01 | Grid produk dengan pencarian dan tab kategori | M | Hanya produk aktif; produk yang stoknya habis tampil abu-abu dan tidak bisa dipilih |
| POS-02 | Keranjang | M | Tambah/kurangi jumlah, hapus item, catatan per pesanan; jumlah tidak boleh melebihi stok tersedia; saat checkout, harga, status, dan stok produk diambil dari data server terbaru, dan jika ada yang berubah checkout ditolak dengan pesan lalu keranjang diperbarui |
| POS-03 | Checkout tunai | M | Input uang diterima (tidak boleh kurang dari total) dengan tombol cepat “Uang pas”; kembalian dihitung otomatis; transaksi langsung PAID dan stok berkurang; checkout tunai membuat catatan pembayaran dengan metode TUNAI yang tidak muncul di mutasi QRIS maupun analitik uang masuk; selesai dalam ≤ 4 klik atau ketukan setelah produk dipilih; jika beberapa checkout bersamaan memperebutkan stok yang sama, hanya checkout yang masih mendapat stok tersedia yang berhasil; yang lain ditolak dengan pesan stok tidak cukup yang menyebut produknya, dan keranjangnya tetap utuh. Stok tersedia adalah stok dikurangi reservasi order QRIS yang masih PENDING |
| POS-04 | Checkout QRIS | M | Membuat order PENDING dan QR dinamis yang bisa ditampilkan layar penuh agar mudah dipindai pembeli, dengan hitung mundur 15 menit; stok direservasi sampai lunas, dibatalkan, atau kedaluwarsa; jika beberapa checkout bersamaan memperebutkan stok yang sama, hanya checkout yang masih mendapat stok tersedia yang berhasil; yang lain ditolak dengan pesan stok tidak cukup yang menyebut produknya, dan keranjangnya tetap utuh. Stok tersedia adalah stok dikurangi reservasi order QRIS yang masih PENDING |
| POS-14 | Cek status pembayaran manual | S | Tombol “Cek status” memanggil inquiry qr-mpm-query ke penyedia jika layar belum berubah, misalnya saat koneksi real-time terputus; jika hasilnya 00, status diperbarui seperti callback valid; berlaku juga di layar Terima Pembayaran (QR-09) |
| POS-05 | Batalkan transaksi pending | M | Status menjadi CANCELLED dan stok yang direservasi dilepas; bisa dilakukan kasir pembuat order atau OWNER dan tercatat di riwayat order; order QRIS PENDING tidak bisa diubah ke tunai, kasir membatalkannya lalu checkout ulang dengan tunai |
| POS-06 | Struk digital | M | Berisi nama merchant, nomor transaksi (format TRX-YYYYMMDD-NNNN, urutan direset setiap hari per merchant), nama kasir, item, total, metode bayar, uang diterima dan kembalian (tunai), waktu; bisa diunduh sebagai gambar/PDF dan dicetak lewat dialog cetak browser; di mobile, struk bisa dibagikan lewat menu bagikan perangkat |
| POS-13 | Riwayat transaksi milik sendiri | M | CASHIER hanya melihat transaksi yang ia buat, dengan filter tanggal dan status; bisa membuka ulang struk; tidak ada aksi refund |
| POS-15 | Tampilan untuk layar kasir | S | Mode Kasir nyaman dipakai di ponsel dan tablet lewat aplikasi mobile, serta di desktop dan tablet lanskap dengan lebar layar mulai 1024 px lewat web |
| POS-16 | Ganti kasir dengan cepat | S | Tombol logout selalu terlihat di mode Kasir; logout tetap bisa dilakukan saat ada order QRIS yang menunggu pembayaran, dan order itu tetap PENDING serta bisa dibuka lagi lewat POS-17 |
| POS-17 | Buka kembali order QRIS PENDING | M | Order QRIS berstatus PENDING bisa dibuka lagi dari riwayat transaksi oleh kasir pembuatnya atau OWNER, dan QR ditampilkan ulang dengan sisa masa berlakunya; sesi yang berakhir (logout, aplikasi ditutup, atau login di perangkat lain) tidak membatalkan order |
| POS-09 | Diskon per transaksi | C | Diskon nominal atau persen; tidak boleh membuat total negatif; order dengan total Rp0 setelah diskon hanya bisa diselesaikan lewat checkout tunai karena QRIS minimal Rp1 (BC-37) |

### 3.13 Sistem: penerimaan pembayaran

Callback pembayaran datang dari penyedia pembayaran QRIS. Pada final project, penyedia ini diperankan simulator eksternal, tetapi aturan di bawah berlaku sama untuk penyedia mana pun. QR-04 (simulator) dipindah ke dokumen spesifikasi simulator.

| ID | Kebutuhan | Prioritas | Kriteria penerimaan |
| --- | --- | --- | --- |
| QR-05 | Webhook callback pembayaran | M | Callback mengikuti SNAP Bank Indonesia dalam dua langkah: (1) penyedia meminta access token B2B ke endpoint /access-token/b2b dengan tanda tangan SHA256withRSA atas clientId\|X-TIMESTAMP, dan token berlaku 15 menit; (2) penyedia mengirim notifikasi dengan header Authorization (Bearer token), X-TIMESTAMP, X-SIGNATURE, dan X-EXTERNAL-ID. X-SIGNATURE adalah HMAC-SHA512 dengan clientSecret atas HTTPMethod:path:accessToken:hex(SHA-256(body yang di-minify)):X-TIMESTAMP. Callback dengan token atau tanda tangan tidak valid ditolak. Idempotensi memakai X-EXTERNAL-ID, sehingga callback ganda tidak diproses ulang dan mendapat respons yang sama dengan yang pertama. Body memuat originalReferenceNo (referenceNo penyedia), originalPartnerReferenceNo (partnerReferenceNo, kosong untuk QRIS statis), latestTransactionStatus, transactionStatusDesc, amount (value dengan dua desimal dan currency IDR), serta additionalInfo berisi issuerName, issuerRrn, dan nmid (wajib untuk QRIS statis); nominal disimpan sebagai rupiah bilangan bulat (BC-15). Respons memakai responseCode SNAP: callback terlambat (QR-14), beda nominal (QR-13), gagal (QR-15), dan duplikat dijawab 2005200 setelah dicatat; 4005201 atau 4005202 hanya untuk format atau field wajib yang salah; 401 untuk token atau tanda tangan tidak valid; 5005200 atau 5005201 hanya untuk kegagalan internal agar penyedia mengirim ulang |
| QR-13 | Pencocokan callback QRIS dinamis | M | Nominal di callback harus sama dengan nominal transaksi; callback dengan referensi tidak dikenal atau nominal berbeda tidak mengubah transaksi dan dicatat di log; callback dengan nominal berbeda untuk referensi yang dikenal juga tampil di mutasi OWNER dengan status NEEDS\_REVIEW |
| QR-07 | Pembayaran ke QRIS statis | M | Callback valid dengan nominal bebas langsung tercatat SUCCESS di mutasi sebagai pembayaran tanpa order (sumber QRIS statis) dan memicu notifikasi ke OWNER |
| QR-06 | Kedaluwarsa transaksi | M | Job terjadwal setiap menit memproses QRIS dinamis berstatus PENDING yang sudah melewati validityPeriod: sistem melakukan satu kali inquiry ke penyedia, lalu mengubahnya ke SUCCESS jika hasilnya 00 dengan paidTime tidak melewati validityPeriod, atau ke EXPIRED jika tidak; untuk order POS yang EXPIRED, stok yang direservasi dilepas |
| QR-14 | Callback untuk transaksi yang sudah berakhir | S | Callback untuk transaksi EXPIRED atau CANCELLED tidak mengubah status maupun stok, dan dicatat sebagai pembayaran terlambat dan tampil di mutasi OWNER dengan status NEEDS\_REVIEW |
| QR-15 | Callback pembayaran gagal | M | Callback berstatus gagal tidak mengubah status transaksi maupun stok; transaksi tetap PENDING sampai ada callback sukses atau kedaluwarsa (QR-06). Callback gagal dicatat di log dan tidak dihitung sebagai callback ganda menurut QR-05, sehingga callback sukses berikutnya dengan referensi yang sama tetap diproses. Untuk QRIS statis, callback gagal hanya dicatat di log |

### 3.14 Simulasi rekening wondr dan settlement

Karena tidak ada uang sungguhan yang berpindah (BC-18), dana hasil pembayaran QRIS dicairkan ke **rekening simulasi wondr**. Rekening ini dibuat SUPER\_ADMIN di backoffice seolah-olah nasabah BNI sudah punya rekening tersebut. Rekening dipakai sebagai rekening pencairan merchant (ONB-12), menerima dana settlement (STL-02), dan bisa dilihat pemiliknya lewat halaman nasabah wondr di simulator QRIS (SIM-04).

| ID | Kebutuhan | Prioritas | Kriteria penerimaan |
| --- | --- | --- | --- |
| SIM-01 | Tambah akun dan rekening nasabah simulasi | M | Hanya SUPER\_ADMIN, lewat menu “Rekening Simulasi” di backoffice. Isian: nama nasabah (sekaligus nama pemegang rekening), username (unik global), password awal, nomor HP yang terdaftar di rekening (dipakai ONB-13; disarankan diisi), nomor rekening (10 digit angka, dibuat otomatis jika dikosongkan, unik), dan saldo awal opsional. Sistem membuat akun NASABAH yang wajib mengganti password saat login pertama |
| SIM-02 | Daftar dan detail rekening simulasi | M | Daftar berpaginasi dengan pencarian nama atau username dan filter status; detail menampilkan saldo, status, merchant yang memakai rekening ini (jika ada), dan mutasi rekening |
| SIM-03 | Kelola rekening simulasi | M | SUPER\_ADMIN bisa menonaktifkan dan mengaktifkan kembali rekening, mengubah nama nasabah selama rekening belum dipakai merchant, mengubah nomor HP terdaftar, dan mereset password nasabah. Rekening nonaktif tidak bisa dipakai di onboarding, tidak menerima settlement, dan pemiliknya tidak bisa login (sesi aktif dicabut). Rekening tidak bisa dihapus |
| SIM-04 | Aplikasi nasabah wondr (simulasi) | M | Halaman di simulator QRIS. NASABAH login dengan username dan password, mengganti password jika diminta, lalu melihat nomor rekening, nama, saldo, dan mutasi (kredit settlement beserta merchant asal dan periode) dengan paginasi dan filter tanggal |
| STL-01 | Jadwal settlement 5 kali sehari | M | Settlement berjalan otomatis 5 kali sehari pada pukul 08.00, 11.00, 14.00, 17.00, dan 20.00 WIB. Setiap settlement berisi transaksi sejak jadwal sebelumnya sampai jam jadwal tersebut (mis. settlement 11.00 berisi transaksi 08.00–11.00; settlement 08.00 berisi transaksi sejak 20.00 hari sebelumnya). Jadwal diatur lewat konfigurasi; job memeriksa setiap menit sehingga dana masuk paling lambat beberapa menit setelah jam jadwal. Jadwal yang terlewat (mis. server mati) diproses pada putaran job berikutnya tanpa menggandakan settlement |
| STL-02 | Proses settlement | M | Satu settlement per merchant per siklus mencakup semua pembayaran QRIS SUCCESS yang belum pernah disettle sampai waktu proses, kecuali pembayaran yang order-nya sudah REFUNDED. Total bruto = jumlah nominal; MDR = jumlah MDR per pembayaran (QR-08); dana bersih = bruto − MDR. Dana bersih dikreditkan ke rekening simulasi merchant, dicatat sebagai mutasi rekening, dan setiap pembayaran ditandai sudah disettle, semuanya dalam satu transaksi database |
| STL-03 | Settlement gagal | S | Jika rekening merchant tidak ada atau nonaktif, settlement dicatat FAILED beserta alasannya; pembayaran tetap belum disettle dan ikut di siklus berikutnya. Siklus tanpa pembayaran tidak membuat catatan settlement |
| STL-04 | Riwayat pencairan dana untuk OWNER | M | Di mobile dan web, OWNER melihat daftar settlement (periode, jumlah transaksi, bruto, MDR, dana bersih, status, waktu) dan rinciannya, termasuk daftar pembayaran yang dicakup |
| STL-05 | Settlement manual oleh SUPER\_ADMIN | S | Untuk demo, SUPER\_ADMIN bisa menjalankan settlement saat itu juga untuk satu merchant atau semua merchant tanpa menunggu jadwal berikutnya (mencakup transaksi sampai saat tombol ditekan), dan melihat daftar seluruh settlement |

## 4. Business constraint

Aturan di bawah berlaku untuk semua requirement di bagian 3. Kalau ada kebutuhan yang bertentangan dengan aturan ini, yang dipakai adalah aturannya.

### 4.1 Merchant dan akun

| ID | Aturan |
| --- | --- |
| BC-01 | Satu pemilik memiliki satu merchant dan satu outlet |
| BC-02 | Yang dilayani hanya usaha perorangan (UMKM); badan usaha seperti CV atau PT di luar cakupan |
| BC-03 | Rekening pencairan wajib rekening BNI atas nama pemilik usaha yang sama dengan nama di KTP. Pada final project, "rekening BNI" berarti rekening simulasi wondr yang terdaftar dan aktif (ONB-12), dan nama pemegangnya harus sama dengan nama pemilik rekening di pengajuan |
| BC-04 | Fitur inti dan modul POS hanya bisa dipakai merchant berstatus ACTIVE. Status merchant hanya ACTIVE atau SUSPENDED; SUSPENDED hanya ditetapkan dari backoffice. Selama SUSPENDED, OWNER hanya bisa melihat data dan tidak bisa membuat QRIS dinamis baru, bertransaksi di mode Kasir, atau mengubah data; kasir tidak bisa login; pembayaran ke QRIS statis tetap tercatat |
| BC-05 | Jenis merchant tidak disimpan sebagai tipe akun; sistem hanya memeriksa apakah modul POS aktif |

### 4.2 Onboarding

| ID | Aturan |
| --- | --- |
| BC-06 | Status pengajuan hanya boleh berpindah: DRAFT → SUBMITTED → IN\_REVIEW → APPROVED, NEED\_REVISION, atau REJECTED; NEED\_REVISION → SUBMITTED, atau REJECTED otomatis jika batas waktu revisi terlewati (ONB-06). APPROVED dan REJECTED adalah status akhir. Transisi lain ditolak |
| BC-07 | Setelah SUBMITTED, data dan berkas terkunci, kecuali yang ditandai verifikator saat NEED\_REVISION |
| BC-08 | Satu NIK hanya boleh punya satu pengajuan berjalan; NIK yang ditolak baru boleh mengajukan lagi 30 hari setelah penolakan |
| BC-09 | Keputusan pengajuan dibuat verifikator di backoffice terpisah; aplikasi merchant hanya menerima dan menampilkan hasilnya |
| BC-10 | MID, NMID simulasi, kode merchant (4 karakter huruf kecil dan angka, unik), dan QRIS statis dibuat otomatis tepat satu kali, saat pengajuan disetujui |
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
| BC-34 | Status order QRIS dan pembayarannya berubah bersamaan dalam satu transaksi database: pembayaran SUCCESS membuat order PAID, pembayaran EXPIRED membuat order EXPIRED, dan order CANCELLED membuat pembayarannya CANCELLED |
| BC-18 | Tidak ada uang sungguhan yang berpindah; pembayaran diuji lewat simulator eksternal. Settlement dana disimulasikan: dana bersih dikreditkan ke saldo rekening simulasi wondr (bagian 3.14), bukan ke rekening sungguhan |
| BC-42 | Settlement berjalan per merchant 5 kali sehari pada jadwal tetap WIB (STL-01). Satu pembayaran hanya bisa masuk ke satu settlement; settlement yang dijalankan ganda (job paralel atau tombol manual) tidak boleh mengkredit dana dua kali |
| BC-43 | Yang disettle hanya pembayaran QRIS berstatus SUCCESS. Pembayaran tunai, NEEDS\_REVIEW, dan pembayaran yang order-nya sudah REFUNDED sebelum settlement tidak ikut. Refund setelah pembayaran disettle tidak membalik settlement (di luar cakupan) |
| BC-44 | Merchant SUSPENDED tidak disettle; pembayarannya ditahan dan ikut di siklus pertama setelah merchant ACTIVE kembali |
| BC-36 | Setiap pembayaran menyimpan referenceNo dari penyedia pembayaran; pembayaran QRIS dinamis juga menyimpan partnerReferenceNo buatan sistem yang dimuat di tag 62. Kedua istilah mengikuti SNAP Bank Indonesia |
| BC-37 | Nominal setiap transaksi QRIS minimal Rp1 dan maksimal Rp10.000.000, disimpan di master data; berlaku untuk Terima Pembayaran dan checkout POS |
| BC-40 | Status pembayaran internal: PENDING, SUCCESS, EXPIRED, CANCELLED, dan NEEDS\_REVIEW. Kode latestTransactionStatus SNAP dipetakan: 00 menjadi SUCCESS; 06 tidak mengubah status (QR-15); kode lain hanya dicatat di log. Hanya pembayaran SUCCESS yang dihitung di beranda (HOME-01), analitik (ANL-01), tampilan default mutasi (QR-10), dan laporan penjualan (POS-08) |

### 4.4 Modul POS

| ID | Aturan |
| --- | --- |
| BC-19 | Modul POS tidak aktif secara default dan hanya bisa diaktifkan sendiri oleh OWNER lewat aplikasi mobile atau web |
| BC-20 | Fungsi POS tersedia di aplikasi mobile dan web dengan aturan yang sama; perbedaannya hanya pada tampilan |
| BC-21 | POS tidak bisa dinonaktifkan selama masih ada order QRIS PENDING. Saat POS nonaktif, akun kasir dinonaktifkan dan data produk serta penjualan tetap tersimpan. Saat diaktifkan lagi, data itu muncul kembali, sedangkan akun kasir tetap nonaktif sampai diaktifkan pemilik satu per satu |
| BC-22 | Status order hanya boleh berpindah: tunai langsung PAID; QRIS PENDING → PAID, EXPIRED, atau CANCELLED; PAID → REFUNDED oleh OWNER. Transisi lain ditolak |
| BC-23 | Stok tidak boleh negatif. Checkout QRIS mereservasi stok, PAID membuatnya final, EXPIRED dan CANCELLED melepasnya, REFUNDED mengembalikannya. Produk bertanda “tanpa stok” tidak mengikuti aturan stok |
| BC-24 | Nama, harga jual, dan harga modal produk di order adalah nilai saat transaksi; perubahan produk tidak mengubah order, struk, atau riwayat yang sudah ada |
| BC-25 | Produk yang pernah terjual dan kategori yang masih berisi produk tidak bisa dihapus |

### 4.5 Kasir

| ID | Aturan |
| --- | --- |
| BC-26 | Akun kasir hanya ada pada merchant yang mengaktifkan POS, dibuat dan dikelola OWNER, dengan username unik secara global yang dibuat sistem (AUTH-05) |
| BC-27 | CASHIER bisa login di aplikasi mobile maupun web, di ponsel pribadi atau perangkat toko, dan hanya membuka mode Kasir serta riwayat transaksi yang ia buat sendiri |
| BC-28 | CASHIER tidak bisa mengubah harga, stok, atau data merchant, tidak bisa melakukan refund, dan tidak bisa melihat mutasi, analitik, maupun laporan penjualan |
| BC-29 | Menu POS (katalog, stok, akun kasir, refund, dan laporan penjualan) hanya tersedia untuk OWNER |

### 4.6 Data dan keamanan

| ID | Aturan |
| --- | --- |
| BC-30 | Mutasi, analitik, dan laporan penjualan hanya bisa dilihat OWNER karena memuat omzet usaha |
| BC-31 | Setiap pengguna hanya bisa mengakses data milik merchant-nya sendiri |
| BC-32 | Berkas KYC dan KYB disimpan privat dan hanya dibuka lewat URL bertanda tangan berumur 5 menit; NIK dan nomor rekening ditampilkan termasking (mis. 3201\*\*\*\*\*\*\*\*0001) |
| BC-35 | NIK dan nomor rekening disimpan terenkripsi per kolom di database. Pengecekan NIK ganda (BC-08, ONB-07) memakai hash berkunci dari NIK, bukan NIK asli |
| BC-33 | Riwayat status pengajuan, pergerakan stok, transaksi, dan refund tidak bisa diubah atau dihapus. Setiap catatan menyimpan pelaku (pengguna atau sistem), waktu, dan alasan jika ada |
| BC-38 | Semua waktu disimpan dalam UTC; batas hari untuk beranda, analitik, mutasi, laporan penjualan, dan tanggal refund memakai WIB (Asia/Jakarta) |
| BC-39 | Filter riwayat transaksi, mutasi, dan laporan mencakup paling jauh 6 bulan ke belakang; data yang lebih lama tetap tersimpan |
| BC-45 | Satu rekening simulasi hanya bisa dipakai satu merchant. Saldo rekening simulasi hanya bertambah lewat settlement atau saldo awal yang diisi SUPER\_ADMIN, dan setiap perubahan saldo tercatat sebagai mutasi yang tidak bisa diubah atau dihapus (BC-33) |
| BC-46 | Nomor rekening simulasi disimpan terenkripsi dengan hash berkunci untuk pencarian dan cek keunikan (BC-35). Di aplikasi merchant dan email ditampilkan termasking (BC-32); NASABAH melihat nomor rekeningnya sendiri secara utuh |
| BC-41 | Master data (jenis usaha ke MCC menurut ISO 18245, kota/kabupaten ke label QRIS, tarif MDR per skala usaha, dan batas nominal transaksi) diisi lewat seed saat deploy dan hanya diubah lewat migrasi. Setiap tarif punya tanggal mulai berlaku, sehingga estimasi MDR memakai tarif yang berlaku pada tanggal transaksi. Antarmuka pengelolaan master data di luar cakupan |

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
