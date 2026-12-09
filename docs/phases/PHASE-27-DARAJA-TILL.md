# Phase 27 — Daraja Till linking + STK-push query reconciliation (2026-12-09)

## Why

Bingwa used one Daraja number (`MPESA_SHORTCODE`) for both the
BusinessShortCode and the PartyB of every STK push, always as
CustomerPayBillOnline. Osijo's money, however, goes to his M-Pesa
**Till** number, not to a PayBill shortcode. The model copied from
Toxic-Hostinggg (Nyx Hosting) uses two numbers: the Store / Head
Office number for BusinessShortCode and the STK password, and the Buy
Goods Till as PartyB, with transaction type CustomerBuyGoodsOnline in
production.

Bingwa also had no way to learn the outcome of an STK push whose
callback never arrived: the payment sat PENDING until the stale-payment
job moved it to manual review. Daraja offers an STK-push query
endpoint for exactly that; this phase adds it.

## What changed

### Two-number Till model (`server/daraja.ts`)

- `DarajaConfig` gains `tillNumber: string | null`, read from
  `MPESA_TILL_NUMBER`.
- `buildStkPayload` now sets `PartyB` to the Till when one is linked,
  otherwise to the shortcode as before. `BusinessShortCode` and the
  STK password are always built from the Store / Head Office
  shortcode, never from the Till.
- Transaction-type default: an explicit `MPESA_TRANSACTION_TYPE`
  (exactly `CustomerBuyGoodsOnline` or `CustomerPayBillOnline`) wins.
  Otherwise the default is `CustomerBuyGoodsOnline` when a Till is
  linked **or** the environment is production, and
  `CustomerPayBillOnline` otherwise (a lone shortcode in sandbox
  behaves exactly as before).
- A malformed `MPESA_TILL_NUMBER` (not 5–10 digits) is ignored
  (treated as absent) rather than failing all of Daraja or routing
  money to a mistyped number. A typo in the Till must never silently
  send money to the wrong number.

### Cancelled payments are cancellations, not failures (`server/db.ts`)

- `classifyDarajaResultCode` (`server/daraja.ts`): `0` → `SUCCESS`,
  `1032` → `CANCELLED`, anything else → `FAILED`.
- USSD purchase callback with ResultCode 1032 (customer cancelled the
  STK prompt on their phone) now sets the purchase to `CANCELLED`
  with the Daraja description preserved. Other non-success results
  stay `FAILED`.
- Shop-order callback with ResultCode 1032 now sets the payment to
  `CANCELLED` while the order stays `AWAITING_PAYMENT`, so the
  customer can retry. The ResultCode 0 with missing receipt / amount /
  phone `RECONCILIATION_REQUIRED` path is unchanged.

### STK-push query reconciliation (`server/daraja.ts`, `server/db.ts`)

- `parseDarajaStkQueryResponse` parses the STK-push query response
  (`ResponseCode`, `ResultCode`, `CheckoutRequestID`,
  `CallbackMetadata` receipt / amount / phone) into a
  `DarajaStkQueryResult`, or `null` when unparseable. The
  CallbackMetadata extraction is shared with `parseDarajaCallback`.
- `queryDarajaStkPush` POSTs to `/mpesa/stkpushquery/v1/query` with
  BusinessShortCode, STK password, timestamp and CheckoutRequestID,
  throwing on HTTP error or an unparseable body like
  `initiateDarajaStkPush`.
- `reconcileStaleDarajaPaymentsWithDb(db, timeoutMinutes, { now,
  queryStk })` finds PENDING USSD purchases (with a checkout request
  id, older than the timeout) and PENDING payment transactions, asks
  Daraja for each outcome, and settles it through the same verified
  apply path as a callback — so a mismatched query result (wrong
  amount, wrong phone, missing receipt) still cannot credit anything.
  ResultCode 1037 (still waiting on the customer) and a null / failed
  query leave the row PENDING for the next run. When Daraja is not
  configured it returns `{ configured: false, ... }` without touching
  any row. The query function is injectable (`queryStk`) so unit
  tests never hit Daraja; the default path uses the real fetch.
- `reconcileStaleDarajaPayments` is the non-`WithDb` wrapper,
  mirroring `markStaleDarajaPayments`.
- `runPaymentReconciliationJob` now runs the query pass first
  (best-effort: errors are logged and it continues) and then
  `markStaleDarajaPayments`, so rows the query could not settle still
  go to manual review after the timeout.
- The admin `reconcileStalePayments` mutation (`server/routers.ts`)
  now calls `reconcileStaleDarajaPayments()` (query-first) instead of
  `markStaleDarajaPayments()`.

No migration: no schema change was needed.

## Environment variables

| Variable | Meaning |
|---|---|
| `MPESA_SHORTCODE` | Store / Head Office number. BusinessShortCode and the STK password. |
| `MPESA_TILL_NUMBER` | Buy Goods Till that receives the money (PartyB). Empty when no Till is linked. |
| `MPESA_TRANSACTION_TYPE` | Optional explicit override (`CustomerBuyGoodsOnline` / `CustomerPayBillOnline`). |
| `MPESA_ENVIRONMENT` | `production` or `sandbox`. |
| `MPESA_CONSUMER_KEY` / `MPESA_CONSUMER_SECRET` / `MPESA_PASSKEY` | Production Daraja app credentials (see below). |
| `MPESA_CALLBACK_URL` | `https://bingwa.jinwiiltech.co.uk/api/daraja/callback` |

## What still needs Osijo (live Till payments)

Production Daraja credentials are still missing — the server has no
consumer key / secret or passkey and is set to sandbox, so no seller
can pay yet. Osijo must supply, after his Daraja Go Live request is
approved:

1. Production Consumer Key
2. Production Consumer Secret
3. Production Passkey
4. Store / Head Office number (the `MPESA_SHORTCODE`)
5. Till number (the `MPESA_TILL_NUMBER`)

Sandbox Test Credentials cannot be used for live payments — they are
sandbox-only. After the credentials are written to the VPS `.env`
(never recorded anywhere) and the service is restarted, run one real
small STK purchase to the Till and verify the callback, receipt,
amount, phone, subscription/token credit and executor gating. The
transaction type for a Till is `CustomerBuyGoodsOnline` unless
Safaricom's issued product details say otherwise.

## Not implemented from Toxic-Hostinggg, and why

Toxic-Hostinggg (Nyx Hosting) supports more payment methods than
M-Pesa. None of the following was copied, because Bingwa is a Kenya
KES / M-Pesa-only platform and each one needs a separate merchant
account and API keys Osijo does not have:

- **Paystack card payments** — needs a Paystack merchant account and
  secret key; Bingwa customers pay with M-Pesa only.
- **Fapshi** — a Cameroon mobile-money aggregator; not applicable to
  Kenyan KES payments.
- **Snippe and Wonya** — additional third-party payment providers
  with their own merchant onboarding and keys.
- **Manual screenshot-proof payments via Telegram** — a customer
  sends a payment screenshot to a Telegram bot and an admin approves
  it by hand. Bingwa deliberately does not do this: payments are
  credited only from a server-verified Daraja callback or STK query,
  never from a user-supplied image, which could be forged.

Two Toxic-Hostinggg behaviours were deliberately **not** copied even
though they look convenient:

- **Custom-amount payment endpoints that trust client-supplied
  prices.** Toxic lets the client say how much it paid for how many
  tokens, and credits on that basis. Bingwa recalculates every price
  server-side from `shared/ussdPlans.ts` and only activates on a
  verified callback/query whose amount matches the server price — a
  client that asked for 10,000 tokens for KES 15 would otherwise be
  credited in full.
- **A hardcoded seed admin password.** Toxic's seed creates an admin
  account with a fixed password in code. Bingwa has no seeded
  credentials; admins come from `OWNER_EMAILS` and password sign-in.

## Verification

- `pnpm check` (tsc --noEmit): clean.
- Focused: `server/daraja.test.ts`, `server/daraja-reconciliation.test.ts`,
  `server/subscription.test.ts` — 32 passed.
- Full suite: 303 passed (was 291; +6 new Till/query tests in
  `daraja.test.ts`, +6 new reconciliation tests, one existing
  expectation updated for the 1032 → CANCELLED change).
- `pnpm build`: passes.
