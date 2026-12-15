# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project

`be-wondr-merchant` — backend API for the wondr Merchant capstone (onboarding, merchants, payments/QRIS, POS, notifications). Node 22+ ESM, Express 5, raw `oracledb` (thin mode), Redis, Cloudflare R2 (S3-compatible). Code comments and log messages are in Indonesian — match that when editing.

## Read these first (source of truth — don't restate, follow)

| For… | See |
|---|---|
| Module layout, request flow, mapper/masking rules | `src/modules/README.md` |
| API contract, envelope/enum/error-code definitions, how to write endpoints | `docs/openapi.yaml` + `docs/openapi/README.md` (`schemas.yaml` = SSOT for envelope/enums) |
| Milestones, locked decisions, data model, team tracks, cross-dev interfaces | `docs/IMPLEMENTATION_PLAN.md` |
| Test layers, risk→test map, conventions, CI gates | `docs/TESTING_STRATEGY.md` |

The OpenAPI contract is the single source of truth; `src/constants/enums.js` and `error-codes.js` follow it. One fact, one home — refer, never duplicate (enums, error codes, envelope).

## Commands

```bash
npm run dev            # watch mode, loads .env if present
npm start              # production start
npm test               # node:test runner, tests/**/*.test.js
npm run test:coverage  # same, with c8 coverage
npm run lint           # eslint

# single test file / single test by name
node --test tests/unit/auth.test.js
node --test --test-name-pattern="register" tests/unit/auth.test.js

npm run migrate        # apply pending migrations (up)
npm run migrate:down   # rollback last migration only
npm run migrate:status # list applied migrations

npm run lint:api       # redocly lint docs/openapi.yaml
npm run bundle:api     # regenerate docs/openapi.bundled.yaml (generated — never edit by hand)
npm run mock:api       # prism mock server on :4010
```

## Runtime notes not covered in the docs above

- **Env secrets** (`src/config/env.js`) are optional in dev/test so the app runs with zero setup, but **required in production** — startup fail-fasts if any are missing when `NODE_ENV=production`. See `.env.example`.
- **Resilient startup** (`src/server.js`) — Oracle/Redis init failures are caught and logged; the server still listens and `/health` reports infra as `down`. Don't make startup hard-fail on infra.
- **Oracle** (`src/lib/oracle.js`) — thin mode + `OUT_FORMAT_OBJECT`, so result columns come back **UPPERCASE** (`res.rows[0].NAME`). Use `query()` for autocommit DML/SELECT; wrap multi-statement writes in `withTransaction(async (conn) => …)` (commits on success, rolls back on throw).
- **Migrations** — `.sql` files named `<YYYYMMDDHHMMSS>__<name>.sql` with `-- migrate:up` / `-- migrate:down` sections (statements split on `;`, `--` lines ignored; a PL/SQL block starting with `BEGIN`/`DECLARE` must end with a line containing only `/` and runs whole), applied in filename sort order, tracked in the `schema_migrations` ledger.
- **Email** (`src/lib/mailer.js`) goes through the Brevo HTTP API when `BREVO_API_KEY` + `MAIL_FROM_EMAIL` are set; tests always use the in-memory outbox (`takeMails`). Callers send fire-and-forget after commit.
- **`req.rawBody`** is stashed by `express.json` so QRIS webhook HMAC can be verified against the raw payload — don't remove it. `app.set('trust proxy', 1)` is set so rate-limiting sees the real client IP. `req.id` is the correlation ID echoed in error responses and `X-Request-Id`.
