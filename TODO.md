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

Stop gate reached — Phase 11 (super-admin operations) has not been started.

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
