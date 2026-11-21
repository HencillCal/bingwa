# Phase 8 — fulfilment adapters

## Delivered

Phase 8 adds a provider-neutral fulfilment contract and a deterministic development-only mock provider. The contract declares product capabilities, recipient requirements, status lookup support, and supplier-reference support. The mock provider supports Data, Minutes, and SMS only, returns clearly labelled mock provider/supplier references, is idempotent by attempt key, and does not call a live supplier.

Fulfilment dispatch is server-side and requires both an order in `PAID` state and a successful payment transaction. It resolves the order item snapshot and owning storefront before dispatch, stores tenant-scoped fulfilment attempts, and never exposes sequential IDs in the public router contract. A unique `(orderId, attemptKey)` invariant makes a repeated dispatch return the original attempt instead of delivering twice. Provider references are also unique.

Provider outcomes are normalized to `ACCEPTED`, `DELIVERED`, `FAILED`, `PENDING`, or `UNKNOWN`. Delivered outcomes move the order to `FULFILLED` with fulfilment `SUCCESS`; failed outcomes move it to `FAILED`; pending/accepted outcomes remain processing/submitted; unknown outcomes move the order to `MANUAL_REVIEW` with fulfilment `UNKNOWN`. Unsupported capabilities are rejected explicitly. Provider errors are classified into bounded retryable transient errors or terminal provider errors. Stored provider references can be looked up within the owning public order reference.

The protected admin fulfilment procedures are `admin.fulfillment.dispatch` and `admin.fulfillment.lookup`. Real supplier adapters, credentials, inventory assertions, background retry workers, notifications, and asynchronous reconciliation remain deferred.

## Validation evidence

- Pre-Phase 8 gate: `pnpm check && pnpm test` passed with 7 files and 26 tests; `/api/health` returned `{"status":"ok"}`; `/manus-routes.json` returned the current route manifest; the worktree was clean at checkpoint `a633cca`.
- Additive migration `0007_small_retro_girl.sql` created `fulfillmentAttempts` with attempt-key and provider-reference uniqueness; `pnpm db:migrate` passed.
- Final `pnpm check` passed.
- Final `pnpm test` passed: 8 files, 29 tests. New tests cover mock capabilities, duplicate dispatch, verified-payment gating, unsupported capability rejection, transient/terminal error classification, and unknown provider-reference lookup.
- `pnpm build` passed. Existing informational warnings remain: the platform config script is not bundled as a module, and the Vite bundle exceeds the advisory chunk-size threshold.
- Runtime validation passed: `GET /api/health` returned HTTP 200; `/manus-routes.json` returned HTTP 200 with the complete current page route set.
- Read-only database inspection confirmed the `fulfillmentAttempts` table and all 14 columns exist. It contains zero rows because tests use injected in-memory boundaries and no fake fulfilment was written to the shared database.
- `git diff --check` passed.

## Deferred to later phases

Phase 9 owns background workers, locking, backoff execution, notifications, reconciliation jobs, and structured operational error handling. Real supplier/provider adapters require verified supplier capabilities, credentials, commercial authorization, and package mappings before implementation. Accounting, settlements, refunds, rate limiting, audit expansion, and production readiness remain later work.
