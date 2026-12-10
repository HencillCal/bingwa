# Open Decisions

## 1. Application framework and database dialect

**Status:** unresolved. The source brief recommends Next.js App Router with PostgreSQL and RLS. The initialized managed project is a React/Vite/Express/tRPC/Drizzle starter with a managed MySQL-compatible database. Before Phase 1/3, decide whether to continue on the initialized stack or request a documented migration/alternative infrastructure.

## 2. Seller payment model

**Status:** unresolved. Decide whether sellers use their own authorized M-Pesa merchant configurations or the platform uses a central authorized collection arrangement with seller accounting and settlements. Do not activate production payments before business, merchant and regulatory authorization exists.

## 3. Telecom fulfilment supplier

**Status:** unresolved. Confirm the exact Kenyan products, network coverage, pricing, delivery permissions, transaction lookup behavior, wallet behavior and retry semantics for each authorized supplier. Africa’s Talking availability must not be assumed to cover every requested Safaricom product.

## 4. Authentication provider and seller onboarding

**Status:** partially constrained. The starter includes platform OAuth helpers and a users table. Decide whether the production seller flow uses the platform authentication capability, Better Auth-compatible self-managed accounts, or another authorized provider. Define invitation, approval, suspension and account recovery policies.

## 5. Tenant enforcement strategy

**Status:** unresolved pending database choice. Define the database-level enforcement strategy. PostgreSQL RLS is requested in the brief, but the current managed database is MySQL-compatible. Application service scoping is mandatory regardless of the final database.

## 6. Kenyan data-protection operations

**Status:** unresolved. Confirm data-retention periods, customer notice/consent wording, controller/processor roles, breach handling, ODPC registration requirements, access/export/deletion procedures, and where payment callback payloads may be retained.

## 7. Settlement and ledger policy

**Status:** resolved by user approval on 2026-11-18 (see decision 18). Commission basis, rounding, settlement cadence, reversal ownership and reconciliation ownership are now defined. Tax/fee treatment, payout approvals (no payouts exist because the platform never holds customer money) and the provisional token price remain open; see decision 18.

## 8. Public domain and URL strategy

**Status:** unresolved. Confirm production domain, seller slug uniqueness policy, reserved slugs, custom domains, and whether the first release supports only path-based storefronts.

## 9. Notification channels

**Status:** unresolved. Confirm SMS provider, sender identity, transactional templates, delivery-status expectations, optional email provider, and customer support escalation details.

## 10. Infrastructure services

**Status:** staged. Redis/BullMQ, object storage, monitoring, rate limiting and production deployment are not enabled in Phase 0. Enable each only when its phase needs it and document cost, retention and operational ownership.

## 11. USSD execution constraint (added 2026-11-13, Phase 10A/10B)

**Status:** accepted constraint. USSD is a GSM network feature: only a device holding the SIM can execute it, and Android's `TelephonyManager.sendUssdRequest` is a system API unavailable to third-party apps. Fulfilment therefore requires a native Android executor app on the seller's phone that dials the plan USSD code and reads the system USSD dialog through an accessibility service. A website-only product cannot fulfil via USSD; the web platform manages plans, payments and queueing.

## 12. C2B till payment detection and matching (added 2026-11-13, Phase 10A)

**Status:** partially constrained. Daraja C2B confirmation callbacks can deliver till/paybill payments server-side, but each seller shortcode must be registered on the Daraja portal by the seller with the platform confirmation URL. A till payment carries no order reference, so payment-to-order matching is by exact amount + normalized paying phone + storefront shortcode + time window; zero or multiple matches escalate to manual review. STK Push remains the unambiguous primary path. C2B confirmation callbacks cannot be cryptographically verified by the platform; raw payloads are retained and reconciliation rules must be confirmed before production activation.

## 13. Device executor distribution and SIM requirements (added 2026-11-13, Phase 10B)

**Status:** unresolved. Play Store policy restricts accessibility-service USSD automation, so distribution is expected to be direct APK sideloading. The executor phone must hold the Safaricom line whose balance purchases the bundles, stay powered and online, and the accessibility service must be enabled per device; OEM dialer differences may require per-device parser tuning. Whether the platform supplies managed executor devices or sellers use their own is a business decision.

## 14. Plan points/loyalty (added 2026-11-13, Phase 10A)

**Status:** deferred. Plans carry a points toggle and fulfilment can award points, but accrual rates, redemption rules and liability accounting are part of the paused Phase 10 accounting work; no points are promised to customers until those rules are approved.

## 15. Local development sign-in (added 2026-11-14)

**Status:** development-only, accepted. The platform's only real identity provider is Manus OAuth, which needs credentials this local environment does not have. `POST /api/dev/login` therefore mints a session for a fixed local seller (`dev_local_seller`, storefront `dev-store`) so the seller pages can be exercised against the local database. It is registered only when `NODE_ENV !== "production"` **and** `DEV_LOGIN_ENABLED=true`, rejects any request whose socket address is neither loopback nor a private LAN range (so a phone on the same Wi-Fi can test the seller UI at `http://<pc-lan-ip>:3000`), and grants the `seller` role only — never `admin`. Because the shared session cookie is `Secure; SameSite=None` for the HTTPS preview proxy, this dev-only route falls back to a plain `HttpOnly; SameSite=Lax` cookie when the request arrives over http, since browsers reject Secure cookies on non-HTTPS LAN origins. Anyone on the local network can therefore sign in as the throwaway dev seller while the server runs with this flag — acceptable only on a trusted development network. The local `MANUS_PROJECT_ID`/`MANUS_JWT_SECRET` values in `.env` are throwaway and must be replaced with real platform values before any deployment. This route must not be carried into a hosted build.

## 16. Self-managed email/password seller accounts (added 2026-11-16)

**Status:** accepted for development, production policy unresolved. Seller sign-up and sign-in now exist as real accounts (`POST /api/auth/signup`, `POST /api/auth/login`) beside Manus OAuth, because the supplied store-admin reference shows a first-party account form and inventing a non-functional form was not acceptable. Passwords are stored as `scrypt:<salt>:<hash>` and compared with `timingSafeEqual`; the login route is throttled per IP (10 attempts / 15 minutes) and returns one generic error for unknown email and wrong password. Still unresolved before production: whether self-managed accounts remain a supported identity path, email verification and password reset (neither exists — the sign-up page states verification is not enforced), account lockout/recovery handling, and how these accounts coexist with platform OAuth identities. The shared session cookie rules and one-year token lifetime apply to both paths.

## 17. Client-side QR rendering dependency (added 2026-11-16)

**Status:** accepted. `/seller/qr` renders the shop QR in the browser with the `qrcode` npm package (with `@types/qrcode` as a dev dependency), so no shop URL is sent to an external QR service. The package adds roughly one transitive dependency tree to the client bundle; if supply-chain surface needs to shrink, an in-house encoder or server-rendered SVG can replace it without changing the page contract.

## 18. Phase 10 billing rules (added 2026-11-18, approved by user)

**Status:** approved for development; token price provisional. The user approved these rules for Phase 10:

- **Seller chooses the model.** Each seller is billed either `REVENUE_SHARE` (5% of the order selling price, `revenueShareBps = 500`, rounded down to whole KES) or `TOKENS` (prepaid credit in KES, one token usage charge per delivered order). The seller switches mode in `/seller/billing`.
- **The platform never holds customer money.** Customers pay the seller's own M-Pesa till. There are no platform payouts and no seller wallet withdrawals; commission and token credit are invoices collected by the platform, modelled as a receivable (`AR.SELLER.<storefrontId>`).
- **Weekly statements.** Statements close on Nairobi (UTC+3, no DST) Monday–Sunday weeks, one statement per storefront per week. A week with no open charges and non-negative token credit produces no statement; a fully prepaid week produces a nil statement that records usage and is marked paid without a cash posting.
- **Negative token balances are billed at close.** Usage above prepaid credit is invoiced on the next statement (`tokenCreditKes`) and the stored balance is reset to zero by a `settlement-issue` posting.
- **Reversals are admin-only and audited.** A commission charge already on a non-void statement cannot be reversed. A token-usage charge may be reversed after statement close because the money was collected at top-up time; the reversal restores the seller's credit. There is no cash refund flow yet.
- **Provisional values.** `tokenPriceKes = 5` and `tokensPerOrder = 1` (KES 5 per delivered order) are placeholders stored in `accountingSettings` so they can change without a code change. The real token price, the 5% rate's VAT treatment, supplier-cost accounting, points liability and manual-review order treatment remain unresolved business decisions.
- **Automation pending.** Week close is currently triggered by an admin action (`admin.billing.closeWeek`), not a scheduled job. Decide whether a worker closes weeks automatically, and who is notified, before production.

## 19. Billing access during local verification (added 2026-11-18)

**Status:** development-only. Admin billing procedures require the real `admin` role and Manus OAuth, which this local environment does not have. Admin billing APIs were verified locally by temporarily setting the dev seller's role to `admin`, calling the procedures, and restoring the role to `seller` immediately afterwards (see `docs/phases/PHASE-10.md`). Production admin access stays behind OAuth and the server-side role check.

## 20. Executor update advertisement (added 2026-11-18)

**Status:** accepted for development. The executor's **Check update** compares the installed `versionCode` with the unauthenticated `GET /api/executor/version`, which returns `EXECUTOR_VERSION_NAME` (default `0.2.9`), `EXECUTOR_VERSION_CODE` (default `11`) and `EXECUTOR_APK_URL`, plus `apkUrl`: the explicit URL when set, otherwise `<request origin>/api/executor/apk` whenever `apks/bingwa-executor.apk` exists next to the server's working directory. That route streams the local file as `application/vnd.android.package-archive` with `Cache-Control: no-store` and returns `404` when no build is published. Since 2026-11-20 a newer build is downloaded by the phone and handed to Android's installer (see decision 22); the operator still taps the system confirmation. The version response contains no seller data. Because the server only checks that the file exists, the two `EXECUTOR_VERSION_*` values are hand-maintained and must be bumped together with `android-executor/app/build.gradle.kts`; a stale value would make phones report the wrong "up to date" answer or offer an older APK.

## 21. Executor hides the platform address and starts at sign-in (added 2026-11-19)

**Status:** accepted for development; production value still to be supplied. The user asked that the website address be hidden from the operator, that everyone sign in, and that tapping a store shortcut open the site directly.

- **Compiled-in address.** `android-executor/app/build.gradle.kts` writes `BuildConfig.PLATFORM_URL` from the Gradle property `bingwaServerUrl` (or the `BINGWA_SERVER_URL` environment variable; empty when neither is set). `DeviceApi.baseUrl` returns a value stored on the phone when one exists, otherwise this compiled address. Builds copied to `apks/` are made with `-PbingwaServerUrl=http://<dev-host>:3000`, so the current development server is baked in; a production build must pass the real public address.
- **No address in the UI.** The server-URL field is gone from Profile, Executor & pairing, App settings, the drawer footer, the header subtitle, the home banner, the checklist and the update messages. Every site shortcut (`Open store`, plus the drawer's seller modules) loads the address directly. The header subtitle now shows the storefront name when the executor is paired and "USSD Automation" otherwise.
- **Hidden developer tier.** Seven taps on the **App version** row in App settings open a "Platform address" dialog that shows and edits the address stored on the phone. It is the only place the address is visible or changeable; the dialog is reachable deliberately, not by accident. Tapping the row seven times does nothing else — it no longer opens Updates (Updates stays in the drawer).
- **Sign-in gate.** The app opens on `/login` in its WebView until a `webdev_app_session` cookie exists for the platform address (`CookieManager`), then opens the native home screen. The drawer offers **Sign in** / **Create account** while signed out, the home banner offers **Sign in**, and Profile switches between sign-in/create-account and **Open my profile** / **Sign out**. Seller pages keep their own server-side gate, so a signed-out visitor who taps **Open store** sees the site's sign-in card and can continue from there. The executor service itself still starts from the pairing token alone, so a shop phone keeps fulfilling orders when nobody is signed in on the web session.
- **Public pages stay public.** Only the seller workspace is login-gated; `/`, `/store/:slug` and `/order/status` remain reachable without an account, because customers cannot have seller logins.
- **Pairing starts on the website (added 2026-11-19, v0.2.4).** Executor & pairing explains the three-step flow and offers a button that opens the site inside the app: **Get a pairing token** (signed in → `/seller/devices`), or **Create account** (`/signup`) plus **Sign in** (`/login`) when signed out. The web page generates and copies the one-time token; the seller returns to the same screen, pastes it and taps **Save and start executor**. The app never shows the address during this flow, and a blank compiled address sends the buttons to the hidden address dialog instead.
- **Plans can be created in the app (added 2026-11-19, v0.2.5).** The drawer's **Data plans** entry is now a native screen, not a web link. It lists the paired shop's plans from `GET /api/device/plans` and saves new ones through `POST /api/device/plans`, both authenticated by the executor's `bwd_…` pairing token. The server derives the storefront from that token (`authenticateDeviceToken`), so the phone can only ever read or write the paired shop's catalogue — the token cannot name another storefront. Payloads pass the same `sellerPackageInput` Zod schema the tRPC seller screen uses, and USSD codes must contain the `*pn*` customer-number placeholder. Plans become visible to customers immediately; the phone never sends a price the server trusts blindly, because the schema bounds it and the web checkout still recalculates.
- **Consequences.** A phone with neither a compiled address nor a stored override shows a "Bingwa address missing" card that opens the hidden dialog; every pairing/update action explains the same instead of asking for a URL. Builds without `-PbingwaServerUrl` therefore need one manual address entry before first use.

## 22. Executor installs its own updates and guards the pairing token (added 2026-11-20)

**Status:** accepted for development; distribution posture still to be decided. Compiled from the user's request that **Check update** actually update the app and that the pairing token require a fingerprint or password before it is edited or removed.

- **Self-update.** `REQUEST_INSTALL_PACKAGES` is declared and the downloaded APK is exposed through a `FileProvider` (`${applicationId}.fileprovider`, cache path `updates/`) so the install intent stays inside the app sandbox. Android requires the operator to allow installs from Bingwa once (`ACTION_MANAGE_UNKNOWN_APP_SOURCES`); the app explains that instead of failing silently. A silent or unattended install would need device-owner (DPC) privileges, which this distribution does not have.
- **Trust boundary.** The APK is fetched over the same unauthenticated channel as the version check, so an attacker who controls the platform host or the LAN can offer a different build. That is acceptable while the advertised build is a debug APK on a private development server; before any public release the APK must be served over HTTPS and signed with a release key, and phones must already carry that key so Android rejects foreign updates.
- **Screen-lock gate.** Editing or removing a saved token calls `KeyguardManager.createConfirmDeviceCredentialIntent`, which uses whatever the phone's secure lock is (fingerprint, PIN, pattern or password) without adding the biometric library. If the phone has no secure lock, the app refuses the change and asks for one — the seller can still revoke the token from **Executor phones** on the website, which invalidates it server-side.
- **Website revoke confirmation (added 2026-11-21, v0.2.7).** `devices.revoke` requires the account password when one is set, otherwise the phone's exact label; the check lives in `revokeDeviceLink`, so calling the procedure directly cannot skip it. Profile's **Account security** card sets or replaces that password (`seller.security.setPassword`), and the revoke dialog waits through a visible 10-second countdown with Undo before any request is sent, so nothing is removed on a stray click or a reload. The token is not recoverable after revocation; a new one must be paired.
- **A rejected token is kept, not deleted (added 2026-11-21, v0.2.8).** `DeviceApi` used to call `clearCredentials()` and throw one generic message on any `401`, so a token that the server no longer recognised (revoked, replaced by a newly generated token, or issued by a different database) was silently erased and the app fell back to "Not paired yet" with no explanation. That is what made an update look like it had lost the pairing. The four `401` sites now throw `DeviceApiAuthException` and leave the token in place; Pair phone shows "This phone's token was rejected" with **Get a new token** and the existing screen-lock-gated **Edit token**, the checklist and App settings report the same, and `ExecutorService` backs off for 60 s with a notification instead of looping. Removing the token from the app or revoking it on the website are now the only ways it disappears locally.

## 23. Phone-side M-Pesa SMS trigger and package disambiguation (proposed 2026-11-21, not implemented)

**Status:** proposal only. The user asked that the executor switch the phone on, read the till's M-Pesa message, take the amount and payer number and dial the USSD purchase for that number by itself, and asked how it would tell which plan a same-price payment buys. No code is written because this is a new phase, and phases start only on `CONTINUE TO NEXT PHASE`.

- **Never infer the plan from the amount.** Several live plans can share a price (KES 20 for SMS, data or minutes), so amount-only matching is ambiguous by construction. The order is the discriminator: checkout already stores the chosen offer, its server-recalculated KES amount and the customer's payment number before money moves.
- **Payment truth stays server-side.** An SMS may be forwarded as a trigger (`POST /api/device/till-message` with amount, payer, timestamp, raw text), but an order becomes paid only from the verified Daraja C2B callback or the seller's explicit confirmation. The phone then receives the existing fulfilment job and dials the plan's USSD code exactly as today; the SMS path adds a trigger, not a second source of truth.
- **Ambiguity policy.** 0 matching orders → store the payment as unmatched and notify the seller. Exactly 1 (same storefront, unpaid, same amount, same payer when present, inside a 15-minute window) → attach it and queue fulfilment. More than 1 → do not guess; show it to the seller to resolve.
- **Cheap ways to keep matching exact.** Keep live plan prices unique per storefront (KES 20 / 21 / 22 for SMS, data and minutes), or move to a Paybill whose per-order account reference identifies the order in the M-Pesa message.
- **Android constraints.** Reading SMS needs `RECEIVE_SMS` (a restricted permission outside Play), a background receiver that survives Doze, a battery-optimisation exemption on aggressive OEMs, and the same accessibility service and seller float the USSD purchase already needs. That is why it belongs in its own phase rather than a patch.


## 24. Self-hosting the platform on the seller's own VPS (proposed 2026-11-21; executed 2026-11-22, see 26)

**Status:** proposed; verified only against the local development stack, never against a real VPS. The user asked whether the website can live on their own VPS and how the database would be set up.

- **What has to run.** Two processes are needed: MySQL 8-compatible and `node dist/index.js` (`pnpm start`) after `pnpm build`. `pnpm build` writes the client to `dist/public` and the bundled server to `dist/index.js`; in production `serveStatic` serves `dist/public`, so the working directory layout matters. The checked-in `Dockerfile` performs the same steps (`node:22-bookworm-slim`, pnpm 10.18, `pnpm build`, `node dist/index.js`) and can be used instead of a bare-metal install.
- **Database.** A fresh database starts empty; `pnpm db:migrate` applies the 15 checked-in Drizzle migrations (`drizzle/0000_*` … `0015_*`). `DATABASE_URL` is the only database setting (`mysql://user:password@127.0.0.1:3306/bingwa`). The database must not be exposed on a public port; bind MySQL to loopback or a private network.
- **Required environment.** `NODE_ENV=production`, `PORT`, `DATABASE_URL`, `MANUS_JWT_SECRET` (signs session cookies — password sign-in fails without it), `APP_BASE_URL` and `MPESA_CALLBACK_URL` pointing at the public HTTPS origin, plus the Daraja sandbox values. `MANUS_PROJECT_ID` / `MANUS_OAUTH_API_URL` are only needed for Manus OAuth sign-in; sellers can register and sign in with email and password without them. `DEV_LOGIN_ENABLED` is ignored when `NODE_ENV=production`. `WORKER_SCHEDULER_ENABLED` stays off until a worker process is authorized.
- **HTTPS is not optional.** Session cookies switch to `Secure; SameSite=None` when the proxy reports `x-forwarded-proto: https` (`server/_core/cookies.ts`), and the Android WebView needs a stable origin. A reverse proxy (Caddy or Nginx + certbot) terminating TLS and forwarding to `127.0.0.1:3000` is required.
- **Executor build.** The published APK must be rebuilt with `-PbingwaServerUrl=https://<domain>`; `apks/bingwa-executor.apk` must sit in the server's working directory and the two `EXECUTOR_VERSION_*` values must be bumped together. Pairing tokens are rows in the new database, so phones pair once more after the move; the old local tokens are meaningless there.
- **Open items.** Hosting provider, instance size, domain/DNS, backup and restore policy, and release signing key (decision 22). Admin access is covered by `OWNER_EMAILS` (decision 25), so a self-hosted owner no longer needs Manus OAuth or `OWNER_OPEN_ID`; the email/password account whose address is listed there is the owner.

## 25. Owner console reached with `OWNER_EMAILS` (added 2026-11-21)

**Status:** accepted for development. The user asked for a place to see and change sellers who create accounts on the platform.

- **The problem.** `/admin/sellers` only listed seller applications, and `adminProcedure` required `role = "admin"`. On a self-hosted deployment the only ways to become admin were `OWNER_OPEN_ID` (matches Manus open ids, never the `local_<hex>` ids that password sign-ups use) or signing in through Manus OAuth. An owner who registered with email and password could never open an admin screen.
- **The bootstrap.** `OWNER_EMAILS` is a comma-separated, case-insensitive list of email addresses. Sign-up assigns `role: "admin"` when the address matches (`createPasswordSellerAccount`); `/api/auth/login` calls `promoteConfiguredOwner()` so accounts created before the variable was set are promoted on their next sign-in. There is no self-service promotion any other way — changing `users.role` requires database access or an already-admin account.
- **The directory.** `admin.sellers` lists every account (not only sellers) with its shop: role, membership status, slug, phones, contact email, shop status, plan and order counts, password state and dates. `admin.updateSellerAccount` edits the user's name and role, the membership status (the same `active`/`suspended` boundary `requireSellerStorefront` enforces) and the shop's name, phones, contact email and status. Prices, orders, payments and fulfilment are not editable here on purpose: they must keep coming from the authoritative server-side flows.
- **Guards.** The actor is re-read from the database on every request, so a demotion or promotion applies immediately. An admin cannot change their own role, which keeps at least one admin able to reach the console. The procedures are on `adminProcedure`, so a non-admin session gets `FORBIDDEN` even if it calls them directly (covered by the existing seller-authorization test).
- **Operating note.** The list includes any account with no shop ("No shop") and the `dev_local_seller` dev-login account, which has no email and therefore can never be promoted by `OWNER_EMAILS`. Removing an email from the variable does not demote an existing admin; set the role back to "seller" in the console first.

## 26. Production host: the existing Jinwiiltech VPS (executed 2026-11-22)

**Status:** deployed and verified on the host; public DNS and TLS are the remaining steps. The user asked for the website to be hosted on their VPS with a domain.

- **Host.** `jinwiiltech`, Ubuntu 24.04.5, 1 vCPU, 1.9 GB RAM, 2 GB swap, at `37.187.155.95`. SSH is port `30380` only; the daemon on port 22 belongs to another machine and does not see this host's `authorized_keys`, which caused the earlier key rejections.
- **Layout.** Repository at `/home/ubuntu/bingwa`, cloned read-only with the `bingwa-vps` GitHub deploy key (`~/ .ssh/github_bingwa`). Process is `systemd` unit `bingwa.service` running `node dist/index.js` as `ubuntu` with `EnvironmentFile=/home/ubuntu/bingwa/.env` (mode 600). nginx site `bingwa` proxies `127.0.0.1:3100`; port 3000 stays with the StudyPilot container and port 80 already served `mdownloader`, both untouched.
- **Build.** `dist/` is gitignored and the host has one vCPU, so the client is built on the development machine and only `dist/index.js` + `dist/public` are copied. The server bundle externalises packages, so `pnpm install --prod --frozen-lockfile` is sufficient: `server/_core/vite.ts` now resolves `vite` and `vite.config.ts` at runtime and only in development, which stopped `node dist/index.js` failing with `ERR_MODULE_NOT_FOUND: vite` (commit `c8d6639`).
- **Environment.** Production `.env` uses TiDB Cloud (`gateway01.eu-central-1…:4000/bingwa`), a JWT secret unique to the host, `OWNER_EMAILS=onginjokelvin31@gmail.com`, `APP_BASE_URL=https://bingwa.jinwiiltech.co.uk`, `EXECUTOR_APK_URL=https://bingwa.jinwiiltech.co.uk/api/executor/apk`, sandbox Daraja with blank credentials and the scheduler disabled.
- **Domain.** `jinwiiltech.co.uk` is registered and served by Cloudflare (`kurt.ns.cloudflare.com`, `jo.ns.cloudflare.com`); there is no wildcard record. The requested `bigwa.jinwiil.co.uk` is unregistered and 26 characters off the owned zone, so the deployment targets `bingwa.jinwiiltech.co.uk`, which needs an `A` record to `37.187.155.95`. Until that exists the vhost is reachable only with an explicit `Host` header.
- **TLS.** `certbot` is installed; once DNS exists, `certbot --nginx -d bingwa.jinwiiltech.co.uk` issues the certificate. Cloudflare SSL mode should then be Full (strict). Session cookies already switch to `Secure; SameSite=None` from `x-forwarded-proto`, so HTTPS does not change application behaviour.
- **Open items.** A DNS `A` record for `bingwa`; certificate issuance; rebuilding the executor with `-PbingwaServerUrl=https://bingwa.jinwiiltech.co.uk` and republishing `apks/`; a backup/restore policy for TiDB; and rotating the VPS root password, which was shared in plain text in chat.
- **Verification.** Sign-up on the host returned 201 and wrote `users`/`storefronts`/`sellerMemberships` rows to TiDB; login returned 200 with a session cookie; `auth.me` returned the account; `admin.sellers` returned 403 for a non-owner; nginx served the Bingwa title, `/login` and hashed assets with 200 while the existing site kept answering; `/api/executor/version` reports `0.2.8`/`10` with the public `apkUrl` and the APK returns 3,097,164 bytes. The test account was deleted afterwards (TiDB back to 0 users). Runbook: `docs/DEPLOYMENT.md`.

## 27. Current *180# menu path for the 250MB 24Hrs offer (added 2026-12-11, Phase 29)

**Status:** unresolved — needs one hand walk on the executor phone.

On 2026-12-11 the executor dialled offer b2's stored path `*180*5*2*pn*2*1#`
and Safaricom answered "Invalid choice. Try again. … 98:MORE 0:BACK", so the
stored step numbers do not match the menu as it stands today. Public sources
confirm `*180#` is the Bingwa Sokoni menu and warn Safaricom moves menu
options around, but no public source gives the exact current step numbering.
The offer code was deliberately left unchanged in Phase 29 — a guessed
correction would charge the next test to a wrong menu and fail the same way.

**What settles it:** on the executor phone with the 0.4.3 build, open the
executor → USSD console → "Show the *180# menu" and read the top menu it
prints. Then dial `*180#` by hand and write down, screen by screen: (a) the
number for the data/bundles list, (b) the number for "buy for another
number" (or similarly worded), (c) the number for the 250MB 24Hrs bundle,
(d) the number for the payment/confirm step — noting any screen that says
"98:MORE" (the choice needed is on the next page; reply `98` first, then the
choice). Compare those numbers with the offer's current path
5 → 2 → number → 2 → 1. If any number differs, the offer's USSD code needs
those exact new numbers. If the hand walk matches, the code was right and the
2026-12-11 failure was the executor's interim-dialog bug, fixed in Phase 29.
