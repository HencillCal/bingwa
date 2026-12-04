# Phase 16 — Permissions + Advanced Setup (Bingwa Auto APK port)

Built 2026-12-04 in the local mirror. Branch suggestion for the push step:
`phase-16-permissions-advanced-setup`, based on `phase-15-transactions-dashboard`,
draft PR stacked on PR #5 (no merge).

## What the APK has

- **Permissions screen:** Phone / SMS / Phone-state, USSD calls, Auto-Save
  Contacts, Screen automation, Unrestricted Battery, plus "Open App Info".
- **Advanced Setup:** SIM to run USSDs, Till Notification Line, USSD timeout
  40s, sender filter MPESA,Paybill, Process Paybill Sales, Delay After
  Payment, Auto-Retry, Speed Slow/Normal/Fast/Ultra, Remote Control /
  Cloud Sync, Keep Screen On, Auto-Save Contacts, Resolve Masked Numbers,
  Welcome SMS, Global Auto-Confirmation SMS.

## Permissions page — `/seller/permissions`

The website **cannot** check or grant Android permissions, so it never
pretends to. The executor phone reports its own states to
`POST /api/device/permissions-report` (pairing-token auth, stored as JSON
on `deviceLinks.permissionState`), and the page shows the last reported
state per paired phone — Granted / Not granted / **Unknown** (never
reported). A Refresh button re-reads the last report; the page says
plainly that a fresh report comes from opening the Bingwa app on the
phone. The executor reports on every status check-in (MainActivity) and
whenever a state changes while the foreground service runs
(ExecutorService), so a grant made on the phone shows up without any
action on the website.

One row per permission the executor actually needs:

| Permission | What breaks without it |
|---|---|
| USSD accessibility service | No USSD automation at all — paid orders are never dialled |
| Phone calls (CALL_PHONE) | The phone cannot place the calls that run USSD codes |
| SMS sending (SEND_SMS) | Every Bulk SMS recipient fails |
| Phone state (READ_PHONE_STATE) | The app cannot see SIM lines, so it cannot pick a line to dial on |
| Phone numbers (READ_PHONE_NUMBERS) | The app cannot read the phone's own number |
| Contacts (READ_CONTACTS) | Sync Contacts cannot read names from the phonebook |
| Unrestricted battery | Android may stop the executor in the background; orders wait until the app is opened |
| Notifications | No executor progress visible; dialling still works |

Each row says what breaks and how to grant it on the phone. The executor
does **not** use draw-over-apps (overlay) permission — it never draws over
other apps — so it is not listed; the page says so instead of showing a
row that could never be granted.

## Advanced Setup — `/seller/advanced-setup`

One `sellerSettings` row per storefront (migration `0020`), edited on the
website via `seller.settings.get` / `seller.settings.update` (tenant-scoped,
validated server-side in `shared/sellerSettings.ts`: timeout 10–120s,
delay 0–300s, retry cap 0–5, sender IDs 1–11 letters/digits, max 10).
A shop with no row behaves exactly as the defaults, and every default was
chosen to preserve current behaviour — nothing changes until the seller
saves a setting.

### Settings honoured today

| Setting | Default | Honoured by |
|---|---|---|
| SIM to run USSDs (Auto / SIM 1 / SIM 2) | Auto | Executor: default line when the seller has not picked one in the app; a plan's own SIM always wins |
| USSD timeout | 40s (APK default) | Executor: `UssdController.execute` timeout (was hard-coded 45s) |
| Speed (Slow/Normal/Fast/Ultra) | Normal | Executor: poll interval 30s / 15s / 8s / 5s (Normal = the old 15s) |
| Delay after payment | 0s | Executor: waits this long after a job is claimed before dialling |
| Auto-retry + limit | On, cap 5 | Server `reportDeviceJob`: retries only when the offer allows them AND the shop allows them, capped at the smaller of the two limits. Cap 5 is the per-offer maximum, so the default never lowers an offer's own limit |
| Process Paybill Sales | On | Server C2B matching: when off, a till payment is still recorded but marked IGNORED and never marks an order PAID. The UI warns that orders then stay awaiting payment |
| Keep Screen On | Off | Executor MainActivity: `FLAG_KEEP_SCREEN_ON` while the app is open |

### Settings stored only — labelled, never pretended

These are saved and shown with a **"Saved — not yet active in this build"**
badge, because there is no machinery behind them yet:

| Setting | Why it cannot be honoured yet |
|---|---|
| Sender filter (MPESA,Paybill) | Payments are matched from Daraja C2B callbacks, not from SMS — there is no SMS payment check to filter |
| Remote Control / Cloud Sync | No remote-control or cloud-sync service exists in this build |
| Auto-Save Contacts | Customers are created from orders / contacts sync (Phase 13); no auto-save trigger exists |
| Resolve Masked Numbers | No masked-number source exists; C2B callbacks carry the full MSISDN |
| Welcome SMS (+ text) | No automatic send trigger exists in this build |
| Global Auto-Confirmation SMS | Per-offer confirmation fields exist (Phase 11) but no code sends confirmation SMS today |

"Till Notification Line" from the APK list is not a setting here: the
till is configured on the Till & payments page (`SellerTill.tsx`, Daraja
C2B shortcode), which is the repo's equivalent.

## Verification

Run in the mirror (`npm install --legacy-peer-deps`; `node_modules/`,
`package-lock.json`, `dist/` removed afterwards):

- `npx vitest run` — **26 test files, 236 tests, all passed** (214 after
  Phase 15 + 22 new: 11 in `shared/sellerSettings.test.ts`, 11 in
  `server/settings.test.ts`).
- `npx tsc --noEmit` — **0 errors**.
- `npm run build` — **passes** (6.56 s; `SellerPermissions` and
  `SellerAdvancedSetup` chunks emitted).

Tests cover: defaults incl. the retry-cap-5 default, validation
rejections (out-of-range timeout/delay/retry, bad speed/SIM, invalid
sender filter, unknown keys), sender-filter normalisation, tenant
isolation (shop 1 settings never leak to shop 2), insert-then-update
round-trip (one row per shop), permission report storage + overwrite +
unknown-device rejection, corrupt permission JSON treated as Unknown.

## Not verified — must happen before merge

- **Kotlin not compiled.** No Android SDK in this environment. Run
  `./gradlew assembleDebug` in `android-executor/` and confirm the app
  still starts, the service still polls, and the new settings apply.
- **No live-database check.** `pnpm db:push` for migration 0020 has not
  been run; `drizzle/meta` was not regenerated (needs `DATABASE_URL`).
- **No real-device permission flow tested.** Verify on a real phone:
  grant/revoke a permission in Android Settings and see the Permissions
  page change after the app checks in; change Speed to Ultra and watch
  the poll interval shorten; set a USSD timeout and a delay after
  payment and see a job honour them; switch Process Paybill Sales off
  and confirm a till payment is recorded IGNORED and its order stays
  awaiting payment, then switch it back on.
- The stored-only settings need their features built (remote control,
  cloud sync, SMS payment detection, welcome/confirmation sending)
  before their badges can come off — that is future work, not this phase.
