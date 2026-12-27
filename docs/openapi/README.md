# Struktur kontrak OpenAPI

Kontrak di [`docs/openapi.yaml`](../openapi.yaml) (OpenAPI 3.1). **Semua endpoint ditulis inline**
di file itu (dikelompokkan per tag). Hanya **kamus bersama** yang dipisah ke `components/`.
Lint: `npm run lint:api` (Redocly). Mock: `npm run mock:api` (Prism, port 4010).

```
docs/
├── openapi.yaml                 # info + kebijakan + servers + tags + security + SEMUA endpoint (paths)
└── openapi/
    └── components/
        ├── schemas.yaml         # envelope + enum + ErrorCode (SUMBER KEBENARAN)
        ├── parameters.yaml      # paginasi & filter umum
        ├── responses.yaml       # respons galat standar (400–503), bentuk { error: {...} }
        └── headers.yaml         # X-Request-Id, Location, Retry-After, dll.
```

## Navigasi cepat
| Ingin tahu… | Buka |
|---|---|
| Gambaran besar + daftar endpoint | `openapi.yaml` (bagian `paths:`) |
| Bentuk error / enum status / kode galat | `components/schemas.yaml` |
| Parameter paginasi/filter | `components/parameters.yaml` |
| Bentuk respons 401/404/409/… | `components/responses.yaml` |

> Untuk **membaca** kontrak secara nyaman (bukan YAML mentah): `npx @redocly/cli@2 preview-docs docs/openapi.yaml`
> (HTML interaktif).

## Publikasi ke Apidog
Apidog tidak bisa membaca `$ref` ke file eksternal (`./openapi/components/...`) dan akan gagal dengan
`TypeError: n.readFile is not a function`. Jangan impor `openapi.yaml` langsung; impor file gabungannya:

```bash
npm run bundle:api   # → docs/openapi.bundled.yaml (satu file, semua $ref internal)
```

`openapi.bundled.yaml` adalah hasil generate: jangan diedit manual. Ubah `openapi.yaml`/`components/`, lalu bundle ulang.
Linter Apidog (Spectral `spectral:oas`) juga mewajibkan: `description` di setiap operasi dan parameter,
`contact.url`, `license.url`, dan daftar `tags` urut alfabetis.

## Aturan menulis endpoint (selaras `src/modules/README.md`)
- Tulis operasi di `openapi.yaml` pada `paths:`, **di bawah komentar grup tag** yang sesuai. Setiap parameter inline WAJIB punya `description`.
- Tag baru disisipkan ke daftar `tags` sesuai urutan alfabetis.
- Setiap operasi WAJIB: `operationId` unik, `summary`, `description`, `tags`, minimal satu respons sukses, dan respons galat relevan.
- Rujuk kamus bersama via `$ref: './openapi/components/schemas.yaml#/Nama'` (dari root) — JANGAN duplikasi enum/kode galat.
- Enum di `schemas.yaml` = acuan; `src/constants/enums.js` & `error-codes.js` mengikutinya.
- Spesialisasi `data` envelope: `allOf: [ {$ref: '.../SuccessEnvelope'}, { properties: { data: <Schema> } } ]`;
  daftar berpaginasi pakai `PaginatedEnvelope` dengan `data: { type: array, items: <Schema> }`.
- Setiap respons inline WAJIB header `X-Request-Id`; `201` juga `Location`. Galat validasi = `422`, JSON rusak = `400`.

## Status pembangunan (131 operation, lint bersih)
- [x] B0 — Fondasi (envelope, kode galat, enum, paginasi, securitySchemes, `/health`).
- [x] B1 — Auth, Onboarding, Merchant, Backoffice-verification.
- [x] B2 — QRIS, Payments, Webhook SNAP.
- [x] B3 — POS (feature, catalog, stock, cashier, orders).
- [x] B4 — Analytics, Notifications, Reference.
- [x] B5 — Simulasi rekening wondr (NASABAH, `/wondr/*`, `/backoffice/sim-accounts*`) & Cek rekening pra-registrasi (`POST /onboarding/bank-account/check`) & Settlement (`/settlements*` termasuk `/settlements/upcoming`, `/backoffice/settlements*`).

- [x] B6 — Multi-outlet & nasabah multi-rekening (M9, PRD v2.2 §3.15): `/outlets*` (daftar, detail, riwayat, rekening
      terpilih, perubahan + OTP email), `/analytics/by-outlet`, `/backoffice/nasabah*`, `/wondr/accounts*`; filter `outletId`
      (`parameters.yaml#/OutletIdParam`) dan `outlet { id, code, name }` di pembayaran/order/settlement/kasir; login kasir +
      `outletCode`. Endpoint lama yang digantikan ditandai `deprecated: true`.

- [x] B7 — Paket produk (M12, PRD v2.5 PRD-12): enum `ProductType`, `Product.productType`/`components[]`
      (`BundleComponent`, `BundleComponentInput`), `OrderItem.components[]` (`OrderItemComponent`), `bundleSales[]` +
      `productBreakdown[]` di `SalesReport`, `bundlesCopied`/`bundlesSkipped` di `CopyCatalogResult`, kode galat
      `PRODUCT_USED_IN_BUNDLE`. Semua aditif; kode backend menyusul.

- [x] B8 — Catatan per item (M14, PRD v2.8): `CartItemInput.note` (`maxLength: 40`) dan `OrderItem.note`. Aditif.

> `.redocly.lint-ignore.yaml` meng-grandfather 2 peringatan: `operation-4xx-response` pada `/health`
> (health check memang tak punya respons 4xx) dan `no-ambiguous-paths` pada `/outlets/changes/{changeId}`
> (segmen literal berbeda dengan `/outlets/{outletId}/history`, jadi routing tetap tak ambigu).

> Prism (`npm run mock:api`) melayani path **tanpa** prefix `/api/v1` (variabel server tidak di-resolve), mis.
> `http://localhost:4010/outlets`.
