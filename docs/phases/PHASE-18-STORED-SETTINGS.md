# Phase 18 — Stored-Only Advanced Setup Features, Made Real (Bingwa Auto APK port)

Built 2026-12-04 in the local mirror. Branch suggestion for the push step:
`phase-18-stored-settings`, based on `phase-17-support-profile`,
draft PR stacked on PR #6 (no merge).

Phase 16 stored seven Advanced Setup settings with no machinery behind
them and labelled them "Saved — not yet active in this build". This phase
gives six of them real machinery. Only the sender filter stays
stored-only, for a concrete reason stated below — not because the work
was skipped.

## What each setting does now

### Auto-Save Contacts — honoured

When on (the default), a customer row is created automatically at order
creation and when a purchase completes (`recordCustomerPurchaseWithDb`,
called after a verified STK payment and after a matched C2B payment).
When off, no row is created on either automatic path and
`recordCustomerPurchaseWithDb` returns null for an unknown phone — but
an existing customer's totals are still updated, because the toggle stops
auto-saving new people, it does not erase history. Explicit seller
actions always create the row regardless of the toggle: Sync Contacts
from the phone, and scheduling a sale to a phone. A blacklisted number
can never be newly created here: blacklisting requires a row to already
exist, so a blacklisted number always takes the "existing customer"
path.

Enforced in `server/db.ts` (order creation, `recordCustomerPurchaseWithDb`).

### Resolve Masked Numbers — honoured

Safaricom masks the customer number in some M-Pesa payment messages,
e.g. `07123***456`. The APK resolves such a number against the customer
database and contacts. This repo has no SMS intake — payments arrive as
Daraja C2B callbacks carrying the full MSISDN, and the only masked
numbers anywhere in the repo's data flow are the ones a seller pastes
from an M-Pesa message into a search box (customer search, transaction
search). That is where it is wired: a masked query resolves against the
shop's customers by visible prefix AND suffix, only when the setting is
on, and only when exactly one stored phone fits. An ambiguous mask (two
customers share the visible digits) or an unmatched mask matches
nothing — never a guess. With the setting off, a masked query matches
nothing. The uniqueness check happens against the whole customer set
before filtering (`resolveMaskedPhone` in `shared/phones.ts`); the
per-row matchers in `shared/phones.ts` / `shared/transactions.ts` are
necessary but not sufficient on their own, and their comments say so.

Enforced in `server/db.ts` (`listCustomersWithDb`,
`listSellerTransactionsWithDb`).

### Welcome SMS — honoured

When on with text set, one welcome SMS is queued for a customer the
first time they are created — by a completed purchase (first order) or
by a contacts sync from the phone. Once per customer, ever: the
`sellerAutoSms` row (`kind=WELCOME`, `targetKey` = canonical phone)
with its unique index is the idempotency backstop, so a second purchase
or a second sync never sends another. Queued through the Phase 14 Bulk
SMS machinery (a QUEUED single-recipient campaign, SIM Auto), so the
executor sends it on its next idle poll; a paused shop's batch is
withheld until it resumes (Phase 17 gating), and there is no
subscription gate, same as Bulk SMS. Nothing is queued while the switch
is off or the text is empty. Note the bulk consequence the seller
accepts: syncing a large phonebook with Welcome SMS on queues one SMS
per new contact.

Enforced in `server/db.ts` (`recordCustomerPurchaseWithDb`,
`syncDeviceContactsWithDb`, `queueWelcomeSmsWithDb`).

### Global Auto-Confirmation SMS — honoured

When on, one confirmation SMS is queued per order, ever, after a
VERIFIED payment — a Daraja STK callback with resultCode 0, a receipt,
the exact amount and the paying phone, or a matched C2B till payment.
Never on AWAITING_PAYMENT, never on a failed payment, never for an
unmatched or IGNORED (Process Paybill Sales off) payment. A duplicate
callback is a no-op: the first callback already queued it, and the
`sellerAutoSms` row (`kind=CONFIRMATION`, `targetKey=order:<id>`) is
the backstop. The message uses the offer's own confirmation template
when the offer has one enabled, otherwise the APK's standard text from
`offers__4.json` — "Confirmed! You have received {bundle}. Thank you
for choosing us." — with `{bundle}` filled in from the order. Note the
timing: it is sent after verified payment, before USSD fulfilment
completes, which is what the task specified; the APK's wording says
"you have received", which is the APK's own text, kept verbatim.

Enforced in `server/db.ts` (`applyDarajaCallbackWithDb`,
`applyDarajaC2bCallbackWithDb`, `queueOrderConfirmationSmsWithDb`).

### Remote Control — honoured

The website already drives the phone remotely (pause from the Profile
page, Advanced Setup settings pushed in device status). The toggle now
gates that control: when OFF, the website cannot pause or reconfigure
the phone — the pause flag is ignored everywhere automation is handed
out (`claimNextDeviceJob`, Bulk SMS batches, scheduled-sale promotion)
and device status reports `automationPaused=false`, so the executor
keeps working on its own settings. The executor also ignores remote
settings changes while it is off (it keeps the last settings it
accepted; on a fresh phone with no accepted settings yet, the first
check-in's settings become the local baseline and later changes are
ignored). Defaults to ON, which preserves the behaviour sellers already
have.

Enforced in `server/db.ts` (`isAutomationPausedEffectiveWithDb`,
`getDeviceStatusWithDb` — split out from `getDeviceStatus` so tests can
drive it) and in the executor (`ExecutorService.maybeRefreshSettings`,
`MainActivity.applySellerSettings`).

### Cloud Sync — honoured

The phone's uploads to the server: contacts sync and permission
reports. When OFF, the server rejects both (`syncDeviceContactsWithDb`
and `reportDevicePermissionsWithDb` throw, and the device endpoints
answer 403) and the executor skips sending them
(`ExecutorService.maybeReportPermissions`,
`MainActivity.reportPermissionsNow` / `syncContactsNow`). Jobs,
settings and device status still work — Cloud Sync gates uploads only,
not the executor's operation. Defaults to ON, preserving current
behaviour.

Enforced in `server/db.ts`, `server/_core/index.ts`, and the executor.

### Sender filter — STILL STORED-ONLY (and why)

Payments in this repo arrive as Daraja C2B callbacks, which carry no
sender ID — the callback fields are TransID, TransTime, TransAmount,
BusinessShortCode, BillRefNumber, InvoiceNumber, MSISDN and names.
There is no sender to filter. The executor does not observe SMS either:
there is no RECEIVE_SMS receiver and no SMS intake endpoint anywhere
in the repo. Building an SMS payment-detection path (executor SMS
receiver, M-Pesa message parsing, a new matching endpoint that could
mark orders PAID from unauthenticated SMS text) would be a new
payment-confirmation channel that cannot be verified here — no real
SMS, Kotlin uncompiled — and a wrong parse could mark orders paid on
forged text. So the filter stays stored, its badge stays on, and its
Advanced Setup hint already says so. What building it would require is
recorded here for a future phase: an SMS receiver + sender-filtered
intake endpoint + parsing + a real-device verification run.

## Defaults changed — and why (migration 0022)

`remoteControl`, `cloudSync` and `autoSaveContacts` were stored-only in
Phase 16, so their stored defaults (`false`) were arbitrary: no
behaviour was ever attached to them. Now that they gate real behaviour,
the defaults must preserve the behaviour sellers already have — the
website already drives the executor remotely, the executor already
uploads contacts and permission reports, and customers are already
auto-created on orders (Phase 13). So:

- `shared/sellerSettings.ts` defaults for the three are now `true`.
- Migration `0022` changes the three column defaults to `true` AND
  backfills every existing `sellerSettings` row to `true`. A stored
  `false` from the stored-only era never meant "turn this off", because
  off did nothing then; leaving it would silently switch off remote
  control, cloud sync and auto-save for shops that had saved any
  setting. A seller who wants any of them off can still turn it off —
  the toggles are real now, not decorative.
- `welcomeSms`, `globalAutoConfirmationSms`, `resolveMaskedNumbers`
  stay default `false`: off means "send nothing / resolve nothing",
  which preserves current behaviour exactly.

## Verification

Run in the mirror (`npm install --legacy-peer-deps`; `node_modules/`,
`package-lock.json`, `dist/` removed afterwards):

- `npx vitest run` — **29 test files, 283 tests, all passed** (254
  after Phase 17 + 29 new: 5 in `shared/phones.test.ts`, 24 in
  `server/stored-settings.test.ts`, reusing the Phase 17 in-memory
  Drizzle fake).
- `npx tsc --noEmit` — **0 errors**.
- `npm run build` — **passes** (8.17 s).

Tests cover: auto-save on/off at purchase completion and at order
creation, totals still updating for an existing customer with auto-save
off, welcome once-per-customer from purchases and from contacts sync,
welcome off/empty-text, auto-SMS idempotency and the blacklisted
exclusion, confirmation after verified STK and matched C2B payments
(including the offer's own template), confirmation absent on failed /
unpaid / unmatched / IGNORED payments, duplicate callbacks queueing
nothing twice, masked search unique / ambiguous / off in customers and
transactions, remote-control pause gating (claim + device status) with
the pause ignored when off, cloud-sync rejection of both uploads when
off and acceptance when on, and the stored-only list now being exactly
`["senderFilter"]`.

Bugs found by the tests and fixed in this phase (not left open):

- **Ambiguous masks matched.** The first implementation checked each
  customer row against the mask in isolation, so a mask shared by two
  customers matched both. The uniqueness check now happens against the
  whole customer set before filtering, in both search paths.
- **Two test mistakes, not production bugs:** the order-creation tests
  read `created.publicId`, but the public order-status shape calls it
  `reference`; and a masked-search test used suffix `456` for a number
  that ends in `678`. Both fixed in the tests only.

## Not verified — must happen before merge

- **Kotlin not compiled.** No Android SDK in this environment. Run
  `./gradlew assembleDebug` in `android-executor/` and confirm the app
  starts, the service still polls, remote-control-off freezes settings,
  and cloud-sync-off stops permission/contact uploads.
- **No live-database check.** `pnpm db:push` for migration 0022 has not
  been run; `drizzle/meta` was not regenerated (needs `DATABASE_URL`).
  The migration's backfill (`UPDATE sellerSettings SET ... = true`)
  deserves a check on a copy of real data before it runs on production.
- **No real SMS was sent from a phone here.** Verify on a real device
  with the executor installed: a first purchase queues one welcome SMS
  (when on) and one confirmation SMS after a verified payment, neither
  repeats on a second purchase or a duplicate callback, a welcome SMS
  is not sent to a blacklisted number, and a masked search resolves
  only with the setting on.
- The sender filter is still stored-only (see above).
