# Phase 9 security and performance audit

## Scope

This audit covers `server/workers.ts`, durable job operations in `server/db.ts`, scheduler startup in `server/_core/index.ts`, the Phase 9 `backgroundJobs` schema, and production dependency exposure relevant to the worker deployment. It is read-only: no validation jobs or notifications were written to the shared database.

## Security results

### Passed checks

- No secret-like literals were found in the Phase 9 worker, database, server-entrypoint, or `.env.example` scan.
- No `eval`, `new Function`, raw `sql` template, or direct dynamic SQL execution was found in the Phase 9 implementation scan.
- Scheduler startup is disabled by default and requires `WORKER_SCHEDULER_ENABLED=true`.
- Scheduler lifecycle is bounded to the server lifecycle and stops on SIGTERM/SIGINT.
- Job deduplication is enforced by the database `(kind, dedupeKey)` unique index.
- Job completion/failure requires the current lock token; expired leases are reclaimed.
- Payment and fulfilment reconciliation are independent handlers; ambiguous provider outcomes are not resubmitted automatically and are escalated to manual review.
- Manual-review order transitions resolve the public order reference server-side; no browser-supplied status is trusted.
- Notification handling remains a development sink and does not claim SMS/email delivery.
- Full integration suite passed: 9 files, 34 tests.

### Release blockers and hardening actions

`pnpm audit --prod --audit-level high` failed with **96 vulnerabilities: 14 low, 54 moderate, 26 high, and 2 critical**. Representative affected paths reported by the audit include:

- `fast-xml-parser` 5.2.5 through `@aws-sdk/client-s3`; patched version reported by the audit is >=5.3.5.
- `proxy-addr` through Express; the audit reports patched version >=2.0.8.
- `body-parser` through Express; the audit reports patched version >=1.20.9.
- Direct `zod` 4.1.12; the audit reports patched version >=4.6.6.
- Additional transitive findings include `dompurify`, tRPC, and related frontend/build dependencies.

These findings were not auto-fixed because dependency upgrades can change the initialized application and require their own test/build review. They are a production-release blocker until triaged, upgraded or explicitly risk-accepted.

The job payload is serialized into a `TEXT` column without an explicit application byte limit or per-kind schema in the current implementation. Add bounded payload validation and reject oversized or malformed job payloads before enabling high-volume production scheduling. Add operational metrics for queue depth, age, retry counts, lock expiry, and manual-review rate before enabling the scheduler in production.

## Performance benchmark

Deterministic in-memory benchmark; no shared database writes:

| Jobs | Enqueue time | Process time | Processing throughput | Remaining |
| ---: | ---: | ---: | ---: | ---: |
| 1,000 | 5.57 ms | 10.17 ms | 98,315 jobs/s | 0 |
| 5,000 | 66.18 ms | 85.92 ms | 58,192 jobs/s | 0 |
| 10,000 | 288.75 ms | 342.32 ms | 29,213 jobs/s | 0 |

The drop is expected from the in-memory fixture's linear array claim scan and is not a production database throughput claim. The durable store has database indexes for `(kind, dedupeKey)` and ordered queued claims, but production load testing against an isolated database is still required. The benchmark validates completion, idempotent handling, and no stranded jobs rather than a service-level performance target.

## Current Phase 9 evidence

- `pnpm check`: passed.
- `pnpm test`: passed — 9 files, 34 tests.
- `pnpm build`: passed with existing informational platform-config and bundle-size warnings.
- `pnpm db:migrate`: passed.
- `/api/health`: HTTP 200.
- `/manus-routes.json`: HTTP 200.
- Shared `backgroundJobs` table remained empty after testing.
- Reusable skill validation passed.

## Phase 10 transition recommendation

Phase 9 functionality is complete, but production activation should wait for dependency remediation and payload/observability hardening. Phase 10 can proceed only as an explicitly approved new phase and must implement money invariants before adding payout behavior.
