# Phase 13 — Customers + Job Scheduler (Bingwa Auto port)

Built 2026-12-04 in the local mirror only. Ports the Bingwa Auto APK's
Customers screen (3,426 customers in the reference video, with search,
All/Active/Auto Off/Blacklisted filters and Sync Contacts) and its Job
Scheduler ("Schedule Future Sale": phone, name, offer, date/time, notes)
into the Bingwa seller app.

## What was built

### Customers

- **Tables** (`drizzle/0018_customers_scheduler.sql`): `customers`
  (`storefrontId`, `phone`, `name`, `status` `ACTIVE|AUTO_OFF|BLACKLISTED`
  default `ACTIVE`, `source` `order|contacts`, `totalPurchases`,
  `totalSpentKes`, `lastPurchaseAt`, unique `(storefrontId, phone)`).
- **Phone normalisation** (`shared/phones.ts`): canonical form is
  `+2547xxxxxxxx` / `+2541xxxxxxxx` — the exact form the repo already
  stores in `orders.payingPhone` / `receivingPhone` and in Daraja
  callbacks. `07xx`, `2547xx` and `+2547xx` are all accepted as input and
  stored canonical. The brief wrote the form as `2547xxxxxxxx` (no `+`);
  that form is accepted but **not stored**, or customers would never join
  their orders. Search matches by name (case-insensitive) or by any phone
  fragment, including the local form (`0712` matches `+254712…`).
- **Auto-creation from orders** (`server/db.ts`): every order creation
  best-effort creates a customer row for the receiving phone (totals stay
  0 until payment). A verified payment — Daraja STK callback or C2B match
  — increments `totalPurchases` / `totalSpentKes` and stamps
  `lastPurchaseAt`. Recording never breaks checkout or a callback: both
  hooks are wrapped in try/catch and only log. Totals count PAID /
  FULFILLED orders only.
- **Backfill** (`backfillCustomersWithDb` + `seller.customers.backfill`):
  rebuilds customers from existing orders, idempotent — re-running only
  refreshes totals. Unpaid orders still create a customer row with 0
  totals so the seller can schedule a sale to them.
- **tRPC** `seller.customers.*`: `list` (search + status filter +
  per-status counts + contacts-sync state), `update` (name, status),
  `backfill`, `requestContactsSync`. All tenant-scoped server-side.
- **Web page** (`SellerCustomers.tsx`, `/seller/customers`): search box,
  status chips with counts, Sync Contacts + Backfill buttons, last-synced
  display, rows with name / phone / N purchases / KES total / last
  purchase date, `tel:` call button, inline name edit, per-row status
  select with a confirmation dialog before Blacklisted.

### Contacts sync

- Web button (`seller.customers.requestContactsSync`) stamps
  `storefronts.contactsSyncRequestedAt`. `GET /api/device/status` returns
  `contactsSyncRequested` / `contactsLastSyncedAt`; the executor polls
  status and syncs once per request.
- Executor (`android-executor`): `READ_CONTACTS` permission, reads device
  contacts via `ContentResolver` (display name + number only, normalised
  to `+254…`, deduplicated, capped at 2,000), POSTs to new endpoint
  `POST /api/device/contacts-sync` (pairing-token auth, tenant-scoped by
  the link). The server fills missing customer names and creates missing
  customers as `ACTIVE` with `source=contacts`, skips invalid numbers,
  clears the request flag and stamps `contactsLastSyncedAt`. Manual
  "Sync contacts now" button on the executor's Executor phones screen,
  plus a permission row.

### Job Scheduler / Schedule Future Sale

- **Table** (`scheduledSales`, same migration): `storefrontId`,
  `customerPhone` (normalised), `customerName`, `sellerOfferId` FK,
  `scheduledFor` (must be future at creation), `notes`, `status`
  `PENDING|EXECUTED|CANCELLED|FAILED`, `executedOrderId`,
  `executedAt`, `blockedReason`, `failureReason`, `lastCheckedAt`.
  Unique guard: no duplicate PENDING sale for the same
  phone + offer + scheduledFor (enforced by a pre-insert check plus a
  unique index; a race is caught as a duplicate-key error).
- **tRPC** `seller.scheduler.*`: `list` (Pending Orders / Order History
  tabs), `create` (validates phone, offer exists + available, future
  date, customer not BLACKLISTED — rejected with a clear error), `cancel`
  (PENDING only), `promoteDue` (manual promotion run).
- **Web page** (`SellerScheduler.tsx`, `/seller/scheduler`): tabs,
  Schedule Future Sale form (phone with Kenyan validation, optional
  name, offer dropdown from the seller's available packages, date +
  time pickers, optional notes), cancel button on pending sales, a
  "Blocked by subscription" note with a link to buy a plan, and an
  explanation that EXECUTED means "payment requested", not "delivered".
- **Promotion** (`promoteDueScheduledSalesWithDb`): a 60s interval in
  `startServer` when `WORKER_SCHEDULER_ENABLED=true`, plus the manual
  `promoteDue` mutation. No new `backgroundJobs` kind — that would need
  an enum migration and the DB job store's dedupe would block
  self-re-enqueue after success. Each due sale (max 20/run, oldest
  first) is handled independently; one failure never blocks the rest.

## Payment-state decision for scheduled sales (read this first)

**Promotion never fabricates a payment.** At due time it:

1. Resolves the offer and checks Phase 12 gating (see below).
2. Creates a real order in **exactly the state a shop checkout reaches
   before payment**: `AWAITING_PAYMENT`, one order item snapshotted
   from the server-side offer row, one `paymentTransactions` row
   `INITIATED` / `daraja`, idempotency key `scheduled-sale-<saleId>`.
3. Calls Daraja STK Push to the customer
   (`initiateDarajaPayment(publicId)`).

The order only becomes `PAID` through the verified Daraja STK callback
or a C2B match, exactly like a shop checkout, and only then is the
bundle queued for the executor via the existing
`queueDeviceFulfilmentForOrder` path. **A sale marked EXECUTED means
"order created + payment requested", not "bundle delivered".** If the
STK request cannot be sent (Daraja not configured, STK rejected), the
sale is FAILED with the reason shown; the order stays
`AWAITING_PAYMENT` and nothing is marked paid. If Daraja is not
configured at all, promotion fails the sale rather than silently
pretending a payment happened.

The rejected alternative was the task brief's fallback of making the
sale "an actionable pending fulfilment … via the existing claim path
only once payment is matched". That is what this design does, but with
the payment request actually sent: the order exists in
`AWAITING_PAYMENT` before payment, so the existing STK callback and
C2B-match paths match it without any new matching logic, and the
executor only ever claims a job for a verified-paid order.

## Gating and offer resolution at execution time

- **Phase 12 gating:** if the seller has no USSD access at due time
  (`getUssdAccessForStorefrontWithDb` → `canUseUssd` false), the sale
  stays `PENDING` with `blockedReason: SUBSCRIPTION_REQUIRED` and
  `lastCheckedAt` stamped. It is **not** failed and nothing is dialled;
  the next promotion run retries it. The web page shows the blocked
  note.
- **Phase 11 offers:** the offer is re-resolved at promotion time
  (offer row + product row, `available` and `active` checked). If the
  package is gone, the sale is FAILED with "The package is no longer
  available." Alternative-offer fallback and time schedules are handled
  at claim time by the existing Phase 11 `resolveActiveOffer` logic in
  `claimNextDeviceJob`, exactly as for shop orders — promotion does not
  duplicate that logic.
- **Blacklist:** rejected at creation with a clear error, and re-checked
  at promotion: a customer blacklisted after scheduling has their due
  sale FAILED with "Customer is blacklisted." Blacklisted customers are
  excluded from scheduled sales; the same flag is the exclusion point
  for the later Bulk SMS phase.
- **Past-due handling:** promotion picks up any PENDING sale whose
  `scheduledFor` has passed (e.g. the server was down at the scheduled
  time) and promotes it on the next run; there is no expiry window.

## Decisions made

- Canonical phone form is `+254…` (see above), not the brief's literal
  `2547xxxxxxxx`, so customers join orders and Daraja callbacks.
- Promotion uses a 60s interval in the scheduler-enabled block rather
  than a new `backgroundJobs` kind (see above).
- Blacklisting a customer does **not** cancel their existing PENDING
  sales; promotion fails them with the blacklist reason, so the seller
  sees what happened in Order History instead of sales silently
  disappearing.
- Customer totals are read-then-write (not SQL increments) so the
  in-memory test fake can exercise them; double-counting is guarded
  upstream because payment callbacks are idempotent (duplicate
  callbacks are no-ops) and `recordCustomerPurchase` is only called on
  a verified first-time payment transition.
- Contacts sync sends only name + phone; the executor never sends
  other contact fields, and the endpoint caps at 2,000 contacts.

## Verification (actually run in the mirror, 2026-12-04)

- `npx vitest run` — **158 passed, 0 failed (20 files)**, including 19
  new tests in `server/customers-scheduler.test.ts` (backfill incl.
  idempotency, status filter + search, blacklist rejection at create
  and at promotion, duplicate pending guard, due promotion incl.
  gating, past-due handling, cancel rules, contacts-sync name-fill +
  invalid skip, promotion idempotency, verified-callback purchase
  recording) and the existing `shared/phones.test.ts` (normalisation,
  display format, search matching — one genuine bug found and fixed:
  a local-form query `0712` did not match a canonical `+254712…`
  phone until the matcher also retries the query in `254…` form).
- `npx tsc --noEmit` — 0 errors.
- `npm run build` — passes (new `SellerScheduler` chunk emitted).
- The fake DB in the test file evaluates the real Drizzle `where`
  clauses (`eq`/`and`/`gte`/`inArray`) by parsing `queryChunks`, so
  the tested code paths run the same predicates as production.

## Not verified / left out

- **No live DB check:** `pnpm db:push` for migration 0018 and a
  dev-server run (create a customer from an order, Sync Contacts,
  schedule a sale, watch it promote) have not been run — no live DB
  in this environment. `drizzle/meta` was not regenerated (needs
  `DATABASE_URL`).
- **Kotlin not compiled:** no Java/Android SDK in this environment.
  Run `./gradlew assembleDebug` in `android-executor/` before merge.
  The Kotlin follows the existing `DeviceApi` / `MainActivity` /
  permission patterns.
- **No real Daraja sandbox run:** promotion's STK initiation is
  exercised in tests only via an injected stub. A live run needs
  Daraja sandbox credentials and a real customer phone.
- **No Bulk SMS** (later phase): the blacklist flag is the exclusion
  point, but no SMS sending was built.
- **No Transactions redesign, no Dashboard chart** (later phases).
- `TODO.md` / `docs/PHASE_ROADMAP.md` updates left for the push/merge
  step, as in Phases 11–12.
