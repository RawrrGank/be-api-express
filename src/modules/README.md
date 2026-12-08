# Konvensi modul

Satu folder per kelompok endpoint (tag) di `docs/openapi.yaml`. Contoh lengkap: `auth/`.

```
modules/auth/
├── auth.routes.js       # path + middleware (rate limit, auth/role, validate) -> controller
├── auth.controller.js   # ambil req.validated, panggil service, balas ok/created/noContent/paged (src/utils/response.js)
├── auth.service.js      # logika bisnis, transisi status, transaksi; lempar AppError
├── auth.repository.js   # akses data (Oracle), tanpa aturan bisnis
├── auth.schema.js       # skema zod request (body/query/params), field camelCase
└── auth.mapper.js       # baris DB -> bentuk respons sesuai kontrak (masking di sini)
```

Alur request: `routes → validate → controller → service → repository`, lalu hasilnya dibentuk
`mapper` dan dikirim controller.

Aturan:

- Controller tidak menyentuh repository; repository tidak melempar `AppError` bisnis.
- Express 5 meneruskan error dari handler `async` ke `error-handler`; tidak perlu `try/catch`.
- Jangan kirim objek repository langsung ke klien; selalu lewat mapper (hindari bocor `passwordHash`, NIK utuh, dll.).
- Data selalu difilter `merchant_id` milik pengguna; data merchant lain dibalas 404.
- Kode galat diambil dari `src/constants/error-codes.js`, enum dari `src/constants/enums.js`.
- Respons sukses `{ data }` / `{ data, meta }` hanya lewat helper `response.js`; galat cukup `throw AppError`
  (error-handler membentuk `{ error: { code, message, details?, requestId } }`). Jangan menyusun JSON galat di controller.

Membuat modul baru:

1. Buat folder `modules/<nama>/` dengan file seperti di atas (mapper opsional bila respons sederhana).
2. Daftarkan router di `src/routes/index.js`, mis. `router.use('/categories', categoryRoutes)`.
