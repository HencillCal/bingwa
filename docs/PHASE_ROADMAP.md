# Phase Roadmap

The project advances one phase at a time. After each phase, implementation stops until the user explicitly says `CONTINUE TO NEXT PHASE`.

## Phase 0 — Repository inspection and project blueprint

Create the agent rules, architecture, requirements, open-decision register and roadmap. Record toolchain/infrastructure evidence and observable reference behavior. Do not build the actual customer application. **Stop gate:** documentation consistency check.

## Phase 1 — Project initialization and design system

Establish the approved application foundation, environment validation, layout, reusable UI components, typography/spacing/colour tokens, responsive navigation, professional landing page, formatting and development scripts. Resolve the framework/dialect decision before making a stack migration. **Stop gate:** starts, typechecks, builds, and basic mobile layout is verified.

## Phase 2 — Customer storefront

Using clearly labelled demo catalogue data, implement seller slug routing, seller header/contact information, category navigation/counts, package cards, search, filtering, selection, checkout fields, same-number behavior, order summary, loading/empty/error/success states, and a responsive confirmation flow. No real inventory or payment claims. **Stop gate:** multiple sellers, search/filter, validation, phone normalization and mobile layout tests pass.

## Phase 3 — Persistent data architecture

Implement the selected Drizzle dialect, normalized seller/catalogue/order/payment/fulfilment tables, relationships, additive migrations, seed data, indexes, tenant ownership constraints and transaction-safe operations. **Stop gate:** schema/migration/integration and cross-tenant tests pass.

## Phase 4 — Authentication and seller onboarding

Implement seller membership, roles, permissions, onboarding, approval, suspension/reactivation, secure sessions and protected dashboard routes. **Stop gate:** authorization and object-access tests pass.

## Phase 5 — Seller dashboard and catalogue management

Implement seller branding/contact settings, product/category management, seller prices/availability, orders, transactions, fulfilment views and reports. **Stop gate:** seller-only isolation and workflow tests pass.

## Phase 6 — Customer orders and checkout orchestration

Implement versioned public/storefront APIs, authoritative server-side price calculation, order creation, reference generation, validation, idempotency and customer status lookup. **Stop gate:** API and end-to-end mock checkout tests pass.

## Phase 7 — M-Pesa sandbox payment integration

Implement Daraja configuration, OAuth, STK Push, callback handling, payment state transitions, duplicate callback handling, verification, timeout and reconciliation paths. **Stop gate:** sandbox-only tests and explicit integration evidence; no production activation.

## Phase 8 — Fulfilment adapters

Implement the provider interface, capability declarations, mock provider, supplier references, safe retries, status lookup and duplicate-delivery protections. Confirm supplier capabilities before adding real adapters. **Stop gate:** mock and provider-contract tests pass.

## Phase 9 — Workers and notifications

Add Redis/BullMQ only if approved and needed. Implement independent payment, fulfilment, notification, reconciliation and failed-order/manual-review jobs with locking, backoff, idempotency and structured errors. **Stop gate:** worker and ambiguity/retry tests pass.

## Phase 10A — Device USSD fulfilment: backend and web (INSERTED 2026-11-13, approved by user)

Phase 10 is paused while this phase runs. Sellers configure data plans with USSD fulfilment codes (using `*pn*` as the customer-number placeholder), selling price, reference network price, payment mode, execute/notification SIM selection, auto-retry and points toggle. Customers pay via M-Pesa (STK or till C2B); the backend verifies payment, queues a `device-ussd` fulfilment attempt, and the seller's Android executor app claims it, dials the plan's USSD code on the selected SIM with the customer number substituted, and reports the outcome back. **Stop gate:** schema/migration, C2B matching, device queue, tenant-isolation and retry tests pass; plan manager UI matches the approved reference layout.

## Phase 10B — Android executor app (INSERTED 2026-11-13, approved by user)

Native Kotlin Android app installed on the seller's phone (the phone holding the SIM that purchases bundles). Seller pairs the app with a dashboard-generated device token; a foreground service polls the device queue, executes USSD sessions through an accessibility service (reading the system USSD dialog, since `TelephonyManager.sendUssdRequest` is system-API only), selects the SIM slot per plan, retries per plan configuration, queues work offline, and reports results. **Stop gate:** app builds, executes a labelled test USSD code against a sandbox/dev backend, and honours tenant scoping; distribution is sideloading/APK (see open decisions).

## Phase 10 — Accounting and settlements (COMPLETE 2026-11-18)

Sellers choose a 5% revenue share or prepaid tokens; customers pay the seller's own till, so the platform holds no customer money and pays no seller. Delivered orders accrue commission or token usage against an append-only double-entry ledger; weekly Nairobi statements invoice commission plus any negative token balance; statements are settled by the admin and charges can be reversed only by an audited admin action. **Stop gate:** money-calculation, ledger, settlement, reversal and reconciliation invariants pass. Evidence: `docs/phases/PHASE-10.md`.

## Phase 11 — Super-admin operations

Implement platform metrics, seller operations, global catalogue, suppliers, disputes, authorized refund/reversal workflows, settlements, settings, audit logs and health visibility. **Stop gate:** admin authorization and audit tests pass.

> NOTE (2026-12-04): the Bingwa Auto port phases below reuse numbers 11–18. This original Phase 11 (super-admin operations) is **not** covered by the port and remains unstarted.

## Phase 12 — Production readiness

Complete security hardening, rate limiting, privacy operations, accessibility, performance, monitoring, backup/recovery procedures, deployment configuration, documentation and full automated test coverage. **Stop gate:** release review and explicit production authorization.

> NOTE (2026-12-04): the Bingwa Auto port phases below reuse numbers 11–18. This original Phase 12 (production readiness) is **not** covered by the port and remains unstarted.

## Phases 11–18 — Bingwa Auto port (INSERTED 2026-12-03, approved by user)

Port of the Bingwa Auto APK (`ke.co.bingwa.companion`) into the Bingwa seller app. All eight phases were built and tested in the local mirror only (2026-12-03–04) and pushed as a stack of eight draft pull requests against https://github.com/HencillCal/bingwa. **Status: built + tested in mirror, draft PR open, not merged. None of the phases is live-verified.** Evidence: `docs/phases/PHASE-11-IMPORT-EXPORT.md` through `docs/phases/PHASE-18-STORED-SETTINGS.md`. Merge order is the PR order below, one at a time, each only after its live checks pass (listed in `TODO.md`, "Before merge — live checks still outstanding").

- **Phase 11 — Import/Export Offers + Signatures:** default catalog/signatures import, import/export offers + signatures, schedule-aware fulfilment. Branch `phase-11-import-export`, draft PR #1 → `main`. Tests: 101 passed. Migration `0016`.
- **Phase 12 — Buying Tokens / Subscriptions:** Daraja STK Push purchase of time plans (Daily KES 20 / Weekly KES 120 / Monthly KES 400) and token packs (150/300/600 for KES 30/50/100); server-verified activation; subscription/token gating. Branch `phase-12-token-buying`, draft PR #2 → `phase-11-import-export`. Tests: 131 passed. Migration `0017`.
- **Phase 13 — Customers + Job Scheduler:** customers (normalised phones, statuses, backfill, Sync Contacts) and scheduled sales promoted by STK Push. Branch `phase-13-customers-scheduler`, draft PR #3 → `phase-12-token-buying`. Tests: 158 passed. Migration `0018`.
- **Phase 14 — Bulk SMS:** 5 templates, recipient filters, SIM Auto/1/2, executor-side SmsManager sending, campaign queue + per-recipient reporting. Branch `phase-14-bulk-sms`, draft PR #4 → `phase-13-customers-scheduler`. Tests: 191 passed. Migration `0019`.
- **Phase 15 — Transactions + Dashboard:** Transactions search/filters/pagination and Dashboard sales overview (Success/Failed/Unmatched, airtime used, platform fees, weekly chart, recent transactions). Branch `phase-15-transactions-dashboard`, draft PR #5 → `phase-14-bulk-sms`. Tests: 214 passed. No migration.
- **Phase 16 — Permissions + Advanced Setup:** Permissions page (phone-reported statuses) and Advanced Setup settings, some stored-only. Branch `phase-16-permissions-advanced-setup`, draft PR #6 → `phase-15-transactions-dashboard`. Tests: 236 passed. Migration `0020`.
- **Phase 17 — Support & Help + Profile:** Support page (11 FAQs, WhatsApp wa.me/254702064973, guided-setup banner) and Profile sign-out that pauses automation. Branch `phase-17-support-profile`, draft PR #7 → `phase-16-permissions-advanced-setup`. Tests: 254 passed. Migration `0021`.
- **Phase 18 — Stored-only Advanced Setup features, made real:** six of the seven stored-only settings now have real machinery (Auto-Save Contacts, Resolve Masked Numbers, Welcome SMS, Global Auto-Confirmation SMS, Remote Control gate, Cloud Sync gate). Branch `phase-18-stored-settings`, draft PR #8 → `phase-17-support-profile`. Tests: 283 passed. Migration `0022`.

One feature remains unimplemented: the **sender filter** (Advanced Setup) stays stored-only — Daraja C2B callbacks carry no sender field and the executor has no SMS intake, so there is nothing to filter; building an SMS payment-detection channel here would be unverifiable and could mark orders paid on forged text. **Stop gate:** `pnpm db:push` for migrations 0016–0022 + `drizzle-kit generate` (GitHub's `drizzle/meta/_journal.json` is stale, ending at 0015), `./gradlew assembleDebug` in `android-executor/` (Kotlin was not compiled in any phase), real Daraja sandbox STK runs, and real-device SMS/permission/pause runs — per phase, as listed in `TODO.md`.

## Phase 24 — Support, customers, token earning, pairing security, admin panel (2026-12-05)

Customer payment copy says only “You will pay using M-Pesa”; Bingwa support is +254769365617 / info@hencill.com. Purchasing numbers save automatically. Billing/commission accrual is removed in favour of subscription and token-pack earnings. New pairing keys are encrypted for verified reveal (passkey/password/email code), revoke requires verification, and revoked phones purge within 72 hours. `/admin` exposes seller applications to accept first. Migration `0024`. Email codes require SMTP configuration; password/passkey confirmation works without it.

## Phase 27 — Daraja Till linking + STK-push query reconciliation (2026-12-09)

Daraja uses two numbers: `MPESA_SHORTCODE` is the Store / Head Office number (BusinessShortCode and the STK password) and `MPESA_TILL_NUMBER` is the Buy Goods Till that receives the money (PartyB). With a Till linked the transaction type defaults to CustomerBuyGoodsOnline in production; an explicit `MPESA_TRANSACTION_TYPE` overrides the default. A malformed Till number is ignored rather than routing money to it. ResultCode 1032 (customer cancelled the STK prompt) is now a cancellation, not a failure — the order stays retryable. Stale PENDING payments are reconciled by querying Daraja directly (`/mpesa/stkpushquery/v1/query`) and settling through the same verified apply path as a callback, so a mismatched query result cannot credit anything; rows the query cannot settle still go to manual review. No migration. Evidence: `docs/phases/PHASE-27-DARAJA-TILL.md`. Still needs Osijo: production Daraja consumer key / secret / passkey + Store / Head Office number + Till number after Go Live approval; sandbox keys cannot go live.

## Phase 28 — Token Wallet 2.0 foundation (2026-12-10, Bingwa 2.0 Phase 1)

Immutable token ledger (`tokenLedgerEntries`, append-only — every token movement is a row, balances are derived, never overwritten), atomic token reservations at job-claim time (`tokenReservations`, 10-minute lease; a second claim with one token left is refused and the attempt stays PENDING), buy idempotency keys (one UUID per buy tap, unique index on `(storefrontId, idempotencyKey)` — a double-tap or retried request replays the original purchase instead of charging twice), raw STK callbacks retained (`stkCallbacks`, stored before parsing, best-effort), unique index on `ussdPurchases.receipt`, and a read-only wallet statement for sellers. Reservations only for token-funded jobs — never for active time subscriptions — and settle on DELIVERED / release on FAILED or UNKNOWN, so a seller is never charged for a delivery that did not happen. Migration `0025` (hand-written — the Drizzle journal still ends at 0015; reconciliation is a deploy-time prerequisite, see the phase doc). One-off opening-balance backfill script `scripts/backfill-token-ledger.mjs` reconciles exactly and blocks on any mismatch, never adjusting a live balance. Evidence: `docs/phases/PHASE-28-TOKEN-LEDGER.md`. Tests: 324 passed (303 baseline + 21 new). Still needs, before deploy: journal reconciliation on staging, migration 0025 applied to live TiDB, backfill dry run then `--apply`, and a real STK buy proving one credit in the wallet statement.

## Phase 29 — Live fulfilment failures: honest confirmations, manual review, executor 0.4.3 (2026-12-11)

A real KES 20 test (order `MB-3A638D4A6A7443748786`, 250MB 24Hrs) was paid (receipt ULB4W5EGSK) but the customer got a "Confirmed! You have received 250MB" SMS before anything was delivered, and the executor reported UNKNOWN on Safaricom's "Invalid choice" screen with the order stuck in MANUAL_REVIEW and no way to resolve it. Fixes: the confirmation SMS is now sent only on DELIVERED (once per order, toggle-gated); on UNKNOWN the customer gets an honest "We are checking your order" message instead. The executor no longer completes a run on the interim "USSD code running…" dialog, reports FAILED with the full dialog text on menu rejection and dismisses the session cleanly, and ships a USSD-console test mode that prints every menu screen — but offer b2's code (`*180*5*2*pn*2*1#`) was deliberately NOT changed, because no public source verifies the current *180# step numbering (open decision 27: Osijo walks the menu once on the phone). Sellers can now resolve MANUAL_REVIEW from the Orders page or track-order view: "Retry fulfilment" (fresh attempt, new reservation, never re-charges the customer) or "Mark as delivered" (records who/when, no token charge, no refund mechanism exists — the money sits in the Till). Customers no longer import the phone book: contacts sync only enriches names on existing customers, with a Purchased filter/badge; the 2,000 existing zero-purchase rows were not deleted (needs Osijo's yes). Subscription buy buttons now give visible feedback under the banner (the tap did nothing when the phone field was empty), the paused banner branches on the server's `canUseUssd`, the native dashboard has a big token card (available vs held, from the device-status endpoint) and permanent scroll indicators, and the WebView intercepts tel:/mailto:/sms:/whatsapp:/wa.me links into ACTION_VIEW intents. STK AccountReference shortened to `MB<orderId>` (Daraja max 12 chars) with a guard in `buildStkPayload`. Track-order copy is per-state with the leaked internal fragment removed. Executor bumped to 0.4.3 / code 20 (build + publish on the VPS; `/api/executor/version` reads `EXECUTOR_VERSION_NAME`/`EXECUTOR_VERSION_CODE` from env). Migration `0026` (manual-delivery audit fields, `sellerAutoSms.kind` CHECKING). Evidence: `docs/phases/PHASE-29-LIVE-FULFILMENT-FIXES.md`. Tests: 337 passed (324 baseline + 13 new). Still needs: migration 0026 applied to live TiDB, executor 0.4.3 built/published on the VPS with the version env vars set, Osijo's one-time *180# menu walk, and a live retest proving the checking SMS / delivery-only confirmation timing.

## Phase 30 — SEO pass + store WebView scrollbar, executor 0.4.4 (2026-12-11)

Live audit (curl, what a crawler receives): every page served the same generic title with no description, OG/Twitter cards, canonical or JSON-LD; `robots.txt` was Cloudflare's managed template with the SPA shell appended; `sitemap.xml` was just the shell HTML; and the store in the executor app showed no scroll line because Phase 29's permanent scrollbars covered only the native ScrollViews, not the WebView. Fixes: per-page titles/meta/OG/canonical/JSON-LD injected server-side into the served shell (`server/seo.ts`, pure and unit-tested), with the shop name on `/store/:slug` when the storefront is open; real `GET /robots.txt` (public pages allowed, seller/admin/api/account/order disallowed, AI-training crawlers disallowed, Sitemap line) and `GET /sitemap.xml` (static public pages + one entry per open shop) served before the SPA catch-all; the template comment block removed from `client/index.html`. The WebView now sets a permanent visible vertical scrollbar (`isVerticalScrollBarEnabled`, no fading, inside-overlay) and the site CSS draws a styled visible scrollbar, so the store shows a scroll line in the app and in browsers. Executor bumped to 0.4.4 / code 21. Evidence: `docs/phases/PHASE-30-SEO-WEBVIEW-SCROLLBAR.md`. Tests: 357 passed (337 baseline + 20 new). No migration. Still needs: post-deploy curl verification (shop name in `/store/onginjo` title, clean robots, shops in sitemap), VPS build + publish of executor 0.4.4 (needs the VPS password — not stored), and Osijo opening the store on the updated phone to confirm the scroll line.

## Phase 31 — SEO quick fixes: sitemap, real 404s, public-page caching (2026-12-11)

Live measurement after Phase 30 confirmed the SEO basics and found three defects: the sitemap listed noindex /login and /order/status; unknown paths and unknown shop slugs returned 200 (soft-404); public shells were uncached at the edge. Fixes: sitemap lists indexable pages only; `SeoMeta` carries `httpStatus` and `cacheable` — unknown routes and confirmed-missing shops serve a real 404, a failed shop lookup still serves generic 200 tags, and only public shells (home, signup, legal, open shops) carry edge-cache headers while seller/admin/login/order shells are `private, no-store`; a Cloudflare cache rule for the public paths respects the origin headers. Evidence: `docs/phases/PHASE-31-SEO-QUICK-FIXES.md`. Tests: 359 passed. No migration, no executor change. Still needs: Google Search Console verification by Osijo to measure indexing and rankings.

## Phase 32 — Accessibility: contrast palette, viewport zoom, drawer focus (2026-12-11)

PageSpeed on the home page scored Performance 100, Best Practices 100, SEO 100, Accessibility 83/85. Source audit with computed WCAG ratios found the drag: colour contrast (primary green 4.44:1, white on primary button 3.30:1, muted text ~3.0–3.4:1, storefront greens ~3.2–3.9:1), a zoom-disabling viewport, a closed drawer that stayed keyboard-focusable, small step-link targets, and colour-only footer links. The palette was darkened site-wide to pass 4.5:1 on white and the site's tints, maximum-scale removed, drawer made inert while closed, targets padded, footer links underlined. Evidence: `docs/phases/PHASE-32-ACCESSIBILITY.md`. Tests: 359 passed. No migration, no executor change. Still needs: a fresh PageSpeed run to confirm the score.

## Phase 33 — bingwa.hencill.com becomes the main address (2026-12-12)

Osijo moved Bingwa's public address to bingwa.hencill.com. The domain already pointed at the VPS; it was added to nginx and the certificate expanded, then made canonical: SITE_URL default and index.html tags now use https://bingwa.hencill.com, jinwiiltech public pages 301 to the same path on hencill, and jinwiiltech keeps serving /api, seller/admin/account/order/login and assets so the executor app and existing sessions are untouched. Cloudflare cache rule and robots settings mirrored on the hencill.com zone. Evidence: `docs/phases/PHASE-33-HENCILL-MAIN-DOMAIN.md`. Still needs: Google OAuth callback URI registration for the new domain, and a Search Console property for hencill.com.
