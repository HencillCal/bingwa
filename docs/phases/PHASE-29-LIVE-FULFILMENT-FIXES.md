# Phase 29 — Live fulfilment failures: honest confirmations, manual review, executor 0.4.3

Date: 2026-12-11. Branch: `phase-29-live-fulfilment-fixes`. Status: implemented + tested in the local mirror; PR open, not merged. Tests: 337 passed (324 baseline + 13 new). Migration `0026`.

## What broke live (2026-12-11, 00:42–00:53 EAT)

A real public-shop test — 250MB 24Hrs, KES 20, offer 60003 (default offer b2,
USSD `*180*5*2*pn*2*1#`), paying/receiving 0769365617, order
`MB-3A638D4A6A7443748786` — exposed five failures at once:

1. The first STK prompt failed with Daraja ResultCode **2001** (wrong M-Pesa PIN
   entered). The retry at 00:50 succeeded: receipt **ULB4W5EGSK**.
2. The customer received the SMS **"Confirmed! You have received 250MB -
   24Hrs. Thank you for choosing us."** at 00:50 even though nothing was
   delivered. The confirmation SMS was queued on **verified payment**, before
   any fulfilment had happened.
3. The executor phone claimed the job and dialled, but the Safaricom dialog
   said **"Invalid choice. Try again. … 98:MORE 0:BACK"**. The executor
   reported UNKNOWN ("USSD code running… Check the code, the chosen line and
   the signal") and the order went to MANUAL_REVIEW with no way for the seller
   to resolve it.
4. The token reservation worked exactly as Phase 28 designed: RESERVE then
   RELEASE on UNKNOWN, balance stayed 150, no token charged.
5. In the executor app the Subscription "Tap to buy" buttons appeared dead,
   the token balance was a small grey line, dashboards gave no scroll hint,
   and tel:/mailto:/whatsapp: links opened a "Webpage not available" error
   page. The Customers page showed 2,000 synced phone-book contacts (0
   purchases) burying real buyers.

## 1. Confirmation SMS only on delivery (the big lie, fixed)

`queueOrderConfirmationSmsWithDb` is no longer called from either
payment-verification path (`applyDarajaCallbackWithDb`,
`applyDarajaC2bCallbackWithDb`); both now only record the purchase. The
confirmation SMS is sent only from `reportDeviceJobWithDb` on DELIVERED and
from the manual-delivery action — both once-per-order via the existing
`sellerAutoSms` guard, both toggle-gated by `globalAutoConfirmationSms`.

On UNKNOWN a new honest message is queued instead (new `CHECKING` kind, its
own guard so it can never consume the confirmation guard):

> "We have received your payment for {bundle}. We are checking your order and
> will confirm once your bundle is sent. Thank you for choosing us."

It never claims delivery. The existing settings model has only the one global
toggle, so UNKNOWN sends the checking SMS exactly when that switch is on and
nothing when it is off. Advanced Setup hint, Support FAQ, and the
`shared/offers.ts` comment all now say delivery-only.

Tests: paid-but-unknown sends no confirmation (only CHECKING); delivered
sends confirmation once; duplicate delivery reports do not resend; switch-off
sends nothing on UNKNOWN or delivery; UNKNOWN → retry → DELIVERED sends both
messages once, on the fresh attempt.

## 2. USSD "Invalid choice" — diagnostics, not a guessed code

Root cause, verified in code: `UssdAccessibilityService` completed the run
on the phone's interim **"USSD code running…"** progress dialog (it completed
on the first dialog matching `android:id/message` + a button), the classifier
mapped that interim text to `Unknown`, and the real final screen ("Invalid
choice. Try again…", still open with the keyboard up in the screenshot) was
never read, never classified, and never dismissed. Two more defects in the
same path: `closeDialog` clicked button1 first — SEND on an input dialog,
which submits a (possibly empty) reply instead of ending the session; and with
the keyboard open, `rootInActiveWindow` can be the IME window, not the USSD
dialog.

Fixes (executor):

- Interim dialogs ("USSD code running…", "please wait", "sending",
  "connecting", "loading", "dialling/dialing", "processing your request",
  "request is being processed", "request received") are recorded in the
  transcript but never complete a run. On timeout the UNKNOWN message carries
  the last screen seen.
- The full dialog text reaches the server in the existing report `message`
  field (stored as `fulfillmentAttempts.errorMessage`, sliced to 500 chars).
  The seller Orders page and the track-order seller box now render it as
  "What the phone saw:", from the latest attempt (picked by createdAt, then
  id, in code — not by trusting row order). The device-status endpoint also
  carries `reservedTokens`/`availableTokens`, so the native token card shows
  available vs held.
- A dialog that waits for typed input with no success/failure wording is now
  `UssdResult.Menu` → the job reports **FAILED** with the dialog text, and
  the session is dismissed cleanly: CANCEL (button2) for input dialogs, OK
  (button1) for message dialogs, BACK otherwise. `UssdController` dismisses
  any lingering dialog after a timeout, so no dialog is left open.
- USSD console test mode: every screen seen during a dial is shown as a
  numbered "Screens seen" transcript, plus a "Show the *180# menu" button
  that dials `*180#` alone (buys nothing) and displays the real top menu.

**The offer code was NOT changed.** Public sources confirm `*180#` is the
Bingwa Sokoni menu, and one warns Safaricom moves menu options around, but
no public source gives the exact current step numbering — so offer b2 stays
`*180*5*2*pppp*2*1#`. See open decision 27: Osijo must walk the menu once on
the phone (the executor's USSD console prints each screen) and compare with
5 → 2 → number → 2 → 1. If any number differs, the offer's USSD code needs
those exact new numbers — never a guess.

## 3. Manual-review resolution for the seller

New `retryManualReviewOrderWithDb` / `markOrderDeliveredWithDb` (+ wrappers,
+ `getSellerOrderForResolutionWithDb`) and tRPC endpoints
`seller.orders.retryManualReview`, `.markDelivered`, `.get`. Both actions
require order status MANUAL_REVIEW/FAILED **and** a SUCCESS payment row — an
unverified payment can never be retried or marked delivered. Retry re-queues
a fresh attempt via `queueDeviceFulfilmentForOrderWithDb` (new attempt
number). Mark-as-delivered sets FULFILLED/SUCCESS, records
`manualDeliveredByUserId`/`manualDeliveredAt`, closes the open attempt as
MANUAL_REVIEW so a late executor report can't un-deliver it, sends the
confirmation SMS, charges no token. No refunds built (no refund mechanism
exists; the KES 20 sits in Osijo's Till) — the UI says so. UI added to Seller
Orders and to the track-order view (seller-only, ownership-checked via the new
`get` endpoint; both pages are already reachable in the executor WebView).

Migration `0026` (generated with `drizzle-kit generate`, journal +
`0026_snapshot.json` updated): `orders.manualDeliveredByUserId` +
`manualDeliveredAt`, and `sellerAutoSms.kind` gains `CHECKING`.

## 4. Customers = purchasers only

Audited every contacts-sync consumer (`syncDeviceContactsWithDb`,
`listCustomers`, Bulk SMS recipient resolution, scheduled-sale creation,
dashboard name lookup, `requestContactsSync`/device status). Only the sync
created rows from the phone book, so only it changed: it now enriches missing
names on **existing** customers only, never creates rows, never queues a
welcome SMS; result adds `skippedUnknown` (`created` stays 0 for shape
compatibility). Purchaser auto-save (`recordCustomerPurchaseWithDb`,
backfill) untouched. The 2,000 existing zero-purchase rows were **not**
deleted (needs Osijo's explicit yes). Customers UI: new Purchased / No
purchases yet filter chips with counts (`purchaseCounts` from the server),
"Purchased" badge, "Sync Contacts" relabelled "Refresh names from phone"
with copy stating it never adds phone-book contacts. The executor toast now
reads "Checked N contacts: M names filled in for your customers. No new
customers were added." Bulk SMS ALL/ACTIVE_ONLY still includes zero-purchase
contacts — deliberately left unchanged (a seller may legitimately message
their phone book).

## 5. Subscription buy buttons + paused banner

`buyPlan()` returned early when the phone field was empty, setting the only
feedback ("Enter the M-Pesa number…") **below the fold** in the "Buy with
M-Pesa" section, while the tapped card didn't even highlight — from the
seller's seat the tap literally did nothing. No WebView defect was found (the
cards are plain React buttons, `crypto.randomUUID()` is fine over https), so
this was a feedback-placement bug. Fix: the buy message now renders directly
under the status banner, above the plan grids; a tap with no number
highlights the tapped card, shows the message there, scrolls to the phone
field, focuses it, and marks it red (`aria-invalid`, cleared on edit).

Banner fix: the text branched only on `activeSubscription`, so it read "USSD
automation is paused until you subscribe or hold tokens" while showing "150
USSD tokens remaining". It now branches on the server's `canUseUssd` (true
iff active subscription OR tokenBalance > 0): no plan + tokens → green "USSD
automation is running on your tokens."; paused text only when no plan AND
zero tokens.

## 6. Token card, scroll indicators (executor)

The small grey "150 tokens in balance" line is now a large tappable card:
30sp balance number, "USSD tokens · in balance", "N available · M held" (the
split now comes from `GET /api/device/status`'s `ussdAccess`), "1 token = 1
USSD execution. Tap for available vs held, and to buy more." → opens the
Subscription page. `page()` (all native screens) and the drawer ScrollView
keep the vertical scrollbar permanently visible and show a "↓ Scroll for
more" pill while at the top with more below; it hides once the seller
scrolls.

## 7. tel:/mailto:/whatsapp: links in the WebView

`MainActivity.renderWeb()`'s `WebViewClient` now overrides
`shouldOverrideUrlLoading`: `tel:`, `mailto:`, `sms:`, `smsto:`,
`whatsapp:` and `wa.me` https links fire an `ACTION_VIEW` intent and return
`true` (never loaded as pages); a toast appears if no app can handle it.
Website audit: WhatsApp was already `https://wa.me/…` in web code (the
`whatsapp://send/?phone=…` in the screenshot comes from the wa.me redirect
inside the old WebView, which the interceptor now catches both pre- and
post-redirect). Support email now opens Gmail compose over https instead of
`mailto:` (which errored in the WebView). `tel:` links were kept — there is
no https equivalent for dialling, and the interceptor handles them.

## 8. STK AccountReference too long

Shop orders sent the 23-char publicId (`MB-…`) as AccountReference; Daraja's
max is 12 chars (prompt failures 1025 risk). New
`buildStkReference(orderId)` → `MB<orderId>` (e.g. `MB90001`, ≤12 chars);
`initiateDarajaPayment` uses it, `TransactionDesc` shortened to
`Bingwa MB90001`, and `buildStkPayload` now throws on any reference >12
chars. Verified nothing depends on the reference value: STK callbacks match
by `checkoutRequestId`, C2B matching uses amount+phone+time window, and no
storefront copy tells buyers to enter the reference as a BillRefNumber.
Token-purchase reference `ussd-<id>` left as-is (already ≤12 for realistic
ids; the new guard protects it).

## 9. Track-order copy

Removed the leaked internal fragment from the intro; the banner is now
per-state (delivered / checking-your-order for MANUAL_REVIEW+UNKNOWN /
being-sent for paid / pay-prompt only when unpaid / cancelled / failed /
payment-being-checked). The green check icon now only shows for delivered
orders.

## 10. Executor 0.4.3

Version bumped to versionName `0.4.3` / versionCode 20
(`android-executor/app/build.gradle.kts`). Build on the VPS (Gradle cannot
run on this VM), publish `apks/bingwa-executor.apk`, set
`EXECUTOR_VERSION_NAME=0.4.3` / `EXECUTOR_VERSION_CODE=20` in the VPS `.env`
(the `/api/executor/version` endpoint reads those env vars), restart, and
verify the endpoint returns 0.4.3/20 and the public download bytes match.
Phones on 0.4.2 must show the update notice. No live paid test was run in
this phase (needs Osijo's PIN and real money).

## Verification (sandbox)

- `tsc --noEmit`: clean.
- Full test suite: **337/337 passed, 34 files** (324 baseline + 13 new).
  New coverage: paid-but-unknown sends no confirmation (only CHECKING);
  delivered sends confirmation once; duplicate reports do not resend;
  switch-off sends nothing; UNKNOWN → retry → DELIVERED sends both messages
  once on the fresh attempt; retry/mark-delivered gates (wrong status /
  unverified payment / other shop's order all throw); mark-delivered audit
  fields + no token charge; contacts sync creates nothing / enriches only;
  Purchased filter counts; STK reference length + guard; latest-attempt
  screen shown in the orders list and resolution view; device status
  available vs held tokens.
- Production build: passes (`vite build` + esbuild).

## Not verified from the sandbox (needs the real phone / Osijo)

1. The `*180#` menu path for the 250MB 24Hrs offer (5→2→number→2→1) —
   unverified; offer code deliberately left unchanged (open decision 27).
2. The WebView buy-button retest on the real phone (code-path verified
   only).
3. Kotlin compilation (Gradle unavailable here) — the VPS build must treat
   any compile error as blocking.
4. The short `MB<orderId>` STK reference against real Daraja (unit-tested +
   code-verified only); no live STK push was made.
5. No real SMS was sent and no real device ran: delivery-confirmation /
   checking-SMS timing is proven only in the fake-DB tests.
6. Migration 0026 was generated, not applied — it must be applied to live
   TiDB on deploy.
7. WebView rendering of the new Orders/track-order buttons and the
   Gmail-compose link wasn't rendered on a phone.

## Deploy checklist

- [ ] Apply migration 0026 to live TiDB by raw SQL (journal/snapshot
  already reconciled in the repo — no journal work needed).
- [ ] Build executor 0.4.3 on the VPS, publish the APK, set the version env
  vars, restart, verify `/api/executor/version` = 0.4.3/20 and the download
  bytes match.
- [ ] Osijo walks the `*180#` menu once on the phone (executor USSD console
  → "Show the *180# menu", then by hand) and confirms 5→2→number→2→1.
- [ ] Live retest with a real small purchase: pay, confirm the customer gets
  the checking SMS (not a delivery claim) while fulfilment is unknown, and
  the delivery confirmation only after DELIVERED.
- [ ] Ask Osijo whether to delete the 2,000 zero-purchase Customers rows.
