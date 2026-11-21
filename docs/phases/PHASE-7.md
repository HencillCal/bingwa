# Phase 7 — M-Pesa Daraja sandbox integration

## Delivered

Phase 7 adds an environment-gated Safaricom Daraja sandbox adapter for OAuth client-credentials and STK Push initiation. Credentials are read at runtime from `DARAJA_*` environment variables, are never committed or logged, and production mode is rejected unless explicitly enabled by configuration. When sandbox credentials are absent, the checkout remains truthful and returns a not-configured state instead of pretending to send an STK prompt.

STK initiation uses the authoritative order total and stored normalized paying phone from the database. Browser-supplied amount, phone, order status, or payment result values are not accepted. The server creates the Daraja password and request payload, and a successful initiation remains `PENDING`; initiation is never treated as payment success and no M-Pesa PIN is collected.

The callback endpoint is `POST /api/daraja/callback`. It parses only the required Daraja result and metadata fields, verifies the checkout request against the stored payment, and checks result code, receipt, amount, and payer phone before transitioning payment to `SUCCESS` and the order to `PAID`. A failed callback transitions the payment to `FAILED` without claiming fulfilment. Terminal callbacks are idempotent. Incomplete or mismatched success metadata transitions the payment/order to reconciliation/manual review rather than paid. Fulfilment remains a separate deferred state.

A stale-payment reconciliation service moves old `PENDING` Daraja transactions to `UNKNOWN` and their orders to `MANUAL_REVIEW`; it is exposed through an injected database boundary for safe testing and can be called by a later authorized worker/reconciliation phase.

## Validation evidence

- `pnpm check` passed in the final validation run.
- Focused Daraja tests passed: 6 tests covering payload construction, OAuth/STK fetch behavior, callback parsing, successful transition, duplicate callback no-op, incomplete success/manual review, and stale timeout reconciliation.
- `pnpm test` passed in the final validation run: 7 files, 26 tests.
- `pnpm build` passed in the final validation run. Informational warnings remain: the platform config script is not bundled as a module, and the Vite bundle exceeds the advisory chunk-size threshold.
- The managed database contains the seeded test storefront catalogue for `samirdatasolutions`: Daily 1 GB Data at KES 99, Weekly 200 Minutes at KES 179, and Daily SMS 100 at KES 20; all offers are available. No test payment/order rows were inserted by validation.
- Local HTTP validation passed: `GET /api/health` returned `200` with `{"status":"ok"}`; malformed JSON callback returned `400` JSON `Invalid JSON callback`; structurally invalid callback returned `400` JSON `Invalid Daraja callback`; `/manus-routes.json` returned the complete current page route set.

## Deferred to later phases

Phase 8 owns fulfilment-provider adapters and a mock supplier. Background workers, callback retry scheduling, customer notifications, reconciliation operations, accounting, commissions, settlements, refunds, production Daraja authorization, rate limiting, and broader release hardening remain deferred. The sandbox adapter must not be presented as production payment readiness.
