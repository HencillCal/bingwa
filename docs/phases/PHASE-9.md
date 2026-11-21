# Phase 9 — workers and notifications

## Initial implementation slice

Phase 9 introduces a durable `backgroundJobs` schema for independent payment-reconciliation, fulfilment, notification, and order-review work. Each job has a dedupe key, serialized payload, attempt limit, availability time, lock lease, lock token, and structured error fields. A unique `(kind, dedupeKey)` invariant prevents duplicate job creation.

The worker foundation includes an injected-store runner and deterministic in-memory store for safe tests. Workers claim one queued job with a lock token, release expired leases, require the lock token to complete/fail a job, classify structured/transient/ambiguous errors, apply bounded exponential backoff, and end work as `SUCCEEDED`, `FAILED`, or `MANUAL_REVIEW`. Notification handling uses a development-only idempotent sink and does not claim SMS/email delivery.

The durable database adapter now implements the same `JobStore` contract. Enqueue persists JSON payloads and recovers unique-key races. Claim runs transactionally, conditionally changes `QUEUED` to `RUNNING`, increments attempts, and assigns a lease token. Completion and failure require the matching token; expired leases return to `QUEUED`. `WorkerScheduler` provides non-overlapping `tick`, `start`, and `stop` execution. Phase 9 handler composition routes payment reconciliation, fulfilment status reconciliation, order review, and notifications independently. Payment reconciliation delegates to stale Daraja-payment handling; fulfilment reconciliation checks stored provider status and escalates unknown/ambiguous results to manual review.

The application server now supports an opt-in scheduler process through `WORKER_SCHEDULER_ENABLED=true` and `WORKER_SCHEDULER_INTERVAL_MS`. It starts after the listener is ready and stops on SIGTERM/SIGINT. The notification outbox uses durable `NOTIFICATION` jobs with development-only idempotent handling; it does not claim SMS/email delivery. Order-review jobs now transition a referenced order to `MANUAL_REVIEW` through a server-side database update.

No Redis/BullMQ dependency was added because the durable MySQL-backed queue is sufficient for the current deployment. No external notification provider was activated; production scheduler enablement remains an explicit deployment decision.

## Validation evidence

- Pre-Phase 9 gate: `pnpm check && pnpm test` passed with 8 files and 29 tests; `/api/health` returned `{"status":"ok"}`; `/manus-routes.json` returned the current route manifest; checkpoint was `ca01bf8`.
- Additive migration `0008_past_orphan.sql` created `backgroundJobs`; `pnpm db:migrate` passed.
- Final `pnpm check` passed.
- Final `pnpm test` passed: 9 files, 34 tests. Worker tests cover job deduplication, notification idempotency, lock exclusivity, expired-lease release, exponential backoff, bounded retry, ambiguous/manual-review escalation, independent handler routing, and scheduler execution.
- `pnpm build` passed. Existing informational warnings remain: the platform config script is not bundled as a module, and the Vite bundle exceeds the advisory chunk-size threshold.
- Runtime validation passed: `GET /api/health` returned HTTP 200 and `/manus-routes.json` returned HTTP 200 with the current page route set.
- Read-only database inspection confirmed all 14 `backgroundJobs` columns and the `background_jobs_kind_dedupe_unique` invariant exist. The table contains zero rows because tests use injected in-memory stores and no fake jobs were written to the shared database.
- `git diff --check` passed.

## Deferred scope

External SMS/email provider credentials and delivery activation remain deferred until explicitly authorized. Redis/BullMQ remains optional. Accounting, settlements, refunds, rate limiting, audit expansion, and production readiness remain later phases.

The post-phase security and performance review is recorded in `docs/PHASE-9-AUDIT.md`. The Phase 10 accounting and settlements transition plan is recorded in `docs/PHASE-10-TRANSITION.md`; it does not open Phase 10.
