# Phase 14 — Bulk SMS (Bingwa Auto APK port)

Bulk SMS from the APK's Bulk SMS screen: compose one message from a
template, pick recipients from the seller's customers, choose a SIM, and
send it from the executor phone. Campaigns queue on the server; the
executor polls for batches and reports each recipient outcome, so the web
page shows live progress and per-recipient results.

## How it works end to end

1. The seller opens **/seller/bulk-sms** (nav: "Bulk SMS") and follows the
   APK's three steps:
   - **(1) Compose Message** — pick one of 5 templates or write a custom
     message. Live character count and SMS parts per recipient. The Send
     button stays disabled until a message is written (the APK's
     "Write a message first" gate), and the server rejects an empty message
     and any message over 5 SMS parts.
   - **(2) Choose Recipients** — All Customers / Active Only / Current
     Filter (search + status) / Manual Selection (search + checkboxes).
     The resolved recipient count is shown live via a preview query.
     Blacklisted customers are always excluded, and the count excluded is
     shown.
   - **(3) Send** — SIM to Use: Auto (the seller-selected line) / SIM 1 /
     SIM 2, recipient count, total SMS estimate, and the carrier-charges
     note ("SMS charges apply per recipient, charged by your carrier").
2. `seller.bulkSms.create` resolves recipients server-side (never trusting
   the browser's list), inserts one `bulkSmsRecipients` row per recipient
   (unique per campaign + phone), and returns the campaign in status
   `QUEUED` with `recipientCount`. Cap: 2,000 recipients per campaign.
3. The executor's foreground service polls `GET /api/device/next-bulk-sms`
   (pairing-token auth) whenever it is idle between USSD jobs. The server
   hands out the oldest `QUEUED`/`RUNNING` campaign in batches of 20
   recipients and marks the campaign `RUNNING` on the first batch.
4. `BulkSmsSender` sends each SMS via Android `SmsManager` for the chosen
   subscription (AUTO = seller-selected line, SIM1/SIM2 = that slot's
   subscription; a missing SIM reports every recipient `FAILED` with the
   reason), waiting 1 second between sends to avoid carrier throttling,
   then reports each outcome via `POST /api/device/bulk-sms-report`
   (`SENT`/`FAILED` + error). Reports are idempotent per campaign + phone:
   a retried report returns `duplicate: true` and changes nothing.
5. When no `PENDING` recipients remain, the campaign becomes `COMPLETED`
   with `sentCount`/`failedCount`. The web page polls the campaign detail
   every 5 s while it is `QUEUED`/`RUNNING` and shows per-recipient
   results. A `QUEUED`/`RUNNING` campaign can be cancelled: remaining
   `PENDING` recipients become `SKIPPED` and the campaign `CANCELLED`.

**Honest reporting:** "SENT" means the phone handed the message to the
carrier, not that the customer received it. Delivery receipts are not
collected, and nothing in this phase claims a delivery.

## Templates

Defined in `shared/sms.ts` as `SMS_TEMPLATES`. The first three texts are
verbatim from the APK; Follow Up and Thank You are new texts written in
the same style (the APK showed the names but no verbatim text was
available) and are marked as new in the code.

| Key | Label | Text |
| --- | --- | --- |
| `data` | Data Bundles Available | Hi! We have affordable data bundles starting from KES 19 for 1 hour. Reply or call us to purchase. |
| `minutes` | Minutes Bundles Available | Hi! Get affordable call minutes bundles from KES 22. Reply or call us to purchase. |
| `sms` | SMS Bundles Available | Hi! SMS bundles available from KES 5 for 20sms. Reply or call us to purchase. |
| `follow_up` | Follow Up *(new)* | Hi! Just following up — our data, minutes and SMS bundles are still available. Reply or call us to order. |
| `thank_you` | Thank You *(new)* | Thank you for buying from us! We appreciate your business. Reply or call us any time you need a bundle. |

Templates render `{shopName}` / `{bundle}` placeholders when present
(`renderSmsTemplate`).

## SMS part counting (`shared/sms.ts`)

- GSM 7-bit: 160 chars for the first part, 153 per part after. Characters
  in the GSM extension table (`^ { } \ [ ~ ] | €`) count as 2 septets.
- Anything outside the GSM 7-bit alphabet (e.g. emoji, accented letters
  outside the table): UCS-2, 70 chars for the first part, 67 per part
  after. Length is counted in code points, so an emoji is one character.
- `countSmsParts` returns `{ characters, parts, charsPerPart, encoding }`.
- `validateBulkSmsMessage` rejects an empty message ("Write a message
  first.") and a message over `MAX_SMS_PARTS = 5` parts. `MAX_BULK_SMS_RECIPIENTS = 2000`, `BULK_SMS_BATCH_SIZE = 20`.

## Decisions

- **Executor-side sending, not Africa's Talking.** The server never sends
  SMS. `.env.example` has Africa's Talking keys commented out, there are
  no credentials for it, and it cannot be verified here — the same
  reasoning as `docs/OPEN_DECISIONS.md` decision 23 (phone-side M-Pesa
  SMS). Sending from the executor phone matches the APK, which sends from
  the seller's own phone and SIM. If Africa's Talking (or another
  provider) is ever wired up, it should be a separate phase with real
  credentials and a verified send.
- **No USSD token debit for SMS.** Tokens are 1 per USSD execution
  (Phase 12). SMS is charged by the carrier per message, so no token is
  debited and no token balance changes.
- **No subscription gate on Bulk SMS.** The APK gates Quick Dial and USSD
  automation on an active subscription, not Bulk SMS. A seller without a
  subscription can still send bulk SMS (and still pays the carrier).
- **SIM selection is Bulk-SMS-only.** The `simSlot` chosen for a campaign
  is stored on the campaign and does not change the seller's USSD
  execution SIM (`executeSim` on offers) or the selected line in
  `SimLines`.
- **Blacklisted customers are always excluded** from every filter,
  including Manual Selection, and the excluded count is returned so the
  UI can show it. This matches the Phase 13 rule that blacklisted
  customers are never contacted by automation.

## Files

| File | Purpose |
| --- | --- |
| `shared/sms.ts` | Templates, part counting, validation, constants |
| `shared/sms.test.ts` | Part-count boundaries, extension chars, UCS-2, template rendering, validation |
| `drizzle/schema.ts` | `bulkSmsCampaigns` + `bulkSmsRecipients` tables and types |
| `drizzle/0019_bulk_sms.sql` | Migration (numbered after Phase 13's 0018) |
| `server/db.ts` | Phase 14 section: recipient resolution, create/preview/list/get/cancel, next-batch + report |
| `server/routers.ts` | `seller.bulkSms.*` (previewRecipients, create, list, get, cancel) |
| `server/_core/index.ts` | `GET /api/device/next-bulk-sms`, `POST /api/device/bulk-sms-report` |
| `client/src/pages/SellerBulkSms.tsx` | 3-step compose / recipients / send page + campaign progress and history |
| `client/src/App.tsx` | `/seller/bulk-sms` route |
| `client/src/components/SiteHeader.tsx` | "Bulk SMS" seller nav item |
| `android-executor/.../AndroidManifest.xml` | `SEND_SMS` permission |
| `android-executor/.../api/DeviceApi.kt` | `nextBulkSms()` / `reportBulkSms()` + `BulkSmsBatch` data classes |
| `android-executor/.../sim/SimLines.kt` | `subscriptionIdForSlot(slotIndex)` |
| `android-executor/.../sms/BulkSmsSender.kt` | SmsManager sending, SIM resolution, 1 s delay, per-recipient reporting |
| `android-executor/.../executor/ExecutorService.kt` | Send one bulk SMS batch per idle poll / after each USSD job |
| `android-executor/.../MainActivity.kt` | `SEND_SMS` startup permission + permission row |
| `server/bulk-sms.test.ts` | Recipient resolution, gates, batching, idempotency, completion, cancel |

## Verification

Run in the mirror (see MANIFEST.md for exact commands and results):

- `npx vitest run shared/sms.test.ts server/bulk-sms.test.ts` — template
  and part-count unit tests plus server tests against the in-memory
  Drizzle fake (copied from the Phase 13 test file, extended so
  `inArray` evaluates as `col in (val, val, ...)`).
- `npx tsc --noEmit`
- `npm run build`

## Not verified (before merge)

- No live-database check: `pnpm db:push` for migration 0019 has not been
  run, and `drizzle/meta` was not regenerated (needs `DATABASE_URL`).
- Kotlin was not compiled: no Android SDK in this environment, so run
  `./gradlew assembleDebug` in `android-executor/` and confirm the
  service still starts and the SEND_SMS permission row appears.
- No real SMS was sent from a phone here. Verify on a real device with
  the executor installed: create a 2-recipient campaign (one SIM 1, one
  SIM 2 if available), confirm both phones receive it, confirm the web
  progress goes QUEUED → RUNNING → COMPLETED with sent counts, re-send a
  report (duplicate) and confirm counts do not move, cancel a queued
  campaign and confirm the rest are SKIPPED, and confirm a campaign sent
  without a subscription still sends.
- The 2,000-recipient cap and 20-per-batch polling were tested only
  against the in-memory fake, not against a real executor loop.
