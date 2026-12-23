# Project TODO and Progress

## Phase 0 — Repository inspection and project blueprint — COMPLETE

- [x] Repository and environment are inspected, including the initialized project, Node.js, pnpm, Git, Docker, database client availability, Redis client availability, and configured managed database environment.
- [x] Access to the supplied reference website is checked and observable customer-facing functionality is recorded without treating dynamic loading as proof of an underlying API.
- [x] Architecture documentation describes customer storefronts, seller dashboard, super-admin dashboard, tenant isolation, catalogue separation, payment/fulfilment boundaries, and the current infrastructure constraints.
- [x] Requirements documentation preserves the requested actors, storefront behavior, seller behavior, admin behavior, phone and price rules, state separation, payment safety, fulfilment safety, and testing expectations.
- [x] External dependencies and unresolved choices are recorded in `docs/OPEN_DECISIONS.md`.
- [x] A phased roadmap and explicit stop gates are recorded.
- [x] `AGENTS.md` records the permanent phase discipline and safety rules.
- [x] Phase 0 evidence is recorded in `docs/phases/PHASE-0.md`.
- [x] Documentation consistency is checked before Phase 0 is marked complete.

## Phase 1 — application foundation and design system — COMPLETE

- [x] Establish the approved application foundation and development scripts.
- [x] Configure environment-variable documentation without committing credentials.
- [x] Create the application shell, responsive navigation, typography, spacing, colour tokens, and accessible focus states.
- [x] Create a professional landing page that explains the mobile-commerce platform without claiming real catalogue, payment, or fulfilment behavior.
- [x] Maintain the route manifest for the current page set.
- [x] Run the TypeScript check and production build.
- [x] Record implementation evidence and checkpoint the completed phase.

## Phase 2 — demo-data customer storefront — COMPLETE

- [x] Add a seller-specific storefront route with seller name, slug, open status, support contact, and clearly labelled development data.
- [x] Let customers browse Data, SMS, and Minutes packages with seller-specific demo prices, quantity/value, validity, search, and category filtering.
- [x] Let customers select one package and see it in an order panel with its current demo price and package details.
- [x] Accept Kenyan paying and receiving numbers, allow the receiving number to match the paying number, normalize valid numbers to international format, and show validation feedback for invalid numbers.
- [x] Provide an order review and clearly labelled mock STK Push flow that never collects an M-Pesa PIN, sends real money, confirms payment, or claims fulfilment.
- [x] Maintain the route manifest for `/`, `/samirdatasolutions`, and `/404`.
- [x] Run the TypeScript check, production build, and storefront runtime validation.

## Phase 3 — persistence and authentication foundation — COMPLETE

- [x] Add additive managed-database tables for users, storefronts, catalogue products, seller offers, orders, order items, and Daraja transaction records.
- [x] Preserve Manus OAuth and use the project owner bootstrap as the initial admin; support `user`, `seller`, and `admin` application roles.
- [x] Expose a protected account order-history API scoped to the authenticated user and never return another user’s orders.
- [x] Add a customer order-history page with a real login entry point, private empty state, and separate order/payment status presentation.
- [x] Keep real Daraja initiation, callback processing, admin catalogue operations, and order creation for their later phases.
- [x] Run diagnostics, migration validation, build, and protected-route runtime checks.

## Phase 4 — authentication and seller onboarding — COMPLETE

- [x] Preserve Manus OAuth sessions and enforce application roles for customer, seller, and admin actors.
- [x] Let an authenticated user submit one seller onboarding application with store name, unique slug, support phone, and review status.
- [x] Let an admin review applications and approve, reject, suspend, or reactivate seller access.
- [x] Create an approved seller membership and draft storefront only from an authorized admin decision; never trust a browser-supplied seller or user identifier.
- [x] Protect seller onboarding/dashboard and admin seller-review routes with server-side role and membership checks.
- [x] Ensure suspended or unapproved sellers cannot access seller-protected data or routes, while admins retain authorized review access.
- [x] Run authorization tests, migration validation, TypeScript diagnostics, production build, and protected-route runtime checks.

## Phase 5 — seller dashboard and catalogue management — COMPLETE

- [x] Add an active-membership seller dashboard route with server-side authorization and seller-scoped data only.
- [x] Let an approved seller update storefront name, support phone, and draft/open/paused status without changing ownership or slug.
- [x] Let a seller create and manage seller-owned package definitions with category, name, value, validity, description, KES price, and availability.
- [x] Let a seller update price/availability and safely disable an offer without deleting historical order snapshots.
- [x] Show seller-scoped catalogue, order, payment, fulfilment, and summary states; empty operational states must be explicit rather than fabricated.
- [x] Add tenant-isolation tests for seller catalogue reads/writes and protected dashboard access.
- [x] Run migration validation, TypeScript diagnostics, tests, production build, route/runtime checks, and document the Phase 5 stop gate.

## Phase 6 — customer orders and checkout orchestration — COMPLETE

- [x] Add versioned public/storefront catalogue and checkout procedures that resolve an active seller storefront by slug.
- [x] Validate Kenyan paying and receiving numbers on the server and normalize them to international format.
- [x] Recalculate the authoritative seller-offer price and product snapshots on the server; ignore browser-submitted price/name/value details.
- [x] Create guest orders with public references, separate order/payment/fulfilment states, and an initial payment transaction without claiming payment success.
- [x] Enforce checkout idempotency so a repeated client request with the same key returns the original order instead of duplicating it, rejects mismatched/cross-tenant reuse, and recovers duplicate-key races.
- [x] Expose a public status lookup by non-sequential order reference and a protected customer order-history path for authenticated users.
- [x] Add API, mock, and in-memory persistence-boundary tests for validation, price tampering, idempotency, status lookup, and cross-tenant isolation.
- [x] Run migration validation, TypeScript diagnostics, tests, production build, route/runtime checks, and document the Phase 6 stop gate.

## Phase 7 — M-Pesa Daraja sandbox integration — COMPLETE

- [x] Add environment-gated Daraja sandbox configuration and OAuth client-credentials handling without committing credentials or making production calls.
- [x] Add server-authoritative STK Push initiation using the stored order amount and paying phone; never trust browser payment values and never collect an M-Pesa PIN.
- [x] Add callback parsing, payment state transitions, receipt/reference persistence, and duplicate callback idempotency.
- [x] Keep order, payment, and fulfilment states separate; only a verified successful callback may transition an order to `PAID`, while fulfilment remains deferred.
- [x] Add timeout/unknown/reconciliation handling for stale pending payments and never claim success from initiation alone.
- [x] Add sandbox-only tests for OAuth/payload construction, initiation, callbacks, duplicate callbacks, malformed callbacks, and timeout paths.
- [x] Run migration validation, TypeScript diagnostics, tests, production build, route/runtime checks, and document the Phase 7 stop gate without activating production payments.

## Phase 8 — fulfilment adapters — COMPLETE

- [x] Define a provider-neutral fulfilment contract with capability declarations, provider/supplier references, status lookup, and normalized errors.
- [x] Implement a deterministic development-only mock provider; do not invent live supplier endpoints, credentials, inventory, package support, or delivery guarantees.
- [x] Allow fulfilment dispatch only for verified paid orders and keep order, payment, and fulfilment states separate.
- [x] Scope fulfilment requests to the owning storefront and a stable attempt key; prevent duplicate delivery with database uniqueness and transaction-safe dispatch.
- [x] Persist provider and supplier references without exposing sequential IDs; classify accepted, delivered, failed, pending, and unknown outcomes.
- [x] Add safe bounded retry classification and status reconciliation for ambiguous provider outcomes.
- [x] Add mock-provider contract, capability rejection, tenant-isolation, duplicate-dispatch, retry, status, and unknown/manual-review tests without writing fake fulfilments to the shared database.
- [x] Run migration validation, TypeScript diagnostics, tests, production build, route/runtime checks, document Phase 8 evidence, and stop at the phase gate.

## Phase 9 — workers and notifications — COMPLETE

- [x] Add durable background-job records for payment, fulfilment, notification, reconciliation, and failed-order/manual-review work with deduplication keys and structured errors.
- [x] Add a worker runner with lock ownership, lease expiry, bounded retries, backoff, and idempotent completion.
- [x] Keep payment, fulfilment, notification, reconciliation, and failed-order/manual-review jobs independent; do not collapse their state machines.
- [x] Add a development-safe notification outbox/handler that does not claim external delivery without an authorized provider.
- [x] Reconcile ambiguous payment and fulfilment outcomes through status lookup before resubmission; escalate unresolved outcomes to manual review.
- [x] Add worker and ambiguity/retry tests using injected stores without writing fake jobs or notifications to the shared database.
- [x] Run migration validation, TypeScript diagnostics, tests, production build, route/runtime checks, document Phase 9 evidence, and stop at the phase gate.

## Phase 10A — Device USSD fulfilment: backend and web — COMPLETE (2026-11-13, Phase 10 paused by user direction)

- [x] Additive plan schema: USSD code with `*pn*` placeholder validation, reference network price, payment mode, execute/notification SIM, auto-retry, points toggle; storefront C2B shortcode.
- [x] Daraja C2B validation/confirmation endpoints with raw payload retention, TransID idempotency, and exact-match (amount + phone + shortcode + window) payment-to-order matching; ambiguous/unmatched outcomes recorded for reconciliation.
- [x] Verified payment (STK or C2B) transactionally queues a `device-ussd` fulfilment attempt; deterministic attempt keys; no-USSD-code escalation to manual review.
- [x] Device pairing tokens (hashed, shown once, revocable) and tenant-scoped device endpoints: atomic job claim with rendered USSD code, idempotent DELIVERED/FAILED/UNKNOWN reporting, bounded retry per plan.
- [x] `/seller/plans` Data Plans Manager UI (category chips, plan cards, enable/points toggles, share, add/edit form) and executor-phone pairing management.
- [x] Tests (47 passing), typecheck, production build, endpoint smoke test; evidence in `docs/phases/PHASE-10A.md`.
- [x] Migration applied to local Docker MySQL 8.4.13 (16 tables verified) and C2B/device endpoints re-verified live against the database on 2026-11-14.

## Phase 10B — Android executor app — IN PROGRESS (scaffolded)

- [x] Kotlin app scaffold in `android-executor/`: pairing screen, foreground-service poller, accessibility-service USSD reader, SIM-slot dialer, outcome reporting.
- [x] Debug APK built on 2026-11-15 (Gradle wrapper, JDK 17, SDK 35) — output at `android-executor/app/build/outputs/apk/debug/app-debug.apk`, copied to `apks/bingwa-executor.apk`. WebView wrapper APK for the seller site also built at `apks/bingwa-web.apk`.
- [x] Device API verified live against Docker MySQL: claim/lock, USSD placeholder rendering, `DELIVERED` + idempotent replay, `FAILED` auto-retry, `UNKNOWN` escalation, 401/400 paths; mock rows removed. Evidence in `docs/phases/PHASE-10B.md`.
- [x] Seller area split into one page per action, all sharing a tab nav: `/seller/dashboard` (overview + status + recent orders), `/seller/till`, `/seller/plans`, `/seller/devices`, `/seller/shop`; browser-verified 2026-11-16.
- [x] Single app merge: the executor APK now carries a **Shop** tab (WebView on `/seller/dashboard`) beside the **Executor** tab; app label "Bingwa"; rebuilt 2026-11-16 and copied to `apks/bingwa-executor.apk` (1.90 MB, `aapt` shows `application-label:'Bingwa'`).
- [x] Site polish 2026-11-16: demo brand renamed to **The DevVerse** (`/the-devverse`), Home and every seller page gained the Dashboard dropdown with all pages (seller sections included); accessibility enable prompt added to the app (dialog → system accessibility settings, also pops up on save); APK rebuilt 2026-11-16 (1,905,538 bytes).
- [x] App shell v0.2.0 (2026-11-16): left hamburger drawer (Home, Setup checklist, Shop, Data plans, Executor phones, SIM lines, USSD console, Profile, App settings, Updates), dark palette in `app/Ui.kt`, readiness banner, executor status from `GET /api/device/status`, six-check setup checklist with Fix actions. APK rebuilt (`aapt` reports `0.2.0` / versionCode 2) and copied to `apks/bingwa-executor.apk`.
- [x] SIM lines and USSD console (2026-11-16): `sim/SimLines.kt` lists `SubscriptionManager` lines, seller picks the dialling slot, reads the number with a USSD code (default `*100#`) on that exact slot, extracts and saves/reports it via `POST /api/device/line`; console dials arbitrary codes. `READ_PHONE_NUMBERS` and `REQUEST_IGNORE_BATTERY_OPTIMIZATIONS` added.
- [x] Seller profile (2026-11-16): `/seller/profile` edits organization name, contact email and support phone; `storefronts.contactEmail` added (migration `0013_volatile_rockslide.sql`); browser-verified save and reload, `pnpm check` passes.
- [x] Store-admin web shell and accounts (2026-11-16): light header + left drawer (`SellerShell`), `/signup` and `/login` on the shared `AuthFrame`, real email/password seller accounts (migration `0014_legal_leopardon.sql`, scrypt hashing, `/api/auth/signup` and `/api/auth/login` with per-IP throttle and shared validation), new `/seller/orders` and `/seller/qr` pages. Browser-verified sign-up → dashboard → drawer → orders → QR → sign out → sign in; `pnpm check` clean, 47/47 tests, production build green. Evidence in `docs/phases/PHASE-10B.md`; decisions 16 and 17 in `docs/OPEN_DECISIONS.md`.
- [x] Public site drawer (2026-11-16): shared `SiteHeader` with the left drawer on the home page (sign in / create account when signed out, all seller and customer pages), home rebuilt as a clean card layout, gold Dashboard dropdown deleted, focus ring switched to green. `tsc --noEmit` clean.
- [x] One header everywhere (2026-11-17): removed the last "← Back to Bingwa" bars from `/seller`, `/order/status`, `/account/orders`, `/admin/sellers`, `/the-devverse` and `/store/:slug` — all now use `SiteHeader`; demo shop keeps its Order button via a `trailing` slot, customer sign-in gates lead with `/login` and `/signup`. `pnpm check` clean, 47/47 tests, production build green; browser-verified every main route shows the hamburger drawer and no Back/Dashboard buttons.
- [x] Brand icon (2026-11-17): white phone + signal-arc mark on `#188643`; web favicon.ico/32/192/512, apple-touch-icon, maskable icon, `site.webmanifest` and `theme-color` wired in `client/index.html`; adaptive launcher icons (`mipmap-anydpi-v26` + five-density legacy fallbacks) added to both Android apps (executor 0.2.1/versionCode 3, web wrapper 0.1.1/versionCode 2). APKs rebuilt into `apks/` and verified with `aapt dump badging`; all web icon paths return 200 and the production build includes them.
- [x] One header, rebuilt auth pages, demo store removed (2026-11-17): `SiteHeader` is full-bleed so the hamburger sits at the left edge on every page; `AuthFrame` rebuilt as layout-only (`AuthLayout`/`AuthCard`) using that header, dropping its narrow `max-w-3xl` bar and dropdown panel; login, sign-up, seller gate and account-orders gate now share a `max-w-xl` centred column with light inputs and section dividers; `/the-devverse` page, `demoCatalog`, home/drawer/orders links and DevVerse placeholder text removed. `pnpm check` clean; browser-verified header alignment on `/`, `/login`, `/signup`, `/seller` and `/the-devverse` → `/404`; 47/47 tests and production build green.
- [x] Seller pages use the shared header; branded dropdowns (2026-11-18): `SellerShell` deleted its own narrower header/drawer and now renders `SiteHeader` (with `drawerFooter` for "View my shop"); `SiteHeader` renders Sign out for signed-in visitors; `SellerAccessShell` gates use `SiteHeader` too; new dependency-free `components/Select.tsx` listbox replaces the native `<select>` for package type, plan-card type and shop status. `pnpm check` clean, 47/47 tests, production build green (`built in 1m 22s`); browser-verified hamburger at x = 16 and centred brand on all seven seller routes, and the dropdowns open as styled panels.
- [x] Executor fixes (2026-11-18, v0.2.2 / build 4): dial strings percent-encode `#` so `*544#` no longer degrades to a voice call to `*544` (new `ussd/UssdCode.kt`, validated `*`…`#` codes, call-state explanation on timeout, stale session slot reclaimed); native Profile screen with inline server setup plus sign in / create account / open profile and this-phone details; App settings confirms "Everything is set" instead of re-prompting for services that are already on; Updates gains **Check update** backed by `GET /api/executor/version` (decision 20). `pnpm check` clean, endpoint curl-verified on `:3000`, encoder exercised on the JVM, APK rebuilt to `apks/bingwa-executor.apk`.
- [x] Hidden platform address, sign-in gate (2026-11-19, v0.2.3 / build 5): the address is compiled in from `-PbingwaServerUrl` (`BuildConfig.PLATFORM_URL`) and every visible URL was removed from Profile, Executor & pairing, App settings, the drawer, the header subtitle, the home banner, the checklist, Updates and the WebView fallback; the app opens `/login` until a `webdev_app_session` cookie exists, the drawer/home/Profile offer sign-in, create account and sign out, and store shortcuts open the site directly; seven taps on App version open the hidden "Platform address" dialog (nothing else uses that gesture). `pnpm check` clean, 66/67 tests with one CPU-contention timeout that passed 5/5 alone, `assembleDebug` green, `aapt` shows 0.2.3/5, dex inspection confirms the baked address and no URL field strings, `/api/executor/version` returns 0.2.3/5. Evidence in `docs/phases/PHASE-10B.md`; decision 21 in `docs/OPEN_DECISIONS.md`.
- [x] Website-first pairing flow (2026-11-19, v0.2.4 / build 6): Executor & pairing explains the three-step flow and offers **Get a pairing token** → `/seller/devices` when signed in, or **Create account** (`/signup`) / **Sign in** (`/login`) when signed out, all opening the site inside the app; the seller pastes the token and saves; the home banner and checklist point at the website token, and the site's `/seller/devices` copy names Executor & pairing. `pnpm check` clean, 67/67 tests, `assembleDebug` green (16m 47s), `aapt` shows 0.2.4/6, dex inspection confirms the new copy and baked address, `/api/executor/version` returns 0.2.4/6, production build green. Evidence in `docs/phases/PHASE-10B.md`; decision 21 in `docs/OPEN_DECISIONS.md`. In-app browser had no visible surface, so the screens were not visually checked.
- [x] Native plan creation in the app (2026-11-19, v0.2.5 / build 7): `GET/POST /api/device/plans` list and create plans for the storefront resolved from the executor's pairing token, sharing `sellerPackageInput` validation with the tRPC seller screen; the drawer's **Data plans** entry is now a native screen with a New plan form (category chips, value, validity, price, optional `*pn*` USSD, SIM choice) and the shop's plan list. `scripts/verify-device-plans.ts` passed all 8 live checks against two temporary shops (create 201, invalid 400, bad token 401, tenant isolation, persisted owner/price/SIM) and cleaned up; `pnpm check` clean, 67/67 tests, `assembleDebug` green (30m 47s, in-process Kotlin fallback), `aapt` shows 0.2.5/7, dex inspection confirms the screen strings and `/api/device/plans`, `/api/executor/version` returns 0.2.5/7, production build green. Evidence in `docs/phases/PHASE-10B.md`; decision 21 in `docs/OPEN_DECISIONS.md`. Round trip confirmed through the public catalogue API for an open shop (draft shops are hidden by design, so the plans copy now says "once you open the store"); APK rebuilt with that copy. Dev server left running at `http://192.168.0.101:3000`.
- [x] Shareable shop link (2026-11-21, web): the dashboard and Packages page show the full public shop URL with **Copy link**, **Send on WhatsApp** and **Open shop**, warn when the address is localhost-only or the shop is not Open, and keep the URL in a selectable field when a browser blocks the clipboard; the QR page uses the same copy helper and shares on WhatsApp; the public shop now groups plans by meaning (so "Hourly Data" appears under Data) and builds its plan-type cards from the groups the shop actually has. `pnpm check` clean, 67/67 tests, production build green, and the seller-to-customer flow was exercised in the browser. Evidence in `docs/phases/PHASE-10B.md`.
- [x] Faster store, guarded revoke, account password (2026-11-21, web + v0.2.7 / build 9): the app's WebView shows a "Loading the website…" spinner and a tap-to-retry card instead of a black screen; every workspace page is lazy-loaded and Vite emits cacheable vendor chunks (entry 1,041.76 kB → 48.18 kB, pages on demand) with `server.warmup` at dev start; `devices.revoke` requires the account password (or the phone's exact label when the account has none) inside `revokeDeviceLink`, Profile has an **Account security** card to set the password, the dialog counts down 10 seconds with **Undo** before sending anything, and `devices.list` no longer ships the token hash. `pnpm check` clean, 67/67 tests, production build green; live checks rejected missing/wrong confirmations and accepted the right label and password, then removed the temporary links and password. The APK was rebuilt (`BUILD SUCCESSFUL in 17m 17s`, aapt `versionCode='9' versionName='0.2.7'`) and republished; `/api/executor/version` and `/api/executor/apk` serve it identically over localhost and LAN. Evidence in `docs/phases/PHASE-10B.md`; decision 22 extended and decision 23 (phone-side M-Pesa SMS trigger) proposed in `docs/OPEN_DECISIONS.md`.
- [x] Pairing survives updates; rejected tokens are kept (2026-11-21, v0.2.8 / build 10): the executor used to call `clearCredentials()` on every `401`, so a revoked or unrecognised token was silently deleted and the phone fell back to "Not paired yet" after a check — which is why an update looked like it had lost the setup. The four 401 sites now throw `DeviceApiAuthException` and keep the token; Pair phone shows a red "This phone's token was rejected" card with **Get a new token** and the screen-lock-gated **Edit token**, the checklist and App settings report the same, the executor notification explains it and backs off 60 s, and the Updates/pairing screens state that installing an update keeps the token, sign-in and permissions while uninstalling/clearing storage removes them. `pnpm check` clean, 67/67 tests, production build green (`✓ built in 1m 49s`); APK rebuilt (`BUILD SUCCESSFUL in 14m 36s`, aapt `versionCode='10' versionName='0.2.8'`) and republished (3,097,164 bytes, md5 `015b555c4fc1f87aca7b871a88d7e46b`), with `/api/executor/version` serving 0.2.8/10. Evidence in `docs/phases/PHASE-10B.md`; decision 22 extended and decision 24 (self-hosting on the seller's VPS) proposed in `docs/OPEN_DECISIONS.md`.
- [x] Owner console: seller directory and `OWNER_EMAILS` bootstrap (2026-11-21, web): `/admin/sellers` previously listed only seller *applications*, so accounts created at sign-up were invisible, and admin access depended on Manus OAuth or `OWNER_OPEN_ID`. It now lists every account with shop status, slug, support and contact details, plan/order counts, password state and joined/last-seen dates, with search, **Open shop**, and an inline editor for seller name, shop name, support and alert phones, contact email, shop status, seller access and role (an admin cannot change their own role, enforced in `updateSellerAccount`). New `admin.sellers` and `admin.updateSellerAccount` procedures call `listSellerAccounts` / `updateSellerAccount` in `server/db.ts`; `OWNER_EMAILS` (comma-separated, case-insensitive) makes a matching email/password account admin at sign-up and promotes it at sign-in, documented in `.env.example`. `pnpm check` clean, 67/67 tests (one `platform.test.ts` 5 s timeout that passed 5/5 alone), production build green (`✓ built in 17m 17s`). Browser-verified through the accessibility snapshot and direct SQL: a configured owner signed up as admin, the directory listed all accounts with correct counts, search filtered, a shop rename saved with the **Saved** indicator and in MySQL, suspension showed the **Access suspended** pill and Suspended = 1, and a self-role change was refused with "You cannot change your own role."; the temporary account and its edits were removed afterwards. Screenshot unavailable (the in-app browser had no visible surface). Evidence in `docs/phases/PHASE-10B.md`; decision 25 in `docs/OPEN_DECISIONS.md`.
- [x] Production deployment on the Jinwiiltech VPS (2026-11-22, web): the site now runs at `37.187.155.95` from `/home/ubuntu/bingwa` under `bingwa.service` (`node dist/index.js` on `127.0.0.1:3100`, nginx vhost `bingwa` for `bingwa.jinwiiltech.co.uk`) against TiDB Cloud, with the executor APK served from the host. Port 22's daemon belongs to a different machine, so access is SSH port `30380`; port 3000 belongs to the StudyPilot container, so the app uses 3100 and the existing `studypilot`/`mdownloader` sites are untouched. `node dist/index.js` initially failed with `ERR_MODULE_NOT_FOUND: vite` because the bundle statically imported `vite` and `vite.config`; `server/_core/vite.ts` now resolves both at runtime, which keeps dev-only dependencies out of the production graph (commit `c8d6639`, `pnpm check` clean, 67/67 tests). Verified on the host: sign-up 201 writing `users`/`storefronts`/`sellerMemberships` to TiDB, login 200 with a session cookie, `auth.me` returning the account, `admin.sellers` 403 for a non-owner, nginx serving the Bingwa title with `/login` and hashed assets at 200, `/api/executor/version` reporting `0.2.8`/`10` with the public `apkUrl`, and the APK returning 3,097,164 bytes; the test account was deleted (TiDB back to 0 users). Remaining: an `A` record for `bingwa` in Cloudflare, `certbot --nginx`, rebuilding the executor against the HTTPS origin, and rotating the root password shared in chat. Runbook in `docs/DEPLOYMENT.md`; decision 26 in `docs/OPEN_DECISIONS.md`.
- [x] Public HTTPS origin and post-deploy white screen (2026-11-23, web): `bingwa.jinwiiltech.co.uk` now resolves to Cloudflare addresses (proxied `A` record, `jinwiiltech.co.uk` zone), so lookups no longer reveal `37.187.155.95`; nginx serves both 80 and 443 for the vhost with a Let's Encrypt certificate issued 2026-11-22 (valid to 2027-02-20, `certbot.timer` handles renewal), and Cloudflare's `X-Forwarded-Proto` is forwarded to Express via a `map` in `/etc/nginx/conf.d/forwarded-proto.conf` so session cookies stay `Secure`. The first deploy rendered a white page: `wouter` was grouped into the `react` rollup chunk while importing from the `vendor` chunk, making the two chunks circular, so `vendor` evaluated before React and threw `TypeError: Cannot read properties of undefined (reading 'createContext')` at `vendor-CgfWWKNm.js:1` even though the API answered. `manualChunks` now keeps only `react`/`react-dom`/`scheduler` in the `react` chunk (commit `4a41886`), the rebuilt graph has no sibling imports out of `react-*.js`, and the redeployed bundle renders `#root` with ~30 KB of markup on `/` and the email/password form on `/login` with a clean console. Build note: removing `dist/public` first avoids a Windows `EPERM` lock on `assets`. Cloudflare SSL mode is still **Flexible**; switch to **Full (strict)** now that the origin has a valid certificate. Evidence in `docs/DEPLOYMENT.md`.
- [x] Executor 0.2.9 (build 11) built against the HTTPS origin (2026-11-23, android): the platform address is compiled into the app, so the published APK still carried the pre-domain address. `android-executor/app/build.gradle.kts` is now `versionCode = 11` / `versionName = "0.2.9"` and the `EXECUTOR_VERSION_*` fallbacks in `server/_core/index.ts` match. Built with `./gradlew assembleDebug --no-daemon -PbingwaServerUrl=https://bingwa.jinwiiltech.co.uk` (`BUILD SUCCESSFUL in 7m 45s`); `aapt dump badging` reports `versionCode='11' versionName='0.2.9'`, the URL is present in the dex, and the APK is 3,097,176 bytes (md5 `7f76981904576c1a0ae36e6fd6fc9a70`). Published as `apks/bingwa-executor.apk`, copied to `/home/ubuntu/bingwa/apks/`, `EXECUTOR_VERSION_NAME=0.2.9` / `EXECUTOR_VERSION_CODE=11` added to the host `.env`, and `bingwa` restarted: `GET /api/executor/version` returns `0.2.9`/`11` with the HTTPS `apkUrl`, and `/api/executor/apk` serves 3,097,176 bytes with the same md5. `pnpm check` clean. A phone that was pointed elsewhere keeps its stored **Platform address** override, so check Profile on such devices. Build/publish steps in `docs/DEPLOYMENT.md`.
- [x] Wider layout, aligned sign-up fields, and a pre-pointed shop app (2026-11-23, web + android): the public pages wasted the desktop width and the sign-up form mixed half- and full-width fields. Home and the footer now use `max-w-6xl`, the hero is a two-column grid with a "from payment to delivery" flow card (no figures, just the M-Pesa → plan → phone steps), and the seller shell widened to match. Account pages became a two-pane layout (intro column beside the card) and the sign-up form sits on one `sm:grid-cols-2` grid so every row shares the same columns and gutters — email and the M-Pesa number span both columns, the "same as your phone number" checkbox sits under the notification field, and the username hint was shortened. `android-webapp` now compiles `https://bingwa.jinwiiltech.co.uk` into `BuildConfig.PLATFORM_URL` (version 0.1.2 / build 3): when the build carries an address the address bar is hidden and the site opens immediately; a build without one keeps the bar for local testing. Verified: `pnpm check` clean, `vite build` green, desktop screenshots of `/` and `/login` at 1440 px and mobile at 434 px, sign-up fields aligned, live site serving the new `index-D1F0opIf.js`; `aapt` reports `versionCode='3' versionName='0.1.2'` with the URL in the dex (md5 `a19772336818ecb46dc15d60f334d90b`), APK republished at `apks/bingwa-web.apk`.
- [x] App download on the home page and a customer-only shop header (2026-11-23, web): `GET /api/apps/bingwa.apk` now streams `apks/bingwa-web.apk` as `application/vnd.android.package-archive` with `Content-Disposition: attachment; filename="bingwa.apk"` (404 with a JSON message when no build is published), and the home page carries a "Get the Bingwa app" banner with a **Download app** button between the hero and "How it works". The shared shop link (`/store/:slug`) no longer renders `SiteHeader`, so customers get no hamburger and no seller sidebar — just a **Back** button (history back, or home when the link was opened cold) and the shop name; the dashboard stays reachable only through the seller area. Verified live: the endpoint answers 200 with 1,149,275 bytes, the correct MIME type and the attachment header, the home screenshot shows the banner, and `/store/*` reports `hasDrawer: false`, a single `Go back` header button and no horizontal overflow at 434 px. `pnpm check` clean; the APK on the host matches md5 `a19772336818ecb46dc15d60f334d90b`.
- [ ] Execute a labelled test USSD code against the sandbox backend on a real device, tune dialog patterns per OEM.
- [x] Executor self-update, guarded pairing, storefront affordances (2026-11-20, v0.2.6 / build 8): `GET /api/executor/version` now publishes `apkUrl` and `GET /api/executor/apk` streams `apks/bingwa-executor.apk` as `application/vnd.android.package-archive`; **Check update** downloads a newer build and opens the system installer through a `FileProvider` (with the unknown-sources hand-off); `/seller/devices` copy falls back to `execCommand` for http WebViews, shows **Copied**, and asks **Confirm revoke** before unpairing; **Save and start executor** shows a green saved notice, locks the stored token behind **Edit token** / **Remove**, and both require the phone's screen lock (no lock → refused). On the website, the optional Daraja C2B field no longer blocks submit (`Field` takes `optional`) and customer plan cards end in a **Choose this plan** button. `pnpm check` clean, 67/67 tests, production build green, `assembleDebug` green (22m 46s), `aapt` shows 0.2.6/8 plus `REQUEST_INSTALL_PACKAGES` and the `com.bingwa.executor.fileprovider` provider, dex inspection confirms the new strings and baked address, and the published APK downloads byte-identical (3,095,352 bytes) from both localhost and the LAN host. Evidence in `docs/phases/PHASE-10B.md`; decision 20 updated and decision 22 added in `docs/OPEN_DECISIONS.md`. Device-only steps (keyguard prompt, installer screen) still need the Safaricom phone install.

## Phase 10 — accounting and settlements — COMPLETE (2026-11-18)

- [x] Document the approved rules (2026-11-18): seller chooses 5% of selling price or prepaid tokens; customers pay the seller's own till (no payouts); weekly statements; admin-only audited reversals. Recorded in `docs/OPEN_DECISIONS.md` decisions 7 and 18.
- [x] Append-only, tenant-scoped ledger with opaque public references, explicit KES, integer amounts, idempotency keys, source references and database uniqueness for replay protection.
- [x] Enforce balanced postings: positive integer debit and credit entries only, exact debit/credit totals, no unsupported currencies, no mutation of posted entries.
- [x] Billing model: `accountingSettings` (5% share, provisional KES 5 token price), `sellerBillingAccounts` (mode + KES credit balance), `settlements`/`settlementLines` (one statement per storefront per Nairobi week), `auditEvents`.
- [x] `server/billing.ts` + `server/billingStore.ts`: accrual on delivered orders, token top-ups, negative-balance billing at week close, nil statements, payment settlement, admin reversals, summaries and reconciliation.
- [x] Accrual hook after `DELIVERED` fulfilment attempts; accounting failures surface in reconciliation and never roll back delivery.
- [x] Seller API/page (`/seller/billing`) and admin API/page (`/admin/billing`) with close week, mark paid, token top-up, audited reversal and reconciliation mismatches.
- [x] Injected-store tests (`server/billing.test.ts`, 20 tests) for earnings math, week boundaries, replays, tenant scope, statements, reversals and reconciliation; live MySQL verification via `scripts/verify-billing-persistence.ts` (temporary rows removed).
- [x] `pnpm check` clean, 67/67 tests across 12 files, production build green; runtime checks on the dev server for seller mode switching and admin procedure guards. Evidence in `docs/phases/PHASE-10.md`.

## Bingwa Auto port — Phases 11–18 — BUILT IN MIRROR, DRAFT PRs OPEN, NOT MERGED (2026-12-03–04)

The Bingwa Auto APK (`ke.co.bingwa.companion`) was ported into the seller app in eight phases, built and tested in the local mirror only, then pushed as a stack of eight draft pull requests against https://github.com/HencillCal/bingwa. **None of the eight PRs is merged, and none of the phases has had a live check** — see "Before merge — live checks still outstanding" below. Evidence: `docs/phases/PHASE-11-IMPORT-EXPORT.md` through `docs/phases/PHASE-18-STORED-SETTINGS.md`.

Numbering note: these port phases reuse the numbers 11–18. The original roadmap's Phase 11 (super-admin operations) and Phase 12 (production readiness) below are **not** covered by the port and remain unstarted; the port phases are tracked separately here and in `docs/PHASE_ROADMAP.md`.

- [x] **Phase 11 — Import/Export Offers + Signatures** (2026-12-03): Insert Default Catalog & Signatures, Import/Export Offers, Import/Export Signatures; schedule-aware fulfilment with alternative-offer fallback. Branch `phase-11-import-export`, draft PR #1 → `main`. Tests: 101 passed. Migration `0016`. Insert Default imports 29/30 offers and 16/17 signatures — `ts3` is rejected for a malformed USSD code and reported, not silently imported.
- [x] **Phase 12 — Buying Tokens / Subscriptions** (2026-12-03): Daraja STK Push purchase of time plans (Daily KES 20 / Weekly KES 120 / Monthly KES 400) and token packs (150/KES 30, 300/KES 50, 600/KES 100); activation only from a verified Daraja callback; server-side gating (`SUBSCRIPTION_REQUIRED`, 1 token per DELIVERED, 0 under a time plan). Branch `phase-12-token-buying`, draft PR #2 → `phase-11-import-export`. Tests: 131 passed. Migration `0017`. Behaviour change: existing sellers start with no subscription and 0 tokens, so their executors receive no jobs until they buy; no grace period was added. Airtime-transfer purchase was NOT implemented (no Daraja callback exists to verify it).
- [x] **Phase 13 — Customers + Job Scheduler** (2026-12-04): customers table (phone normalised, ACTIVE/AUTO_OFF/BLACKLISTED, totals, backfill from orders, Sync Contacts via executor) and scheduled sales (due promotion creates an AWAITING_PAYMENT order and STK Pushes the customer — EXECUTED means payment requested, not bundle delivered). Branch `phase-13-customers-scheduler`, draft PR #3 → `phase-12-token-buying`. Tests: 158 passed. Migration `0018`.
- [x] **Phase 14 — Bulk SMS** (2026-12-04): 5 templates, recipient filters All/Active/Filtered/Manual (blacklisted always excluded), SIM Auto/1/2, SMS part counting, campaign queue + per-recipient reporting; sending is executor-side SmsManager, not Africa's Talking (no credentials, unverifiable). No USSD token debit for SMS, no subscription gate. "SENT" means handed to the carrier, not delivered. Branch `phase-14-bulk-sms`, draft PR #4 → `phase-13-customers-scheduler`. Tests: 191 passed. Migration `0019`.
- [x] **Phase 15 — Transactions + Dashboard** (2026-12-04): Orders page became the APK's Transactions page (search by name/phone/offer/amount, status and time chips, pagination) and the Dashboard gained a Sales overview (Successful/Failed/Unmatched cards, airtime used, platform fees, weekly bar chart, 10 most recent transactions). Unmatched counts real `c2bCallbacks` with `matchState = UNMATCHED` for the shop's C2B shortcode (no shortcode = no number, just a note). Airtime balance is omitted — no server source exists. Repo "commission" is a platform fee owed, shown as Platform fees, never as earnings. Branch `phase-15-transactions-dashboard`, draft PR #5 → `phase-14-bulk-sms`. Tests: 214 passed. No migration.
- [x] **Phase 16 — Permissions + Advanced Setup** (2026-12-04): Permissions page (8 rows, Granted / Not granted / Unknown exactly as the phone reports it) and Advanced Setup settings (USSD SIM, timeout, speed modes Slow 30s / Normal 15s / Fast 8s / Ultra 5s polling, delay after payment, auto-retry, Process Paybill Sales honoured in payment matching). Stored-only settings (sender filter, Remote Control, Cloud Sync, Auto-Save Contacts, Resolve Masked Numbers, Welcome SMS, Global Auto-Confirmation SMS) are saved and badged "Saved — not yet active in this build". Branch `phase-16-permissions-advanced-setup`, draft PR #6 → `phase-15-transactions-dashboard`. Tests: 236 passed. Migration `0020`.
- [x] **Phase 17 — Support & Help + Profile** (2026-12-04): Support page (11 FAQs written from real repo behaviour, WhatsApp wa.me/254702064973, guided-setup banner with live step status) and Profile page (shop info, sign-out that pauses automation — executor stops claiming USSD jobs and Bulk SMS batches while paused; resume is an explicit action, sign-in alone does not re-enable it). Branch `phase-17-support-profile`, draft PR #7 → `phase-16-permissions-advanced-setup`. Tests: 254 passed. Migration `0021`. First push attempt failed (create_branch approval timed out; nothing pushed); retry succeeded after the user approved promptly.
- [x] **Phase 18 — Stored-only Advanced Setup features, made real** (2026-12-04): six of the seven stored-only settings now have real machinery and their badges are off — Auto-Save Contacts, Resolve Masked Numbers (masked search, exactly-one-match rule), Welcome SMS (one per customer, ever), Global Auto-Confirmation SMS (one per order, ever, after a verified payment only), Remote Control gate, Cloud Sync gate. New `sellerAutoSms` table for once-per-customer/order idempotency; migration `0022` backfills existing `sellerSettings` rows to `true` for remoteControl / cloudSync / autoSaveContacts (their stored `false` defaults were arbitrary while inert, and preserve the behaviour sellers already have). Branch `phase-18-stored-settings`, draft PR #8 → `phase-17-support-profile`. Tests: 283 passed. Migration `0022`.

### Before merge — live checks still outstanding (Phases 11–18)

None of these has been done. Merge PRs one at a time in order (#1, then #2 … #8), each only after its own checks pass.

- [ ] `pnpm db:push` for migrations 0016–0022 (Phases 11–14, 16–18; Phase 15 has no migration), then `drizzle-kit generate` against a live DB. Note: GitHub's `drizzle/meta/_journal.json` is stale — it ends at 0015 and is missing 0016–0022 — because the local mirror has no `drizzle/meta/` directory and the journal was never pushed; do not hand-write it. When regenerating, hand-check the `alternativeOfferId` self-FK from migration 0016, which lives in migration SQL only.
- [ ] `./gradlew assembleDebug` in `android-executor/` — Kotlin was NOT compiled in any phase (no Android SDK in the build environment).
- [ ] Phase 11: dev-server Insert Default run expecting 29/30 offers and 16/17 signatures with the `ts3` error shown; export + re-import update-not-duplicate check.
- [ ] Phase 12: a real Daraja sandbox STK purchase for a subscription with confirmed activation; a duplicate-callback replay doing nothing; a token balance dropping by exactly 1 after a delivery; dashboard badge and executor jobs resuming.
- [ ] Phase 13: dev-server customers backfill, contacts sync, and a schedule + promote run, including a real Daraja sandbox STK run for the promotion.
- [ ] Phase 14: real-device 2-recipient SMS send with QUEUED → RUNNING → COMPLETED progress, duplicate report changing nothing, cancel skipping the rest, send without a subscription, SIM 1 vs SIM 2.
- [ ] Phase 15: dev-server run of search/filters/pagination against a shop with real orders; dashboard figures cross-checked against Billing and a real unmatched C2B payment.
- [ ] Phase 16: real-device grant/revoke + settings run (Ultra speed, custom USSD timeout, delay after payment, Process Paybill Sales off → till payment recorded IGNORED with its order left awaiting payment).
- [ ] Phase 17: real-device sign-out/pause/resume run (sign out from Profile, executor stops claiming jobs and Bulk SMS batches; sign back in, automation still paused; resume, jobs flow again).
- [ ] Phase 18: real-device welcome/confirmation SMS run (one welcome + one confirmation SMS per customer/order, neither repeats on a second purchase or duplicate callback, none to blacklisted numbers).

### Remaining unimplemented feature

- [ ] **Sender filter** (Advanced Setup): stays stored-only. Daraja C2B callbacks carry no sender field and the executor has no SMS intake, so there is nothing to filter. Building an SMS payment-detection channel here would be unverifiable and could mark orders paid on forged text. A future phase would need a verified SMS intake channel first; see `docs/phases/PHASE-18-STORED-SETTINGS.md`.

## Later outcomes — NOT STARTED

- [ ] Phase 1 — application foundation and design system.
- [ ] Phase 2 — demo-data customer storefront.
- [ ] Phase 3 — persistent database architecture and tenant-aware schema.
- [ ] Phase 4 — authentication, roles and seller onboarding.
- [x] Phase 5 — seller dashboard and catalogue management.
- [x] Phase 6 — customer orders and checkout orchestration.
- [x] Phase 7 — M-Pesa Daraja sandbox integration and payment state machine.
- [x] Phase 8 — fulfilment provider abstraction and mock supplier.
- [x] Phase 9 — notifications, background workers and reconciliation.
- [x] Phase 10 — accounting, commissions, settlements and audit operations (2026-11-18).
- [ ] Phase 11 — super-admin operations and platform monitoring.
- [ ] Phase 12 — security, performance, accessibility, automated testing and production readiness.

Advance only after the current phase is completed and the user explicitly says `CONTINUE TO NEXT PHASE`.

## Phase 24 — Support, customers, token earning, pairing security, admin panel (2026-12-05)

- [x] Customer-facing payment copy simplified to “You will pay using M-Pesa”; Bingwa support is +254769365617 and info@hencill.com.
- [x] Purchasing customer paying/receiving numbers save automatically, including historical purchasers when Customers opens.
- [x] Seller/Admin Billing pages, routes, APIs and delivered-order platform-fee accrual removed. Bingwa earns from subscription plans and token packs; historical ledger tables remain for records.
- [x] New executor pairing keys are encrypted at rest and can be shown again only after passkey, password or email-code confirmation. Revoking requires the same confirmation; revoked phones disappear within 72 hours. Older hash-only keys cannot be recovered.
- [x] `/admin` Admin panel is linked for admins, seller applications to accept are first with a pending count, and an admin with an active shop can also use the seller workspace.
- [ ] Configure SMTP (`SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`) before email codes can send. Password and passkey confirmation do not depend on SMTP.

## Phase 27 — Daraja Till linking + STK-push query reconciliation (2026-12-09)

- [x] Two-number Daraja model: `MPESA_SHORTCODE` is the Store / Head Office number (BusinessShortCode + STK password); `MPESA_TILL_NUMBER` is the Buy Goods Till receiving the money (PartyB). Transaction type defaults to CustomerBuyGoodsOnline with a Till (or in production); explicit `MPESA_TRANSACTION_TYPE` overrides. A malformed Till number is ignored, never routed to.
- [x] ResultCode 1032 (customer cancelled the STK prompt) is a cancellation, not a failure: USSD purchase becomes CANCELLED, shop payment becomes CANCELLED and the order stays AWAITING_PAYMENT so the customer can retry.
- [x] STK-push query reconciliation: stale PENDING purchases/payments are queried against Daraja and settled through the same verified apply path as a callback (amount/phone/receipt still verified — a mismatch cannot credit). ResultCode 1037 or a failed query leaves the row PENDING; unconfigured Daraja touches nothing. Admin `reconcileStalePayments` and the payment reconciliation job run the query pass first, then manual review as before.
- [x] Toxic-Hostinggg payment methods NOT copied, with reasons in the phase doc: Paystack card, Fapshi, Snippe, Wonya, manual screenshot-proof via Telegram, client-trusted custom amounts, hardcoded seed admin password.
- [ ] Obtain production Daraja credentials after Go Live approval (consumer key, consumer secret, passkey, Store / Head Office number, Till number), write them to the VPS `.env`, restart, and run one real small STK purchase to the Till to verify callback, receipt, amount, phone, credit and executor gating. Sandbox keys cannot go live.

## Phase 28 — Token Wallet 2.0 foundation (2026-12-10, Bingwa 2.0 Phase 1)

- [x] Immutable token ledger (`tokenLedgerEntries`, append-only): every token movement is a row; balances are derived from history. Buy idempotency key on `ussdPurchases` with a unique index on `(storefrontId, idempotencyKey)`; unique index on `ussdPurchases.receipt`; raw STK callbacks retained in `stkCallbacks` before parsing. Migration `0025` hand-written (the Drizzle journal still ends at 0015 — reconciliation is a deploy-time prerequisite, see the phase doc).
- [x] Atomic reservations at job-claim time (`tokenReservations`, 10-minute lease, balance row locked): a second claim with one token left is refused and the attempt stays PENDING. Reservations only for token-funded jobs — never for active time subscriptions. Settle on DELIVERED, release on FAILED/UNKNOWN; debit is reservation-aware and row-locks the balance row.
- [x] Wallet statement: read-only `seller.subscription.walletStatement` query and a "Wallet history" section on the Subscription page; buy sends a UUID per tap (reused on retry of the same plan+phone), reserved vs available display.
- [x] One-off opening-balance backfill script `scripts/backfill-token-ledger.mjs`: reconciles stored balances against PAID token purchases minus debits and blocks (non-zero exit, no writes) on any mismatch; never adjusts a live balance. Dry run by default, `--apply` to write.
- [ ] Reconcile the Drizzle journal before deploy: snapshot live TiDB + `__drizzle_migrations`, regenerate the journal/snapshot with `drizzle-kit generate` on a staging copy of the live DB, diff against applied migrations 0016–0024, then record the missing journal entries and `__drizzle_migrations` rows. Do not run `drizzle-kit migrate` against production until a staging no-op migrate proves nothing is pending.
- [ ] Apply migration 0025 to live TiDB by raw SQL (after the journal reconciliation), with the receipt-duplicate pre-check first: no two PAID purchases may share a non-null receipt.
- [ ] Run the backfill: `node scripts/backfill-token-ledger.mjs` (dry run) — 0 blocked — then `node scripts/backfill-token-ledger.mjs --apply`. Do not deploy Phase 28 code before the opening rows exist.
- [ ] Prove live: a sandbox STK buy credits exactly once and appears in the wallet statement; a double-tap buy charges once; a duplicate callback is a no-op; a claimed job with one token left refuses the second claim. Then the first real production STK buy crediting exactly once end-to-end (still uncredited from 2026-12-10, pending Osijo confirming PIN entry / the M-Pesa receipt code).

## Phase 29 — Live fulfilment failures: honest confirmations, manual review, executor 0.4.3 (2026-12-11)

- [x] Confirmation SMS only on DELIVERED (once per order, `globalAutoConfirmationSms`-gated); on UNKNOWN the customer gets an honest checking SMS (new `CHECKING` kind, own guard) that never claims delivery. Advanced Setup hint, Support FAQ and `shared/offers.ts` comment say delivery-only.
- [x] USSD diagnostics: interim dialogs ("USSD code running…", "please wait", …) never complete a run; menu rejection reports FAILED with the full dialog text and dismisses the session cleanly; USSD-console test mode prints every screen seen plus a "Show the *180# menu" button. The exact failing screen is surfaced in the seller Orders page and track-order seller box ("What the phone saw:", latest attempt) and the device status carries available vs held tokens.
- [x] Manual-review resolution: seller endpoints + UI (Orders page, track-order view) for "Retry fulfilment" (fresh attempt, new reservation, never re-charges the customer) and "Mark as delivered" (records who/when, no token charge). Both require MANUAL_REVIEW/FAILED + a SUCCESS payment. No refunds built — the money sits in the Till, and the UI says so.
- [x] Customers = purchasers only: contacts sync enriches names on existing customers only, never creates rows, never queues a welcome SMS; Purchased / No purchases yet filter chips + badge; "Sync Contacts" relabelled "Refresh names from phone". The 2,000 existing zero-purchase rows were NOT deleted.
- [x] Subscription buy buttons give visible feedback under the banner (tap with an empty phone field highlights the card, scrolls to and focuses the phone field); paused banner branches on the server's `canUseUssd`.
- [x] Native token card (big number, available vs held, tap → Subscription), permanent scroll indicators on native screens, WebView scheme interceptor (tel:/mailto:/sms:/whatsapp:/wa.me → ACTION_VIEW intents, toast if unhandled). Support email opens Gmail compose over https.
- [x] STK AccountReference shortened to `MB<orderId>` (Daraja max 12 chars) with a length guard in `buildStkPayload`; TransactionDesc shortened to `Bingwa MB<orderId>`.
- [x] Track-order copy is per-state; leaked internal fragment removed; green check icon only for delivered orders.
- [x] Executor bumped to 0.4.3 / versionCode 20. Migration `0026` generated (manual-delivery audit fields, `sellerAutoSms.kind` CHECKING) with journal + snapshot updated.
- [ ] Apply migration 0026 to live TiDB on deploy.
- [ ] Build executor 0.4.3 on the VPS, publish `apks/bingwa-executor.apk`, set `EXECUTOR_VERSION_NAME=0.4.3` / `EXECUTOR_VERSION_CODE=20` in the VPS `.env`, restart, verify `/api/executor/version` returns 0.4.3/20 and the public download bytes match; phone on 0.4.2 must show the update notice.
- [ ] Osijo walks the `*180#` menu once on the phone (executor USSD console → "Show the *180# menu", then by hand) and confirms 5→2→number→2→1 for the 250MB 24Hrs offer (open decision 27).
- [ ] Live retest with a real small purchase: pay, confirm the customer gets the checking SMS (not a delivery claim) while fulfilment is unknown, and the delivery confirmation only after DELIVERED.
- [ ] Ask Osijo whether to delete the 2,000 zero-purchase Customers rows.

## Phase 30 — SEO pass + store WebView scrollbar, executor 0.4.4 (2026-12-11)

- [x] Re-audited live with curl: every page served the generic title, no description/OG/canonical/JSON-LD; robots.txt was the Cloudflare template + SPA shell; sitemap.xml was the shell HTML; store WebView had no scroll line.
- [x] Per-page SEO tags injected server-side (`server/seo.ts`): home, login/signup, seller pages (noindex), legal pages, order/account pages, `/store/:slug` with the shop name when the storefront is open; OG/Twitter cards with the existing `/brand/icon-512.png`; JSON-LD Organization + WebSite (home) and Store (shop pages); template comment block removed from `client/index.html`.
- [x] Real `GET /robots.txt` (allow public, disallow seller/admin/api/account/order, AI-training crawlers disallowed, Sitemap line) and `GET /sitemap.xml` (static public pages + one entry per open shop), served before the SPA catch-all; sitemap degrades to static pages only when the DB is unreachable.
- [x] Store WebView scrollbar: `isVerticalScrollBarEnabled` + no fading + inside-overlay on the WebView in `MainActivity.kt`; styled visible scrollbar in `client/src/index.css`.
- [x] Executor bumped to 0.4.4 / versionCode 21.
- [x] Tests: 20 new in `server/seo.test.ts`; full suite 357/357, `tsc --noEmit` clean, production build passes; local production server curled as a crawler (per-page titles/canonicals, noindex on seller/login, clean robots, real sitemap, scrollbar CSS in the built bundle).
- [x] Post-deploy curl verification (2026-12-11 evening): `/store/onginjo` title shows JinwiilTech; sitemap lists the shop; robots.txt needed a Cloudflare bot-management change (bot_preference_sync_enabled=false, cf_robots_variant=off) before the origin file served — verified clean afterwards.
- [x] Executor 0.4.4 built on the VPS and published 2026-12-11 (3,139,350 bytes, sha256 d76f267f…; /api/executor/version 0.4.4/21; public download byte/sha exact match; 0.4.3 backed up on the VPS).
- [ ] Osijo updates the phone to 0.4.4 and opens the store (Online Store / Your shop) to confirm the scroll line is visible. No live paid test in this phase.

## Phase 31 — SEO quick fixes: sitemap, real 404s, public-page caching (2026-12-11)

- [x] Live SEO measurement after Phase 30: titles/descriptions/canonicals/OG/JSON-LD/robots/sitemap all correct; weak points were sitemap listing noindex /login + /order/status, soft-404s (unknown path and unknown shop slug returned 200), and uncached public shells (~0.7–1.0s first byte measured).
- [x] Sitemap lists indexable pages only (/, /signup, /privacy, /terms, /refund + open shops).
- [x] Unknown routes and confirmed-missing shop slugs serve a real 404; a failed shop lookup still serves generic tags with 200 (never a false 404).
- [x] Public shells (home, signup, legal, open shops) carry edge-cache headers; seller/admin/login/order shells are `private, no-store`. Cloudflare cache rule for the public paths respects origin headers.
- [x] Tests: full suite 359/359, tsc clean, production build passes. Evidence: `docs/phases/PHASE-31-SEO-QUICK-FIXES.md`.
- [ ] Google Search Console verification (needs Osijo's Google account) to measure indexing/rankings and submit the sitemap.

## Phase 32 — Accessibility: contrast palette, viewport zoom, drawer focus (2026-12-11)

- [x] PageSpeed (Osijo's run): Performance 100, Best Practices 100, SEO 100, Accessibility 83 mobile / 85 desktop. API quota exhausted, so audited from source with computed WCAG ratios.
- [x] Palette darkened site-wide to pass 4.5:1 (primary green #15803d, storefront green #087e58, muted text #5f7168, eyebrow #0a7a52); viewport maximum-scale removed (zoom works); drawer inert while closed; step links 24px targets; footer links underlined.
- [x] Tests 359/359, tsc clean, build passes. Evidence: `docs/phases/PHASE-32-ACCESSIBILITY.md`.
- [ ] Osijo re-runs PageSpeed to confirm the Accessibility score.

## Phase 33 — bingwa.hencill.com becomes the main address (2026-12-12)

- [x] Domain added to nginx + cert expanded; both domains serve the site.
- [x] Canonical origin switched to https://bingwa.hencill.com (seo.ts default + index.html tags + BINGWA_SITE_URL on the VPS).
- [x] Both domains stay main with hencill as core (no redirects); executor 0.4.5 targets bingwa.hencill.com, older versions keep working on jinwiiltech.
- [x] Cloudflare cache rule + robots check on the hencill.com zone.
- [x] Osijo registered both Google callback URIs in Google Cloud Console (fresh OAuth client, project bingwa-517512, 2026-12-12).
- [ ] Search Console property for hencill.com / submit the hencill sitemap.

## Phase 34 — Google login state-cookie fix (2026-12-12)

- [x] Root cause found from Osijo's live test: state cookie maxAge 600 was milliseconds (0.6s), so every Google sign-in failed with "invalid oauth state". Fixed to 600_000 (10 minutes).
- [x] Callback failures redirect to /login with a friendly message instead of raw JSON.
- [x] googleAuth tests 11/11, including a regression test pinning the cookie maxAge.
- [ ] Osijo confirms a real Google sign-in round-trip lands on the seller dashboard.

## Phase 35 — Instant seller access (2026-12-12)

- [x] "Seller access required" gate removed for joiners: plain accounts (incl. Google sign-ins) are provisioned instantly with seller role, draft shop and active membership via db.ensureSellerAccess, wired into auth.me and Google sign-in.
- [x] Admin-suspended sellers are not resurrected; payment gating (subscription/tokens for automation) unchanged.
- [x] Typecheck clean; googleAuth + seller.authorization tests 17/17.
- [ ] Osijo refreshes the dashboard and confirms he lands inside his shop.

## Phase 36 — Seller store redesign (2026-12-12)

- [x] Public store rebuilt like Osijo's reference video: dark header with Open now + EN/SW toggle, category tabs with counts, duration filter chips, lowest-price-first bundle cards, Message the shop (WhatsApp), Online shop by Bingwa footer, full Swahili UI.
- [x] Checkout/order flow unchanged server-side; typecheck clean.
- [ ] Osijo opens his shop on the phone and confirms it matches the video.

## Phase 37 — Email verification (2026-12-12)

- [x] Kit-style 6-digit email verification: code emailed at signup, dashboard verify banner with resend, Google sign-ins auto-verified, existing accounts backfilled. Migration 0027.
- [x] Tests 18/18 (emailVerification + googleAuth + deviceSecurity); typecheck clean.
- [ ] Osijo sends a Gmail app password for Bingwa so SMTP can be configured and codes actually send.

## Phase 38 — Seller access self-heal (2026-12-12)

- [x] Existing accounts without a shop (incl. owner/admin Google account) are provisioned automatically; requireSeller self-heals instead of locking out. Suspended memberships stay blocked.
- [ ] Osijo refreshes the dashboard and confirms it loads.

## Phase 47 — Customer outcome messages (2026-12-13)

- [x] Five outcome templates + switches in Advanced Setup (Failed, Unavailable, Disabled, Already recommended, Auto-scheduled), defaults off, once-per-target, real triggers only. Migration 0031.
- [x] Tests: stored-settings + settings 48/48; typecheck + client build clean.

## Phase 48 — Encrypted Backup & Restore (2026-12-13)

- [x] Advanced Setup → Backup & restore: pick Plans/Settings/Customers/Schedules, password (min 8, confirmed), browser-side AES-GCM + PBKDF2-SHA256 (210k) `.bingwa-backup` download; server never sees the password.
- [x] Restore decrypts in browser (wrong password = clean error), summary + confirm, then strict server validation in shared/backup.ts (caps 1000 plans / 5000 customers / 1000 schedules, ids stripped, token/balance/subscription/order/payment fields rejected whole — never exported or restored).
- [x] Upserts: plans by name+category, customers by phone, settings via validateSellerSettingsInput, schedules inserted only for existing plans/future times/non-blacklisted/non-duplicates, skipped counted; no SMS sent on restore.
- [x] Fixed seller.settings.update strict input missing the Phase 47 message fields.
- [x] Tests: shared/backup 11/11 + stored-settings re-run; typecheck + client build clean. Not deployed yet; DB write paths not run against live MySQL.

## Phase 49 — M-PESA inbox + executor settings (2026-12-13)
- [x] Executor M-PESA inbox: READ_SMS/RECEIVE_SMS, live receiver + missed-messages scan on launch, verified-senders filter (default MPESA,SAFARICOM,BINGWA-PAY,334; checked on phone and server), batch sync endpoint with dedupe, tested SMS parser (shared/mpesaInbox.ts). Migration 0032.
- [x] M-PESA Messages page (search, Copy, Rerun, status chips) + nav + dashboard card. Rerun never marks an order paid from SMS text: links only to an already-verified payment by receipt code, otherwise flags a matching waiting order for manual review (idempotent, audited).
- [x] OFFERS auto-reply (cached price list from server, organisation header, max 1/hour/sender, default off).
- [x] USSD settings wired in executor: retry delay, key input delay, auto-close dialogs, notify on processing/failed, vibration. App settings: theme, home data range (dashboard), auto-delete retention, client-metrics thresholds (Customers badges), save clients to phone contacts, phone notifications, share/clear redacted logs.
- [x] Eddy Pay token field: stored server-side, masked everywhere, excluded from backups, honestly "not connected" (no endpoint invented). Week start + signature learning number stored-only and labelled. Organization field on Profile.
- [x] Executor bumped to 0.4.7 (code 24) in build.gradle.kts.
- [ ] NOT verified: Kotlin not compiled here (APK build on VPS), no real-device SMS/OFFERS/theme run, DB paths not run against MySQL, migration 0032 not applied. Deploy handled separately.

## Phase 50 — Executor Google sign-in fix (2026-12-15)
- [x] Root cause: Phase 46 WebView allowlist kicked accounts.google.com to Chrome, so the session cookie landed in Chrome and hasSession() stayed false.
- [x] Fix: Google sign-in hosts load in-app (all other external hosts still go to browser), "; wv" stripped from WebView UA (disallowed_useragent), CookieManager accept + third-party + flush on page finish, header refresh on return to Bingwa host. Executor 0.4.8 (code 25).
- [ ] Osijo confirms real Google sign-in round-trip on his phone; if Google still refuses the WebView, next step is Custom Tab + deep link.

## Phase 51 — Executor security audit + hardening (2026-12-15)
- [x] Audited manifest/exported/permissions, token store, logs, WebView, SMS, network, accessibility, update path. Already-good list + honest limits in docs/phases/PHASE-51-EXECUTOR-SECURITY.md.
- [x] Fixes: update download refuses redirects; APK signer+package verified before install; dataExtractionRules exclude all backup/transfer; BootReceiver permission; WebView file-URL access explicitly off + page downloads refused. Executor 0.4.9 (code 26).
- [ ] Osijo confirms 0.4.9 installs over 0.4.8 and automation still runs on his phone.

## Phase 52 — Browse plans library (2026-12-24)
- [x] Data plans: search (name/price), Browse plans card + Check now (honest change/new/no-change toast, never mutates seller plans), category chips with counts, one merged group per normalised category (+ Uncategorized).
- [x] Browse screen: N in library · M new, All/New chips, Clear selection, grouped checkbox cards (New/Added, KES · USSD pppp), real delivery-success stats from recorded attempts only ("No sales data yet" otherwise), footer note + Add N (disabled at 0); adds switched OFF, dedupes, signatures applied.
- [x] Plan cards: KES · costs · +Y/-Y profit colours, blue Signature / amber No-signature badge, SIM badge, instant optimistic toggle with rollback, off plans dimmed + "· off".
- [x] "For all plans" globals (bundles SIM, messages SIM, auto retry, points; defaults PLAN) in sellerSettings migration 0033, validated, two-way sync, honoured in job claim/retry/message-SIM/effective points. adminOffers.category + admin dropdown + seed mapping.
- [x] Tests: shared/plansLibrary 12/12; focused 73/73; tsc + vite build clean. Executor unchanged 0.4.9 (WebView + server-side SIM).
- [ ] Osijo phone check: browse/add/toggle feel in executor, Check now toast, global SIM actually dials chosen SIM.
