# Phase 28 — Token Wallet 2.0 foundation (Bingwa 2.0, Phase 1)

**Branch:** `phase-28-token-ledger` · **PR:** (see PR body) · **Date:** 2026-12-10
**Scope:** Bingwa 2.0 directive §2/§3 (Token Wallet 2.0 + M-Pesa engine), Phase 1 only —
the foundation the rest of the roadmap builds on. No Phase 2–7 work is in this PR.

## What changed and why

The Bingwa 2.0 audit found the money path sound (server prices, exact
amount/phone/receipt verification, atomic credit, duplicate-callback
no-ops) but the token accounting underneath it unsafe:

1. **No ledger.** Credits left no record — only a mutable `balance`
   integer that gets overwritten. A token could never be audited.
2. **A real race.** Job claiming checked the balance but never held a
   token, so two concurrent claims with one token left both executed
   and one delivery went unpaid.
3. **No buy idempotency.** A double-tap or a retried request created a
   second purchase and a second STK push — consistent with the "2
   prompts" report of 2026-12-10.
4. **Callbacks parsed and discarded.** The 2026-12-10 live failure
   could not be re-examined because the callback evidence was gone.
5. **Receipt not unique.** `ussdPurchases.receipt` had no unique
   constraint, so receipt-based reconciliation had no DB guarantee.

This phase fixes exactly those five, and nothing else:

- **Immutable token ledger** (`tokenLedgerEntries`): every token
  movement is one append-only row. There is no update or delete code
  path for the table anywhere in the server.
- **Atomic reservations** (`tokenReservations`): a claimed job holds
  its token; the second claim with one token left is refused and the
  attempt stays PENDING.
- **Buy idempotency**: one UUID per buy tap, replayed server-side, with
  a unique index as backstop.
- **Raw STK callback retention** (`stkCallbacks`): the body is stored
  before parsing, best-effort, and never fails the callback.
- **Receipt uniqueness**: unique index on `ussdPurchases.receipt`.
- **Wallet statement**: a read-only, paginated ledger view for the
  seller, shown on the Subscription page.

Plan prices are unchanged. Gating is unchanged. The executor is
unchanged (the reservation is server-side). No admin procedures were
added in Phase 1.

## Ledger arithmetic (the contract)

`balanceAfter` is the TOTAL token balance (available + reserved) after
the entry; `reservedAfter` is the reserved part, so spendable tokens
are `balanceAfter - reservedAfter`. `tokens` is the signed movement,
never 0:

| Kind | `tokens` | Effect |
|---|---|---|
| `CREDIT` | +N | tokens enter the wallet (verified purchase) |
| `DEBIT` | −N | tokens leave the wallet (delivery with no reservation) |
| `RESERVE` | +N | N tokens move available → reserved (a claim) |
| `RELEASE` | −N | N tokens move reserved → available (failed/unknown execution) |
| `SETTLEMENT` | −N | a reserved token is consumed by a delivery |
| `ADJUSTMENT` | ±N | future admin adjustment (not used in Phase 1) |

`appendTokenLedgerEntry` computes `balanceAfter`/`reservedAfter` from
the previous row for the same storefront — never from caller input —
and refuses any entry that would make the balance negative or reserve
more than the balance holds. `idempotencyKey` is globally unique
(`purchase:<id>`, `reserve:<attemptKey>`, `settle:<attemptKey>`,
`release:<attemptKey>`, `debit:<attemptKey>`, `opening:<storefrontId>`),
so a retried write replays the original row instead of posting twice
(same pattern as `server/ledger.ts`).

Time-plan purchases write **no** ledger row: they grant 0 tokens and
their history already lives in `ussdSubscriptions`. Only token
movements are ledger rows.

## Reservations (the race fix)

- `claimNextDeviceJobWithDb` calls `reserveTokensForAttempt` inside
  the claim transaction, **only** when the seller's access reason is
  `TOKENS_AVAILABLE`. A job covered by an active time subscription
  never reserves (its settlement is `chargedVia: SUBSCRIPTION`).
- The reservation reads the balance row with a row lock
  (`.for("update")`), so two concurrent claims for the same shop
  serialize: the second re-reads the reservation total after the first
  commits instead of racing on a stale snapshot.
- If the reservation fails, the claim transaction throws and rolls
  back — the attempt stays PENDING — and the caller reports
  `SUBSCRIPTION_REQUIRED`.
- `reportDeviceJob` settles the reservation on `DELIVERED` and
  releases it on `FAILED`/`UNKNOWN`, so a seller is never charged for
  a delivery that did not happen. A failed execution that will retry
  releases its token; the retry is a new attempt with its own
  reservation when claimed.
- `debitUssdTokenForAttemptWithDb` is reservation-aware: a `SETTLED`
  reservation means the SETTLEMENT row already recorded the
  consumption, so no second ledger row is posted; a still-`HELD`
  reservation is settled inside the debit transaction; no reservation
  at all (a job claimed before Phase 28, or a subscription that
  expired between claim and delivery) posts a plain `DEBIT` row.
- The debit also row-locks the balance row now, so two concurrent
  deliveries for different attempts cannot debit the same last token.
- Settle/release append the ledger row **before** flipping the
  reservation status: if the process dies between the two, the next
  settle/release call replays the same ledger row (same idempotency
  key) and completes the flip, instead of leaving a settled
  reservation with no record.
- Reservation lease: `expiresAt` = claim time + 10 minutes (the same
  window the stale-payment sweep uses). Phase 1 never releases a
  reservation on a timer — that is the Phase 2 recovery job.
- Attempts already `PROCESSING` when Phase 1 ships have no
  reservation and are never retroactively reserved (per §J.5). The
  Phase 2 job will release/expire them.

## Buy idempotency

- The client generates one UUID per buy tap (`crypto.randomUUID()`),
  keeps it while the M-Pesa prompt is outstanding, and reuses it when
  retrying the same plan+phone after a failed send. The server
  generates a key when the client sends none, so old clients keep
  working.
- `buyUssdPlanWithDb` looks the key up before inserting and returns
  the original purchase on a repeat — no second STK push. A concurrent
  double-tap that races past the lookup hits the unique index on
  `(storefrontId, idempotencyKey)` and replays the first purchase.
- A replayed `PENDING` purchase resumes the status poll (the client
  no longer requires a checkout id to start polling, since a replay
  can arrive before the first call stored one).

## Callback handling

- `POST /api/daraja/callback` inserts the raw body into `stkCallbacks`
  **before** parsing. Best-effort: a logging failure is swallowed, so
  it can never fail the callback (same pattern as version reporting).
- Two callbacks for the same purchase can race past the `DUPLICATE`
  gate (both read `PENDING` before either commits). The unique receipt
  index and the ledger CREDIT key stop the second one inside the
  transaction; the code then re-reads and returns `DUPLICATE` instead
  of erroring the callback.

## Migration 0025 (hand-written — read this)

`drizzle/0025_token_ledger_reservations.sql` creates
`tokenLedgerEntries`, `tokenReservations`, `stkCallbacks`, adds
`ussdPurchases.idempotencyKey` (+ unique index on
`(storefrontId, idempotencyKey)`) and a unique index on
`ussdPurchases.receipt`. It follows the exact style of migrations
0016–0024 (`--> statement-breakpoint` separators).

It was written by hand because `drizzle-kit generate` cannot be
trusted until the journal is reconciled (below). `drizzle/schema.ts`
was updated by hand to match it.

**Deploy pre-check (receipt index):** confirm no two PAID purchases
share a non-null receipt, or the index creation fails:

```sql
SELECT receipt, COUNT(*) AS n FROM ussdPurchases
WHERE receipt IS NOT NULL GROUP BY receipt HAVING n > 1;
```

## Journal reconciliation (§H.1) — status: NOT done in this PR

The Drizzle journal (`drizzle/meta/_journal.json` on `main`) still
ends at `0015`, and `__drizzle_migrations` does not record 0016–0024.
This PR deliberately does **not** hand-write the journal: H.1
requires diff evidence first, and the live side of that diff was not
available to this implementation (no live-DB access from the mirror).

**Mirror-side evidence gathered for this PR (verified 2026-12-10):**

- The remote journal at `main` head `c34e0ee` was read: entries
  `0000`–`0015`, dialect `mysql`, version 7.
- The local mirror has no `drizzle/meta/` directory at all.
- Every table created and every column added by migrations
  0016–0024 was cross-checked against `drizzle/schema.ts`:
  0016 (`offerSchedules`, `offerSignatures`, `signatureSteps`), 0017
  (`ussdPurchases`, `ussdSubscriptions`, `ussdTokenBalances`,
  `ussdTokenDebits`), 0018 (`customers`, `scheduledSales`), 0019
  (`bulkSmsCampaigns`, `bulkSmsRecipients`), 0020 (`sellerSettings`
  + `deviceLinks.permissionState*`), 0021
  (`storefronts.automationPaused*`), 0022 (`sellerAutoSms`), 0023
  (`deviceLinks.appVersion*`), 0024 (`accountVerificationCodes`,
  `passkeyCredentials`, `passkeyChallenges` +
  `deviceLinks.tokenCiphertext/revokedAt`) — **all present, nothing
  missing**. So `schema.ts` is a faithful record of what 0016–0024
  applied; the gap is purely the journal bookkeeping.

**Deploy-time reconciliation (must run before migration 0025 is
applied):**

1. Snapshot live TiDB: table list + `SHOW CREATE TABLE` checksums,
   and `SELECT * FROM __drizzle_migrations ORDER BY id`.
2. On a staging copy of the live DB, run `drizzle-kit generate` and
   diff the generated journal/snapshot against the applied 0016–0024
   SQL files; hand-check the `alternativeOfferId` self-FK from 0016,
   which lives in migration SQL only.
3. Only after the diff proves the live schema already matches
   0016–0024, insert the missing journal entries (tags
   `0016_noble_import_export` … `0024_device_security_admin`) and the
   matching `__drizzle_migrations` rows (hash = the migration file's
   SHA-256 as drizzle-kit records it).
4. Verify with a no-op `drizzle-kit migrate` on staging (nothing to
   apply), then on production.
5. Only then apply 0025 by raw SQL, run the backfill below, and
   deploy this build.

Until step 4 passes, `drizzle-kit migrate` must not be run against
production for 0025 — it would try to apply 0016–0024 again.

## Backfill (one-off script, not a migration)

`scripts/backfill-token-ledger.mjs` writes the opening CREDIT row for
every storefront whose stored balance is non-zero. It reconciles
exactly — expected balance = PAID TOKENS purchases − token debits —
and **blocks** (non-zero exit, no writes for that storefront) on any
mismatch. Never adjust a live balance to fit the ledger.

Deploy order:

```bash
cd ~/bingwa
# 1. Journal reconciliation above, then apply 0025 by raw SQL.
# 2. Dry run first:
node scripts/backfill-token-ledger.mjs
# 3. If it reports 0 blocked, write the opening rows:
node scripts/backfill-token-ledger.mjs --apply
# 4. Deploy this build and restart the service.
```

Re-running the script is safe: storefronts with an opening row are
skipped. A storefront with balance 0 gets no row (ledger entries
never move zero tokens).

**Why the backfill is a hard prerequisite:** the ledger computes
`balanceAfter` from its own history. A storefront whose balance
predates the ledger has no history, so a reservation or debit for it
is refused by the ledger's guards (fail-closed: the claim reports
`SUBSCRIPTION_REQUIRED`, the debit logs and leaves the order
delivered but the token unspent) rather than recorded against a
balance the ledger cannot see. The backfill is what makes the
ledger complete.

## Files

Created:

- `drizzle/0025_token_ledger_reservations.sql` — migration (hand-written, see above).
- `server/tokenLedger.ts` — `appendTokenLedgerEntry`,
  `reserveTokensForAttempt`, `settleReservation`,
  `releaseReservation`, `getTokenAvailability`,
  `getWalletStatementWithDb`, `recordStkCallbackRawWithDb`,
  `extractStkCallbackIds`.
- `server/tokenLedger.test.ts` — 14 tests (ledger invariants,
  reservation race, settle/release, statement, raw-callback
  round-trip).
- `scripts/backfill-token-ledger.mjs` — one-off opening-balance
  backfill (dry-run default, `--apply` to write).
- `docs/phases/PHASE-28-TOKEN-LEDGER.md` — this file.

Changed:

- `drizzle/schema.ts` — `tokenLedgerEntries`, `tokenReservations`,
  `stkCallbacks`; `ussdPurchases.idempotencyKey` + the two unique
  indexes; `$inferSelect` types.
- `server/db.ts` — buy idempotency (+ unique-index replay);
  ledger CREDIT on verified token success (+ concurrent-callback
  duplicate handling); ledger DEBIT/SETTLEMENT on delivery (+
  balance-row lock); reservation at claim time (+ rollback to
  `SUBSCRIPTION_REQUIRED`); settle on DELIVERED, release on
  FAILED/UNKNOWN; `reservedTokens`/`availableTokens` in the
  subscription status; `getWalletStatement` and
  `recordStkCallbackRaw` wrappers.
- `shared/ussdPlans.ts` — `availableTokens(balance, reserved)`
  helper only. No price changes.
- `server/routers.ts` — `seller.subscription.buy` accepts an
  optional `idempotencyKey` (UUID); new read-only
  `seller.subscription.walletStatement` query. No new admin
  procedures.
- `server/_core/index.ts` — `POST /api/daraja/callback` stores the
  raw body before parsing (best-effort).
- `server/daraja.test.ts` — stored-raw-payload round-trip test.
- `server/subscription.test.ts` — double-buy (sequential + racing),
  server-generated key, ledger CREDIT/DEBIT assertions, status
  reserved/available assertions; the fake gained `.for()` support,
  lazy Phase 28 tables, and the purchase idempotency unique guard.
- `server/subscription.router.test.ts` — key passthrough, malformed
  key rejection, walletStatement exposure.
- `client/src/pages/SellerSubscription.tsx` — UUID per buy tap
  (reused on retry of the same plan+phone), poll starts on any
  PENDING buy, reserved vs available display, "Wallet history"
  section from `walletStatement` (20 per page, "Show more").
- `docs/PHASE_ROADMAP.md`, `TODO.md` — Phase 28 entries.

Not touched (per §J.4): `server/fulfillment.ts`,
`server/accounting.ts` / `server/ledger.ts` (the Phase 10 commission
ledger stays dormant — the token ledger is separate),
`android-executor/**`, `shared/ussdPlans.ts` prices,
`server/workers.ts`, any admin UI.

## Test evidence (2026-12-10, local mirror)

- Baseline before changes: **303 passed / 33 files**.
- After changes: **324 passed / 34 files** — 21 new tests, 0
  regressions:
  - `server/tokenLedger.test.ts`: 14 new — ledger chaining,
    double-append replay (sequential + racing), idempotency
    mismatch, zero/negative guards, concurrent double-claim with
    balance 1 → one reservation, same-attempt replay, insufficient
    balance refusal, release restores availability, settlement
    consumes the reservation, missing-reservation no-ops,
    `availableTokens`, statement pagination, raw-callback store +
    re-parse.
  - `server/subscription.test.ts`: +3 — double-buy same key → one
    purchase + one STK call; racing double-buy → one purchase +
    one STK call; buy without a key → server-generated UUID.
    (Plus ledger CREDIT/DEBIT and status assertions added to
    existing tests.)
  - `server/daraja.test.ts`: +1 — stored raw callback re-parses
    identically.
  - `server/subscription.router.test.ts`: +3 — key passthrough,
    malformed key rejected, walletStatement exposed.
- `tsc --noEmit`: clean.
- Production build: Vite built in 8.92s; server bundle 376.0kb
  (SHA-256 `47f9bcc859d4c2fb76cb4017e1fa0ec8e59640a1009d9c7d92ceaca63c396625`),
  contains `tokenLedgerEntries` / `reserveTokensForAttempt` /
  `stkCallbacks`; client bundle contains "Wallet history".
- Backfill script: `node --check` clean (not run against live — see
  below).

## Live checks still outstanding (not done in this PR)

- Journal reconciliation (§H.1 steps 1–4) on staging, then
  production — see above.
- Migration 0025 applied to live TiDB by raw SQL (after the
  reconciliation), receipt-duplicate pre-check first.
- Backfill dry run → 0 blocked → `--apply` (see above).
- Deploy + restart, then: sandbox STK buy → exactly one CREDIT row
  and the wallet statement shows it; double-tap buy → one charge;
  duplicate callback → no-op; a claimed job with one token left →
  second claim refused.
- A real production STK buy crediting exactly once end-to-end (the
  first live KES 30 payment is still uncredited from 2026-12-10,
  pending Osijo confirming PIN entry / the M-Pesa receipt code).
- Stuck `PROCESSING` attempts: reservation release is the Phase 2
  recovery job, not this phase — noted, not built.

## Decisions recorded

- The ledger is separate from the dormant Phase 10 commission ledger
  (`server/ledger.ts`): different money, different rules. Do not merge
  them.
- Fail-closed everywhere a ledger write cannot be proven: a missing
  opening balance refuses the reservation/debit instead of inventing
  history.
- The row lock (`.for("update")`) is the concurrency mechanism, not
  application-level retries: the database serializes the claims.
- `availableTokens` lives in `shared/ussdPlans.ts` so the same
  arithmetic is available to any future client display; the server
  remains the authority.
