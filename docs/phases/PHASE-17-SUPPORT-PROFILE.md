# Phase 17 — Support & Help + Profile (Bingwa Auto APK port)

Built 2026-12-04 in the local mirror. Branch suggestion for the push step:
`phase-17-support-profile`, based on `phase-16-permissions-advanced-setup`,
draft PR stacked on PR #6 (no merge).

## What was built

### Support & Help — `client/src/pages/SellerSupport.tsx` (`/seller/support`)

- **FAQ (11 Q&As)**, each written from what the repo actually does, with a
  link to the page that answers it in the product:
  buying plans/tokens (Daily KES 20 / Weekly KES 120 / Monthly KES 400;
  token packs 150/KES 30, 300/KES 50, 600/KES 100; STK Push, activation
  only from a verified Daraja callback); what happens when a plan expires;
  the 1-token-per-DELIVERED rule; importing offers and the default catalog
  (29/30 offers — ts3 rejected for its malformed USSD code); what
  EXECUTED means for a scheduled sale (payment requested, not delivered);
  Bulk SMS carrier charges and the 2,000-recipient cap; what "Unmatched"
  means; platform fees vs earnings; what each permission does; why
  signing out stops automation; what "Saved — not yet active in this
  build" means in Advanced Setup.
- **Contact:** WhatsApp `https://wa.me/254702064973` — the APK's own
  support number, verified in `~/workspace/bingwa-work/apk-analysis.md`.
  "Report a problem" opens the same chat with a pre-filled message.
  There is no backend ticketing system in this repo, so none was
  invented; the page says so.
- **Setup guide section** on the same page, driven by
  `seller.profile.setupGuide`.

### Guided-setup banner — Dashboard + Support page

`shared/setupGuide.ts` (`computeSetupGuide`) turns live server data into
7 steps, each linking to the page that fixes it:

| Step | Done when | Otherwise |
|---|---|---|
| Pair your executor phone | an active device link exists | To do |
| Enable the USSD automation service | the phone reported accessibility granted | To do if reported off; **Check manually** if no phone ever reported |
| Grant the executor permissions | any phone reported permission states | Check manually |
| Add your data plans | catalogue has ≥ 1 offer | To do |
| Buy a plan or tokens | shop can use USSD (active plan or tokens) | To do |
| Set your till number | till number set | To do |
| Set your C2B shortcode | shortcode set | To do |

No step is ever guessed: the website cannot see Android settings until
the executor reports them, so unreported steps say "Check manually".
The Dashboard shows the banner (done count + next step) while any step
is unfinished; it is dismissible per browser (localStorage) and hidden
entirely once all steps are done.

### Profile — `client/src/pages/SellerProfile.tsx` (extended, `/seller/profile`)

The existing profile (shop name, contact email, support phone, password
card) is unchanged. Added an **Automation** card:

- Shows the current state (running, or paused since a timestamp).
- **Pause automation / Resume automation** — sets the persisted
  `storefronts.automationPaused` flag via `seller.profile.setAutomationPaused`.
- **Sign out & pause automation** — sets the flag, then ends the web
  session with the repo's existing `auth.logout`, then redirects to
  `/login`. This is the APK's Profile sign-out behaviour.
- The page states plainly that signing back in does **not** resume
  automation, and that the drawer's plain Sign out ends only the web
  session and leaves automation as it is.

### The pause, server-side

Migration `drizzle/0021_support_profile.sql`: `storefronts.automationPaused`
(boolean, default false) + `automationPausedAt` (timestamp, nullable).

While paused, the server hands out **no automation at all**:

- `claimNextDeviceJob` returns `{ job: null, blockedReason: "AUTOMATION_PAUSED" }`
  — checked before the subscription gate, so a paused shop stays paused
  even with an active plan. (`claimNextDeviceJob` was split into
  `claimNextDeviceJobWithDb` + a thin wrapper, the pattern Phases 13–16
  use; behaviour is otherwise unchanged.)
- `nextBulkSmsBatchWithDb` returns an empty batch; the campaign stays
  QUEUED/RUNNING and resumes when the seller does.
- `promoteDueScheduledSalesWithDb` leaves due sales PENDING with
  `blockedReason: "AUTOMATION_PAUSED"` (counted as blocked, not failed).
  They are never failed or cancelled by a pause, and nothing is dialled.
- `GET /api/device/status` now returns `automationPaused`, so the
  executor can show it.

### Executor (Kotlin, not compiled — no Android SDK here)

- `DeviceApi.kt`: `DeviceStatus.automationPaused` parsed from status.
- `DeviceJob.kt`: `NextJobResponse.blockedReason` documented for
  `AUTOMATION_PAUSED`.
- `ExecutorService.kt`: on `AUTOMATION_PAUSED` it shows "Automation
  paused from the website — resume it on your Profile page", never dials,
  and never sends bulk SMS (the server already returns no batch).
- `MainActivity.kt`: an "Automation paused" banner, shown before the
  subscription banner, linking to the website Profile page.

### Routes / nav

- `/seller/support` (lazy route in `App.tsx`), "Support & Help" in the
  seller nav, and the header's headphones button now opens Support &
  Help instead of seller onboarding. Dashboard shortcuts gained a
  Support & Help card.

## Verification (run in the mirror)

- `npm install --legacy-peer-deps` — exit 0 (no `pnpm-lock.yaml` in the
  mirror). `node_modules/`, `package-lock.json` and `dist/` removed
  afterwards.
- `npx vitest run` — **28 test files, 254 tests, all passed** (236 after
  Phase 16 + 18 new: 4 in `shared/setupGuide.test.ts`, 14 in
  `server/support-profile.test.ts`, reusing the Phase 16 in-memory
  Drizzle fake).
- `npx tsc --noEmit` — **0 errors**.
- `npm run build` — **passes** (7.76 s).

New tests cover: pause set/clear with timestamp and per-storefront
isolation; profile contents; claim blocked with `AUTOMATION_PAUSED`
(including pause winning over an active subscription) and unblocked
after resume; bulk-SMS batch withheld while paused and handed out after
resume; scheduled sale left PENDING while paused and promoted after
resume; setup-guide all-done, fresh-shop (accessibility "manual", never
guessed), and reported-off vs reported-on accessibility.

## Deliberately left out / not verified

- **Kotlin not compiled.** No Android SDK in this environment. Before
  merge, run `./gradlew assembleDebug` in `android-executor/` and
  confirm the app starts, the paused banner appears, and the service
  notification shows the paused message.
- **No live-database check.** `pnpm db:push` for migration 0021 has not
  been run; `drizzle/meta` was not regenerated (needs `DATABASE_URL`).
- **No real-device sign-out/pause run.** Verify on a real phone:
  sign out from Profile and confirm the executor stops claiming jobs
  and stops Bulk SMS batches; sign back in and confirm automation is
  still paused; resume from Profile and confirm jobs flow again.
- **WhatsApp link not clicked here.** It opens an external app; the URL
  is the APK's number from the analysis, not a number invented here.
- **No Call Support button.** The APK lists one, but no Bingwa support
  phone number is recorded anywhere in the repo or the analysis — only
  the WhatsApp number — so no number was invented.
- The header drawer's plain Sign out intentionally does **not** pause
  automation; only the Profile page's sign-out does. This is documented
  on the Profile page and in the phase doc.
- `docs/OPEN_DECISIONS.md` and `TODO.md` / roadmap updates are left for
  the push/merge step, as in prior phases.
