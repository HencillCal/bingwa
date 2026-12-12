# Phase 33 — bingwa.hencill.com becomes the main address

Date: 2026-12-12. Osijo: "I want this website to use bingwa.hencill.com",
then chose making it the main address over keeping both equal.

## State before

- bingwa.hencill.com DNS already pointed at the VPS (AAAA, proxied).
  Added to the nginx server_name and the Let's Encrypt cert expanded to
  both names the same day; both domains served the site.
- SEO canonicals, sitemap, robots and share tags pointed at
  bingwa.jinwiiltech.co.uk (SITE_URL default in server/seo.ts).

## Changes

- server/seo.ts: SITE_URL default is now https://bingwa.hencill.com
  (BINGWA_SITE_URL env still overrides; set explicitly on the VPS).
  Robots header comment uses SITE_URL.
- client/index.html: canonical, og:url, og:image, twitter:image and
  JSON-LD URLs point at bingwa.hencill.com.
- .env.example documents BINGWA_SITE_URL.
- nginx: separate server blocks per domain. bingwa.hencill.com serves
  the app. bingwa.jinwiiltech.co.uk 301-redirects the public pages
  (/, /signup, /privacy, /terms, /refund, /store/*, /robots.txt,
  /sitemap.xml) to the same path on hencill.com, and keeps serving
  /api/* (executor polling, Daraja callback, APK download), /seller/*,
  /admin, /account/*, /order/*, /login and static assets, so the
  executor app (server URL baked in as jinwiiltech) and signed-in
  seller sessions there keep working.
- Cloudflare (hencill.com zone): public-page cache rule mirroring the
  jinwiiltech one; bot-management robots settings checked so the real
  robots.txt serves.

## Deliberately unchanged

- Executor app server URL (bingwa.jinwiiltech.co.uk) — phones keep
  polling the old domain; a future executor build can switch.
- Daraja callback URL (MPESA_CALLBACK_URL) — stays on jinwiiltech,
  which still serves /api/*.
- Google sign-in redirect URI is host-derived, so on the new domain it
  sends https://bingwa.hencill.com/api/auth/google/callback — Osijo
  must register that URI in Google Cloud Console or Google login on
  the new domain fails with redirect_uri_mismatch (password login is
  unaffected). Passkeys are domain-bound; a passkey registered on
  jinwiiltech will not work on hencill.com.

## Verification

- tsc clean; full suite green; production build passes.
- Live: hencill home/shop 200 with hencill canonicals; jinwiiltech
  public paths 301 to hencill; jinwiiltech /api/executor/version,
  /seller/dashboard and /login still 200; sitemap/robots on hencill
  list hencill URLs; cache HIT on hencill public pages.
