# Phase 15 — Transactions + Dashboard (Bingwa Auto port)

Built 2026-12-04 in the local mirror. The APK's Transactions screen
(search + status/time filters) and Dashboard sales overview (Success /
Failed / Unmatched, airtime used, weekly chart, recent transactions),
re-implemented on the repo's real data. No new database tables.

## Status mapping

The APK filters All / Processing / Successful / Failed. The repo keeps
payment and fulfilment states separate (`orders.status` vs
`fulfillmentStatus`), so the groups are defined on `orders.status` only
(`shared/transactions.ts`, `transactionStatusGroup`), covering all 11
order statuses in exactly one group:

| Group | Order statuses |
|---|---|
| Processing | CREATED, AWAITING_PAYMENT, MANUAL_REVIEW |
| Successful | PAID, FULFILLMENT_QUEUED, FULFILLMENT_PROCESSING, FULFILLED |
| Failed | FAILED, CANCELLED, REFUND_PENDING, REFUNDED |

Notes on the judgement calls, all documented in code and tested:

- Successful means **the payment succeeded** — the same set the repo
  itself uses as "paid" in `backfillCustomersWithDb`. A paid order
  whose bundle delivery later FAILED still counts as Successful,
  because the money was received; the Transactions list shows both
  pills (order status + fulfilment status) so the seller can see the
  failed delivery.
- REFUND_PENDING / REFUNDED are Failed: the money went back, so the
  sale is failed even while the refund is still processing.
- MANUAL_REVIEW is Processing: a human still has to look at it; it is
  not a failed sale yet.
- An unknown status maps to `null` and is never silently counted.

## Time windows

All filters are computed server-side in Africa/Nairobi (UTC+3 all year,
no DST, so a fixed offset is exact — `shared/transactions.ts`).
Days start at Nairobi local midnight (21:00 UTC the previous day):

- Today: [today 00:00 EAT, tomorrow 00:00 EAT)
- Yesterday: the Nairobi day before today
- Last 7 days: today plus the 6 days before it (7 Nairobi days)
- All Time: unbounded below, capped at `now` above so future-dated
  rows never leak into a sales overview

Tests include the boundary case: an order at 23:30 EAT belongs to its
own day, not the UTC day.

## Search

One query string matches any of, server-side (`matchesTransactionSearch`):

- customer name (from the Phase 13 `customers` table, joined by phone;
  a customer with no name simply does not match on name),
- either phone — digits anywhere in the number, so a local-form query
  like `0712` matches a canonical `+254712…` phone,
- offer name (`orderItems.productNameSnapshot`),
- amount — the query's digits appear in the KES amount, so `120`
  finds KES 120 and KES 1,200.

## Dashboard overview (`seller.dashboardOverview`, default Last 7 days)

| Figure | Source | Definition |
|---|---|---|
| Successful / Failed / Processing | `orders` in the period | Status groups above |
| Unmatched | `c2bCallbacks` | `matchState = UNMATCHED` for this shop's `c2bShortcode`, in the period. **Real source, not fabricated:** C2B matching already stores every unmatched receipt (`applyDarajaC2bCallbackWithDb`). `AMBIGUOUS` is counted separately and shown in the API response, not in the Unmatched card. A shop with no C2B shortcode gets `hasC2bShortcode: false` and the card shows a "set your shortcode" note instead of a number. |
| Airtime used | `orders` in the period | Sum of `totalKes` over Successful orders — the value of bundles sold, i.e. the airtime the seller's SIM spent. **A sales-value figure, not a measured airtime cost:** the repo does not record the seller's actual per-order airtime cost (the Safaricom price), so this is labelled as such in the UI and the doc. |
| Platform fees | `ledgerPostings` + `ledgerEntries` | The platform's own ledger for the period: an order-charge CREDITs `REVENUE.COMMISSION` (5% mode) or `REVENUE.TOKENS` (KES 5/order mode); a reversal DEBITs the same account, so CREDIT minus DEBIT nets out refunded orders' fees. The weekly settlement (`seller.billing.overview`) stays the authoritative record. |
| Weekly chart | `orders` | Per Nairobi day for the last 7 days: successful count + successful amount (KES), plus total count. Zero-filled days included. |
| Recent transactions | `orders` + items + customers | 10 most recent in the period, with customer name/phone, offer, amount, status. |

### What is deliberately NOT shown

- **Airtime balance: omitted, not invented.** There is no server
  source for a seller's airtime balance anywhere in this repo (no
  balance-check USSD, no balance reporting from the executor). The
  dashboard shows airtime *used* only, and says nothing about a
  balance. Adding a balance needs an executor balance check (a new
  phase, needing a balance USSD code per SIM).
- **"Commission" is never shown as earnings.** The APK's "This week's
  commission" is seller earnings; the repo's commission is a platform
  fee the seller **owes** (5% revenue share or KES 5/order, Phase 10).
  The dashboard card is labelled **"Platform fees"** with the caption
  "What the shop owes the platform — not earnings", linking to Billing.
  Relabelling it as commission/earnings would mislead sellers about
  money they owe.

## How it works end to end

1. `/seller/orders` (Transactions): search box (300 ms debounce),
   status chips with counts (counts are computed on the
   window+search set *before* the status filter, so the chips always
   show the whole window), time chips, result count, 20-per-page
   pagination. Rows are unchanged from before (both status pills +
   Track link), plus the customer name when known.
2. `/seller/dashboard` (Overview): the new Sales overview section
   with its own time chips (default Last 7 days), five cards
   (Successful / Failed / Unmatched / Airtime used / Platform fees),
   a pure-CSS weekly bar chart (no chart dependency added), and the
   recent-transactions list linking to `/seller/orders`. The old
   bottom "Recent orders" section (5 rows, no names/amounts) was
   removed as superseded. Everything else on the dashboard is
   unchanged.
3. Server: `seller.orders.list` now takes optional
   `{search, status, timeFilter, page, pageSize}` and returns
   `{orders, total, page, pageSize, totalPages, counts}`; new
   `seller.dashboardOverview` takes optional `{timeFilter}`. Both are
   tenant-scoped via `sellerProcedure` + `requireSellerStorefront`.
   Status is filtered in JS after the tenant-scoped storefront +
   time-window fetch (the Phase 13 `listCustomersWithDb` pattern) so
   the chip counts are correct; the fetch is bounded by the time
   window except for All Time.
4. No new DB tables, no migration. The old `listSellerOrders`
   (uncapped array) is still in `server/db.ts` but no longer called
   by any route.

## Verification (run in the mirror)

- `npm install --legacy-peer-deps` (mirror has no `pnpm-lock.yaml`).
- `npx vitest run` — **24 files, 214 tests, all passed** (191 after
  Phase 14 + 23 new: 11 in `shared/transactions.test.ts`, 12 in
  `server/transactions-dashboard.test.ts`).
- `npx tsc --noEmit` — **0 errors**.
- `npm run build` — **passes** (8.21 s).

Bugs found by the tests and fixed in this phase (not left open):

- **My own edit dropped the `@shared/sms` import** when adding the
  `@shared/transactions` import to `server/db.ts`, breaking all 18
  Phase 14 bulk-SMS tests with `MAX_BULK_SMS_RECIPIENTS is not
  defined`. Restored the import; the full suite passes again. The
  bulk-SMS tests caught it — no production behaviour was affected.
- **My own test expectations miscounted the seed** (9 storefront-1
  orders, not 10; 2 failed, not 3) and one test omitted the callback
  seed it asserted on. Fixed the expectations; production code was
  not changed for the tests.

## Not verified — must happen before merge

- No live-database check (`pnpm db:push` — no migration in this
  phase, so nothing to push; a dev-server run of the new filters
  against real orders is still untested).
- No live run: search/filter/pagination against a shop with real
  orders, dashboard figures cross-checked against the Billing page
  and a real unmatched C2B payment.
- Kotlin untouched this phase; no executor changes.
