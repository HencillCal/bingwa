# Phase 12 — Buying Tokens / Subscriptions

Port of the Bingwa Auto APK (ke.co.bingwa.companion) Subscription screen
into the Bingwa seller app: time-based plans and prepaid token packs,
bought with M-Pesa and gated server-side.

## Plans (server-side price authority)

All six plans come from `shared/ussdPlans.ts`; the browser never sends a
price and the server never accepts one.

| Plan | Kind | Price | What it buys |
|---|---|---|---|
| Daily | TIME | KES 20 | Unlimited USSD for 1 day (KES 20/day) |
| Weekly | TIME | KES 120 | Unlimited USSD for 7 days (KES 17/day) |
| Monthly | TIME | KES 400 | Unlimited USSD for 30 days (KES 13/day) |
| 150 Tokens | TOKENS | KES 30 | 150 USSD executions, no expiry (KES 0.20/token) |
| 300 Tokens | TOKENS | KES 50 | 300 USSD executions, no expiry (KES 0.17/token) |
| 600 Tokens | TOKENS | KES 100 | 600 USSD executions, no expiry (KES 0.17/token) |

1 token = 1 USSD execution. A time plan covers executions for free while
it is active; otherwise exactly 1 token is debited per DELIVERED
execution, never below zero.

## How buying works

1. Seller picks a plan on `/seller/subscription` and enters the M-Pesa
   number to pay from. The tRPC input is `{ planCode, phone }` only
   (`.strict()` — a browser-sent `amountKes` is rejected with
   `BAD_REQUEST`).
2. `buyUssdPlan` (tenant-scoped) looks the plan up server-side, creates
   a PENDING `ussdPurchases` row at the server price, and initiates a
   Daraja STK Push with reference `ussd-<purchaseId>`. Daraja sandbox
   only, reusing the existing `initiateDarajaStkPush` flow.
3. The seller confirms the M-Pesa prompt on their phone. The page polls
   `seller.subscription.status` every 3 s while a purchase is pending and
   only declares success when the server reports the purchase PAID.
4. The Daraja callback (`POST /api/daraja/callback` → `applyDarajaCallback`)
   routes by CheckoutRequestID: a USSD purchase is settled by
   `applyUssdPurchaseCallback`, an order payment by the existing path.
   Activation requires resultCode 0 **and** a receipt **and** the exact
   server amount **and** the paying phone matching the purchase. A
   duplicate callback returns DUPLICATE and activates/credits nothing.
5. On success, in one transaction: the purchase becomes PAID; a TIME
   purchase inserts a new `ussdSubscriptions` row (starting now, or from
   the current expiry if a plan is still active — no day is lost — and
   the previous ACTIVE row becomes EXPIRED); a TOKENS purchase adds the
   tokens to `ussdTokenBalances`. A failed/cancelled/mismatched callback
   marks the purchase FAILED and activates nothing.

## Gating

- `hasUssdAccess` (shared/ussdPlans.ts): active time subscription OR
  token balance > 0. Otherwise `SUBSCRIPTION_REQUIRED`.
- `claimNextDeviceJob` returns no job with `blockedReason:
  "SUBSCRIPTION_REQUIRED"` when access is missing; the executor shows
  "Subscription required — USSD is paused until you subscribe or buy
  tokens" and never dials. The Quick Dial (USSD console) screen in the
  executor shows the same block with a Subscribe action when the server
  has reported no access.
- The dashboard shows a subscription badge (active plan + expiry, token
  balance, or the no-subscription warning) and links to the Subscription
  page. The executor home banner and executor card show the same state.

## Naming — USSD tokens vs platform-billing tokens

The repo already has "tokens" in platform billing (`server/billing.ts`):
KES 5 of ledger credit per delivered order, topped up by an admin. Those
are **not** these tokens. Phase 12 uses `ussd*` naming throughout
(`ussdPurchases`, `ussdSubscriptions`, `ussdTokenBalances`,
`ussdTokenDebits`) and the Subscription page says so explicitly, so the
two balances can never be confused or mixed.

## Decisions

- **Purchase is Daraja STK Push, not the APK's airtime transfer.** The
  APK dials an airtime-transfer USSD and "activates instantly", but an
  airtime transfer has no Daraja callback for the server to verify, so
  the server could never honestly confirm activation. STK Push is
  verifiable end-to-end with the repo's existing Daraja sandbox flow.
  Airtime transfer was deliberately not implemented.
- **Expiry extension, not stacking.** Buying while a plan is active
  extends from the current expiry. Buying after expiry starts now.
- **Debit is per delivery, recorded per attempt.** `ussdTokenDebits`
  has a unique `attemptKey`, so a retried report can never debit twice.
  A delivery that happens with no subscription and no tokens (e.g. the
  plan expired between claim and report) is recorded as unbilled
  (`chargedVia: "NONE"`), not blocked after the fact. A debit failure is
  logged and never un-delivers the order.
- **No client-reported success.** The buy mutation returning PENDING
  means "prompt sent", not "paid". Only a verified callback activates.

## What was built

| Piece | Files |
|---|---|
| Pure plan/access/debit rules + tests | `shared/ussdPlans.ts`, `shared/ussdPlans.test.ts` (14 tests) |
| Schema + migration | `drizzle/schema.ts` (`ussdPurchases`, `ussdSubscriptions`, `ussdTokenBalances`, `ussdTokenDebits`), `drizzle/0017_ussd_token_buying.sql` |
| Server | `server/db.ts` (`getUssdSubscriptionStatus*`, `buyUssdPlan*`, `applyUssdPurchaseCallback*`, `debitUssdTokenForAttemptWithDb`, `getUssdAccessForStorefrontWithDb`, gating in `claimNextDeviceJob`, debit in `reportDeviceJob`, `ussdAccess` in `getDeviceStatus`), `server/routers.ts` (`seller.subscription.status/buy`), `server/_core/index.ts` (next-job response carries `blockedReason` + `ussdAccess`) |
| Client | `client/src/pages/SellerSubscription.tsx`, route in `client/src/App.tsx`, nav in `client/src/components/SiteHeader.tsx`, badge + shortcut in `client/src/pages/SellerDashboard.tsx` |
| Executor (Kotlin) | `api/DeviceJob.kt` (`NextJobResponse.blockedReason/ussdAccess`), `api/DeviceApi.kt` (`DeviceStatus.ussdAccess`), `MainActivity.kt` (home banner, console gate, drawer item, status line), `executor/ExecutorService.kt` (blocked notification, never dials when blocked) |
| Tests | `server/subscription.test.ts` (13 tests, fake-DB), `server/subscription.router.test.ts` (3 tests, mocked db) |

## Verification (run in the mirror, 2026-12-03)

- `npx vitest run` — **131 passed, 0 failed (18 files)**, including 30
  new Phase 12 tests (14 shared + 13 server + 3 router). Phase 11's 101
  tests still pass unchanged.
- `npx tsc --noEmit` — **0 errors**.
- `npm run build` — **passes** (new `SellerSubscription` chunk built).
- Dependencies were installed with `npm install --legacy-peer-deps`
  (mirror has no `pnpm-lock.yaml`); `node_modules/`,
  `package-lock.json` and `dist/` were removed afterwards.

## Not verified / left out

- **No live Daraja sandbox payment was run.** Activation was verified
  with a fake DB and synthetic callbacks only. Before merge: `pnpm
  db:push` (migration 0017), then a real sandbox STK purchase on the
  dev server and confirm the callback activates the plan / credits the
  tokens, and a second (duplicate) callback does nothing.
- **No live-database check** for the same reason (no `DATABASE_URL` in
  this environment). `drizzle/meta` was not regenerated.
- **Kotlin was not compiled.** No Java/Android SDK is available in
  this environment; the executor changes are small and follow the
  existing patterns, but run `./gradlew assembleDebug` in
  `android-executor/` before merge.
- Existing sellers start with **no subscription and 0 tokens**, so
  `claimNextDeviceJob` will return no jobs for them until they buy —
  that is the intended gate, but it is a behaviour change from Phase
  10B (where any paired executor polled and dialled). Flag it in the
  PR description; consider a grace period or a free trial plan as a
  follow-up decision, not silently in this phase.
- No airtime-transfer purchase, no SMS sending, no customers/bulk SMS/
  job scheduler — separate phases, untouched.
