# Phase 30 — SEO pass + store WebView scrollbar (executor 0.4.4)

Date: 2026-12-11. Branch: `phase-30-seo-webview-scrollbar`. Status: implemented + tested in the local mirror; PR open, not merged. Tests: 357 passed (337 baseline + 20 new). No migration.

## 1. Live audit that started this phase (2026-12-11 ~02:33 EAT, re-audited before implementing)

Fetched with curl, exactly what a crawler receives:

- Every page served `<title>Bingwa Multi-Tenant Commerce</title>` — home, `/privacy`, `/store/onginjo` all identical (1,689 bytes each, the same shell). No meta description, no Open Graph/Twitter cards, no canonical, no JSON-LD anywhere.
- `robots.txt` returned 200 but was Cloudflare's managed content-signals template (4,948 bytes) with the SPA `index.html` **appended** after it — not a clean robots file, because the origin served no robots.txt at all.
- `sitemap.xml` returned 200 but its body was just the SPA `index.html` — no real sitemap.
- `client/index.html` still carried the starter template comment block ("THIS IS THE START OF A COMMENT BLOCK, BLOCK TO BE DELETED: Google Fonts here…").
- The store in the executor app showed no scroll line: Phase 29's permanent scrollbars were set only on the two native `ScrollView`s (drawer ~line 278, page ~line 441) — not on the `WebView` that renders the store (Online Store → `web:/seller/dashboard`, Your shop → `web:/seller/shop`).

## 2. SEO: per-page tags injected server-side

The site is a client-rendered SPA, so per-page tags have to be in the served HTML. New module `server/seo.ts` (pure functions, no I/O, unit-tested):

- `getSeoMeta(path, shop?)` — home, `/login`, `/signup`, `/privacy`, `/terms`, `/refund`, `/order/status`, `/account/orders`, `/seller/*` (per-section titles), `/admin/*`, `/store/:slug` (shop name when known, generic fallback otherwise), unknown paths (not-found, noindex). Seller/admin/account/order pages carry `<meta name="robots" content="noindex, nofollow">`.
- `renderSeoTags` / `injectSeoTags` — title, description, canonical, OG + Twitter cards, JSON-LD. Injection strips any tags the shell (or a previous injection) left, so a page is never double-tagged.
- `buildRobotsTxt` — clean file: `Allow: /` for public pages; `Disallow: /seller/ /admin/ /api/ /account/ /order/ /404`; `Sitemap:` line. The Cloudflare template's intent (search yes, AI training no) is preserved as explicit per-crawler `Disallow: /` rules for Amazonbot, Applebot-Extended, GPTBot, ChatGPT-User, CCBot, anthropic-ai, ClaudeBot, Google-Extended, PerplexityBot, Meta-ExternalAgent, Bytespider and others — the `Content-Signal:` lines themselves are not standard robots directives, so they are documented in a comment, not emitted. Trade-off: the origin now serves a real robots.txt; if Cloudflare still appends its managed template to the response, that will be visible in the post-deploy curl check and is a Cloudflare setting to turn off, not something the code can fix.
- `buildSitemapXml(shops)` — static public pages (`/`, `/login`, `/signup`, `/privacy`, `/terms`, `/refund`, `/order/status`) plus one entry per open shop.
- OG image is the existing `/brand/icon-512.png` (already in the repo, served from `dist/public`) — no new binary asset, so the PR stays pushable through the snapshot API.

Wiring:

- `server/_core/index.ts` — real `GET /robots.txt` and `GET /sitemap.xml` routes, registered **before** the SPA catch-all. The sitemap degrades to static pages only when the database is unreachable (never a 500).
- `server/_core/vite.ts` — `serveSeoHtml` injects per-path tags into the served shell in both `serveStatic` (production) and `setupVite` (dev). The shop lookup (`getPublicStorefrontBySlug`) is best-effort: a lookup failure serves generic shop tags, never an error.
- `server/db.ts` — `getPublicStorefrontBySlug` (open shop by slug, or null) and `listOpenStorefrontSlugs` (slug + updatedAt, for the sitemap).
- `client/index.html` — home tags (title, description, canonical, OG/Twitter, Organization + WebSite JSON-LD) and the template comment block removed.

Two bugs found by the local live check (not by the unit tests) and fixed in this phase:

1. The strip regex for previously injected tags had a stray trailing `>` after the alternation, so the `application/ld+json` branch could never match — the shell's JSON-LD survived and the injected block duplicated it. Regression test added ("strips the shell's own JSON-LD block").
2. The catch-all used `req.path`, which inside Express 5's `"*"` handler did not carry the request route — every path injected the home tags. The handler now uses `req.originalUrl`, and `express.static` runs with `index: false` so `/` goes through the same injection instead of being served raw.

## 3. Store WebView scrollbar (executor 0.4.4)

- `MainActivity.kt` — the `WebView` created at ~line 2311 now sets `isVerticalScrollBarEnabled = true`, `isScrollbarFadingEnabled = false`, `scrollBarStyle = View.SCROLLBARS_INSIDE_OVERLAY`, matching the native ScrollViews. A WebView draws no scrollbar of its own unless asked.
- `client/src/index.css` — visible styled scrollbar site-wide (Tailwind 4): 10px `::-webkit-scrollbar` with a `#0d6b5d` thumb on the muted track, plus `scrollbar-width: thin; scrollbar-color: #0d6b5d <muted>` for Firefox. The thumb colour reads against the light page background in the WebView and in desktop browsers.
- `android-executor/app/build.gradle.kts` — versionName `0.4.4`, versionCode `21`.

The WebView scroll line itself cannot be verified from this sandbox (no Android device/emulator here, Gradle cannot run on this VM) — it needs Osijo to update the phone to 0.4.4 and open the store. The Kotlin change is verified by code review only; the APK build is the deploy step below.

## 4. Verification (local, before PR)

- `tsc --noEmit` clean.
- Full suite: **357 passed (337 baseline + 20 new)** — `server/seo.test.ts` covers per-route titles/descriptions/canonicals, noindex pages, shop-name and fallback tags, injection without duplication, HTML escaping of shop names, robots content, and sitemap content/encoding.
- Production build passes (`vite build` + esbuild server bundle).
- Local production server (no database) curled as a crawler would see it:
  - `/` → `Bingwa — Buy data bundles, airtime & SMS in Kenya`, canonical `/`, 1 JSON-LD block.
  - `/store/onginjo` → `Shop on Bingwa — data, airtime & SMS` (generic fallback — no database locally; with the live database the shop name is injected), canonical `/store/onginjo`.
  - `/privacy` → `Privacy Policy — Bingwa`, canonical `/privacy`.
  - `/seller/dashboard` → `Seller dashboard — Bingwa` + `noindex, nofollow`.
  - `/login` → `Log in — Bingwa seller` + `noindex, nofollow`.
  - `/robots.txt` → clean file (1,052 bytes, no HTML appended), `text/plain`.
  - `/sitemap.xml` → real sitemap (7 static URLs without a database), `application/xml`.
  - `/brand/icon-512.png` → 200, `image/png`.
  - Built CSS contains the `::-webkit-scrollbar` and `scrollbar-width: thin` rules.

## 5. Deploy checklist (after merge)

Web (same redeploy as Phase 29 — build locally, copy `dist/public` + rebuild the server bundle on the VPS, restart `bingwa`):

- [ ] Post-deploy curl: `/`, `/store/onginjo` (must show the shop name in the title), `/privacy`, `/robots.txt` (clean file, no Cloudflare template appended — if the template is still appended, turn off Cloudflare's managed robots/content-signals for this zone), `/sitemap.xml` (must list `/store/onginjo` and any other open shops).
- [ ] Submit the sitemap in Google Search Console (no ranking is claimed or promised — indexing takes Google's time).

Executor 0.4.4 (VPS build; needs the VPS password — key login fails, and the password is not stored anywhere, so this step waited for Osijo):

- [ ] Back up the live 0.4.3 APK on the VPS first; never overwrite it until 0.4.4 is verified.
- [ ] Copy the executor sources, `./gradlew assembleDebug --no-daemon --max-workers=1 -PbingwaServerUrl=https://bingwa.jinwiiltech.co.uk`, verify badging is `0.4.4` / code `21` and the binary contains the platform URL.
- [ ] Publish as `apks/bingwa-executor.apk`, set `EXECUTOR_VERSION_NAME=0.4.4` / `EXECUTOR_VERSION_CODE=21` in the VPS `.env`, restart `bingwa`.
- [ ] Verify `/api/executor/version` returns `0.4.4` / `21` and the public download bytes + sha256 match the built APK exactly.
- [ ] Osijo updates the phone to 0.4.4 and opens the store (Online Store / Your shop) — the scroll line must be visible. No live paid test is part of this phase.

## 6. Deliberately not done

- No SSR and no new framework — injection is string replacement on the shell.
- No new OG image binary — `icon-512.png` is the share image (a 1200×630 composed image would need a binary the snapshot push cannot carry).
- No ranking/indexing claims — only what curl shows.
- PR #29 (backfill fix, draft) is untouched by this branch; the mirror was reconciled to main `57dc64f6` first (its two files reverted to main) so this PR contains only Phase 30 work.
