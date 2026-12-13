# Phase 49 — M-PESA inbox, OFFERS reply, verified senders, USSD/app settings

Osijo sent Bingwa Auto videos and asked to add every feature missing
from our app. Phase 49 ports the executor M-PESA inbox + Rerun, the
OFFERS auto-reply, Verified Senders filtering, the USSD/app settings
screens and the Eddy Pay token field. Executor bumped to 0.4.7
(code 24); the APK build happens on the VPS with the deploy.

## Money-safety boundary (read first)

A synced SMS is **evidence for the seller to read, never a verified
payment**. SMS sender IDs can be spoofed and text can be forged, so
inbox sync and Rerun **never mark an order paid, never credit tokens
and never queue delivery**. Rerun does exactly one of:

- **MATCH_VERIFIED** — the message's receipt code matches a payment the
  server already verified (stored till-payment callback or SUCCESS
  payment row, the same verified path as live till matching). The
  message is linked to that order; no money state changes.
- **FLAG_MANUAL_REVIEW** — amount + payer phone match exactly one
  waiting order. The message is flagged `RERUN_QUEUED` with the order
  attached and a plain note telling the seller to confirm the payment
  themselves. The order itself is untouched, so a real payment callback
  can still match it later.
- **FLAG_AMBIGUOUS / NO_MATCH / NOT_A_PAYMENT** — nothing is picked,
  nothing changes, the note says why.

Rerun is idempotent: a matched message stays matched, re-flagging keeps
the same order. Every rerun by a signed-in seller writes an audit event.

## What was added

### Server + shared
- `mpesaInboxMessages` table + migration **0032** (also all new
  sellerSettings columns and `storefronts.organization`). Dedupe hash
  unique per storefront, so the live receiver and the missed-messages
  scan can both report the same SMS safely.
- `shared/mpesaInbox.ts` — tested M-PESA SMS parser (receipt, whole-KES
  amount, payer phone, received/sent/paid kind), verified-sender
  matching, dedupe key, pure Rerun decision, OFFERS keyword/rate-limit/
  reply builder, secret masking, retention cutoff, client-metrics
  buckets.
- Device endpoint `POST /api/device/mpesa-inbox` (pairing-token auth,
  batch ≤200). Gates: Cloud Sync and the new Sync M-PESA messages
  switch (403 with a plain reason when off). The verified-sender filter
  is re-checked server-side — a tampered client cannot inject messages
  from other senders. Auto-delete retention runs on sync.
- tRPC `seller.inbox.list` (search) / `seller.inbox.rerun`, tenant-scoped.
- Device status now carries the OFFERS reply text (published plans +
  till/paybill + support phone, organisation header when set) for the
  phone to cache. The Eddy Pay token inside settings is masked
  (`••••last4`) everywhere it leaves the server.
- Customers list carries a client-metrics `insight` bucket from the
  shop's new/churn thresholds; the Customers page shows New client /
  Churn risk badges. Dashboard overview gained a Last 30 days range and
  opens on the shop's Home data range.

### Settings (Advanced Setup + executor, same row both ways)
- **Verified senders** list editor (chips + add). Default
  `MPESA,SAFARICOM,BINGWA-PAY,334`; migration 0032 moves rows still
  holding the old stored-only default `MPESA,Paybill` to the new
  default (it was never active; an explicit later save is kept).
  Sender IDs may contain hyphens now.
- Toggles: Sync M-PESA messages, Scan missed messages on launch,
  OFFERS auto-reply — all default **off**.
- USSD: retry delay (executor waits before re-dialling a retry), key
  input delay (dialog settle time before auto-close), auto-close
  dialogs (default on = current behaviour), notify on processing
  (default on), notify on failed, vibration.
- App: theme Light/Dark/System (executor palette swaps; website applies
  the dark class to themed components — shop pages keep their colours),
  home data range, auto-delete days (0 = off; inbox rows server-side,
  executor log on the phone), new/churn client days, save clients to
  phone contacts (payer number from a synced payment SMS, only with
  WRITE_CONTACTS granted), phone notifications gate for alert notices.
- **Stored-only, labelled in the UI**: week start, signature learning
  number, Eddy Pay token. Eddy Pay is **not connected** — no endpoint
  is called or invented; the token is stored server-side, only ever
  returned masked, excluded from backups, and saving the masked value
  back keeps it (empty clears it).
- Profile gains an **Organization** field, used in the OFFERS reply
  header when set.
- Permissions page + device permission reports gained Read SMS /
  Receive SMS rows.

### Executor (0.4.7 / code 24, code only — not compiled here)
- `READ_SMS` + `RECEIVE_SMS` (+ `WRITE_CONTACTS`, `VIBRATE`) declared;
  runtime permission is asked only when an SMS feature is on, with rows
  on the Device screen like the existing permissions.
- `SmsReceiver` (multipart-aware): verified-sender messages sync to the
  inbox; an OFFERS text from a customer gets the cached price-list
  reply, max once per hour per sender, never to a verified sender.
- Missed-messages scan on launch (last 7 days, verified senders only,
  server dedupes) when the setting is on.
- Settings + OFFERS text are cached on every status fetch so the
  receiver works while the app is closed or briefly offline.
- USSD settings applied in the service/accessibility layer; failure
  alerts + vibration; local log file with share (redacted: phone
  numbers masked, token-like strings removed) and clear in App
  settings; theme palette applied from settings (cached at startup).

## Defaults
Every new switch preserves current behaviour: inbox sync, missed scan,
OFFERS reply, failure alerts, vibration, contacts write all off; retry
and key delays 0; auto-close and processing notice on; theme System;
auto-delete off. Token prices untouched. Customer copy never names
payment plumbing; the OFFERS reply says "You will pay using Mpesa."

## Tests
`shared/mpesaInbox.test.ts` (parser, sender filter, dedupe, rerun
idempotency/never-pays, OFFERS reply + rate limit, masking, retention,
client metrics) and Phase 49 settings-validation cases in
`shared/sellerSettings.test.ts`. Typecheck and client build clean.

## Not verified
- Kotlin was **not compiled** (no Android SDK build in this
  environment; APK build happens on the VPS). Written to match existing
  code style/imports; needs a real-device run: SMS permission flow,
  live receiver, missed scan, OFFERS reply, theme swap, log share.
- DB write paths (inbox sync/rerun, retention delete) typechecked and
  logic-tested via the pure decision functions, not run against MySQL.
- Migration 0032 generated with drizzle-kit (snapshot + journal
  included), not applied anywhere yet.
