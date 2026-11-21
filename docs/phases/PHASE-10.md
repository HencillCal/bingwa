# Phase 10 — accounting and settlements (complete)

Approved rules (user, 2026-11-18): each seller chooses **5% of the selling price** or **prepaid tokens**; customers pay the seller's **own till**; statements are **weekly**; reversals are **admin-only and audited**. Full wording is in `docs/OPEN_DECISIONS.md` decisions 7 and 18.

## What was built

### Ledger foundation (first slice, retained)

`ledgerPostings` and `ledgerEntries` store append-only double-entry records: opaque public references, idempotency keys, optional storefront scope, source type/reference, explicit KES and positive integer debit/credit lines. `server/accounting.ts` validates postings (KES only, positive safe integers, balanced debits/credits) and `server/ledger.ts` persists them transactionally with duplicate-key race handling. The first slice's tests remain in `server/accounting.test.ts`.

### Billing model (this slice)

- `accountingSettings` (single row `id = 1`): `revenueShareBps = 500`, `tokenPriceKes = 5`, `tokensPerOrder = 1`. Token price is provisional and data-driven.
- `sellerBillingAccounts`: one row per storefront — `mode` (`REVENUE_SHARE` | `TOKENS`) and `creditBalanceKes` (integer KES; may go negative).
- `settlements`: one per storefront per Nairobi week (`periodStart`/`periodEnd` as `YYYY-MM-DD`), status `ISSUED` | `PAID` | `VOID`, `commissionKes`, `tokenUsageKes`, `tokenCreditKes`, `amountDueKes`, `orderCount`.
- `settlementLines`: the charges a statement covers plus a `TOKEN_TOPUP` line for credit billed at close. Unique per `(settlementId, orderPublicId, kind)`.
- `auditEvents`: actor, action, target, storefront and detail for mode changes, token top-ups, statement payments and reversals.

### Service and persistence

- `server/billing.ts` — pure rules (`computeCommissionKes` floor rounding, `weeklyPeriod`/`periodBounds` for UTC+3 Monday–Sunday weeks, `orderCharge`, posting builders, `summariseCharges`, `settlementTotal`, `reconcileBilling`) plus `BillingService` (`getAccount`, `getRules`, `setMode`, `getSettlement`, `recordTokenTopUp`, `accrueOrderCharge`, `closeWeek`, `markSettlementPaid`, `reverseOrderCharge`, `summary`, `reconcile`).
- `server/billingStore.ts` — the MySQL implementation of the `BillingStore` interface, including duplicate-period and duplicate-posting race fallbacks.
- `server/db.ts` — accrual hook: a `DELIVERED` fulfilment attempt posts the order charge (`order-charge:<orderPublicId>` idempotency key) after the fulfilment transaction commits. Accounting failures after delivery are logged and surface in reconciliation instead of un-delivering the order.
- Account codes: `AR.SELLER.<storefrontId>`, `REVENUE.COMMISSION`, `REVENUE.TOKENS`, `LIABILITY.TOKENS.<storefrontId>`, `CASH.RECEIPTS`.

### Money lifecycle

| Event | Posting |
| --- | --- |
| Delivered order, revenue share | debit `AR.SELLER.<id>` / credit `REVENUE.COMMISSION` |
| Delivered order, tokens | debit `LIABILITY.TOKENS.<id>` / credit `REVENUE.TOKENS` (balance −) |
| Token top-up (till receipt) | debit `CASH.RECEIPTS` / credit `LIABILITY.TOKENS.<id>` (balance +) |
| Week close with negative balance | debit `AR.SELLER.<id>` / credit `LIABILITY.TOKENS.<id>` (balance reset to 0) |
| Statement paid | debit `CASH.RECEIPTS` / credit `AR.SELLER.<id>` |
| Admin reversal | exact inverse of the charge posting |

Week close creates a statement whenever there are open charges or a negative token balance. A fully prepaid week produces a nil statement (`amountDueKes = 0`) that records usage; marking it paid creates no cash posting. `SETTLEMENT_NOTHING_DUE` is returned only when there is nothing to record.

### APIs (tRPC)

- Seller: `seller.billing.overview`, `seller.billing.setMode`, `seller.billing.statement` — all scoped by the caller's active seller membership.
- Admin: `admin.billing.overview`, `admin.billing.closeWeek`, `admin.billing.markPaid`, `admin.billing.topUp`, `admin.billing.reverseCharge`.

### Web

- `/seller/billing` — mode chooser, token balance, current week usage and due amount, statements list, and charges not yet on a statement. Linked from the site drawer, the dashboard shortcuts and the seller workspace.
- `/admin/billing` — accounts (close week, record token top-up with M-Pesa receipt), statements (mark paid), reconciliation mismatches and the audited reversal form. Linked from `/admin/sellers`.

## Migration evidence

- Generated additive migration `drizzle/0015_right_tyger_tiger.sql` (tables: `accountingSettings`, `auditEvents`, `sellerBillingAccounts`, `settlementLines`, `settlements`).
- Applied with `pnpm db:migrate`; all five tables verified present in the Docker MySQL instance.
- A column rename during generation made `drizzle-kit` prompt interactively. The rename was abandoned in favour of `creditBalanceKes`; the five tables and the journal entry for `0015` were reset and regenerated as a clean additive migration.

## Verification evidence (2026-11-18)

- `pnpm check` (`tsc --noEmit`) — clean.
- `pnpm test` — 12 files, 67 tests passed. `server/billing.test.ts` contributes 20 tests: commission floor arithmetic, rule validation, Nairobi week boundaries (including Sunday 23:30 UTC opening the next week), UTC period bounds, mode charges, reversal balance, nil statements, negative-balance billing and reset, statement replay, payment replay + audit + unknown statement, reversal replay + token restore + settled-commission guard, tenant scoping of charges, statements and statement detail, actor audits, and reconciliation mismatches (duplicate charge, statement drift, token-ledger drift).
- `pnpm build` — passed.
- Live MySQL verification via `scripts/verify-billing-persistence.ts` (creates temporary storefronts, asserts, then deletes its rows):
  - revenue share: two delivered orders → `KES 10` statement, replay idempotent, settled commission reversal refused, payment clears `AR.SELLER.<id>`;
  - tokens: `KES 5` top-up replay-safe, two orders drive the balance to `−5`, statement bills commission 0 / usage 10 / credit 5 / due 5, balance reset to 0, settlement-issue posting balances, token ledger nets to 0, three statement lines stored, payment audited;
  - fulfilment hook: dispatching a paid order through `MockFulfillmentProvider` marks the order `FULFILLED` and accrues a `KES 5` commission charge; re-dispatching creates no second charge;
  - reconciliation clean for the test tenants.
- Runtime checks against the dev server:
  - `seller.billing.overview` returns the storefront, rules, account, current Nairobi week and empty statements for the dev seller; `seller.billing.setMode` switches to `TOKENS` and back, and the UI updates the active card and copy;
  - `admin.billing.overview` returns `403 FORBIDDEN` for the seller account;
  - `/seller/billing` renders mode cards, balances and the statements empty state; `/admin/billing` renders the admin guard for a seller.
- Admin procedures were verified locally by temporarily promoting the dev user to `admin` (restored to `seller` immediately): top-up posted `KES 20` credit, close week issued a `KES 10` statement, re-reversing the billed charge returned `ORDER_CHARGE_ALREADY_SETTLED`, marking paid settled it, the overview listed the account, statement and clean reconciliation, and the page rendered accounts, statements and the reversal form.

## Known limits

- Week close is manual (admin action). No scheduler closes weeks automatically.
- No cash refunds, payouts or supplier-cost accounting — the platform never holds customer money.
- The token price (KES 5/order) and the 5% rate are provisional; VAT/compliance treatment is unconfirmed.
- Admin billing access requires real Manus OAuth with the `admin` role; the local dev login is seller-only.
- Points/loyalty remain outside the ledger.

## Stop gate

Phase 10 is complete: approved rules are documented, ledger/wallet invariants and settlement lifecycles are tested, reconciliation mismatch tests pass, the migration was applied, and build/runtime checks passed. Per the project workflow, stop here — Phase 11 has not been started.
