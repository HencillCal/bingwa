# Phase 31 — SEO quick fixes (sitemap, real 404s, public-page caching)

Date: 2026-12-11. Trigger: live SEO measurement after Phase 30.

## Findings measured live

- Sitemap listed /login and /order/status, both noindex (and /order/ is
  robots-disallowed) — contradictory signals to crawlers. /signup is
  indexable and correctly listed.
- Unknown paths and unknown shop slugs returned HTTP 200 (soft-404).
- Public shells were not edge-cached (cf-cache-status: DYNAMIC); first
  byte measured ~0.7–1.0s through the sandbox connection.

## Changes

- `server/seo.ts`
  - `SITEMAP_STATIC_PATHS` is now ["/", "/signup", "/privacy", "/terms",
    "/refund"] — indexable pages only.
  - `SeoMeta` gains `httpStatus` (200 | 404) and `cacheable`.
    Unknown routes → 404. /store/:slug with a confirmed-missing shop
    (`shopMissing`) → 404 "Shop not found". A failed shop lookup keeps
    generic tags with 200 and is never cached, so a transient DB error
    can never 404 a real shop or cache a generic shell over its name.
  - Cacheable shells: /, /signup, /privacy, /terms, /refund, and
    /store/:slug for an open shop. Everything else (login, order,
    account, seller, admin, 404s) is not cacheable.
  - `PUBLIC_HTML_CACHE_CONTROL`: browsers revalidate (max-age=0), edge
    may serve 5 minutes (s-maxage=300) + 30s stale-while-revalidate.
    The shell holds no per-visitor data; plans/prices/auth load via API.
- `server/_core/vite.ts` — serveSeoHtml distinguishes shop found /
  confirmed missing / lookup failed; status comes from the meta unless
  explicitly overridden (/404 route); Cache-Control is the public value
  for cacheable 200s and `private, no-store` otherwise, so seller pages
  in the executor WebView are always fresh. Store-slug matching now
  ignores the query string (shop tags survive ?utm= links).
- Cloudflare: cache rule for the public paths on
  bingwa.jinwiiltech.co.uk (eligible for cache, edge/browser TTL respect
  origin), so the origin headers above take effect at the edge. Seller,
  admin, login and order paths are not matched by the rule.

## Verification

- tsc clean; full suite 359/359 (seo.test.ts 22, +2 new: confirmed-missing
  shop 404; only public shells cacheable; sitemap excludes noindex pages).
- Production build passes; server bundle contains the cache header.
- Live checks after deploy: sitemap entries, 404 status for unknown path
  and unknown shop slug, Cache-Control + cf-cache-status on public pages,
  no-store on seller/login, executor version unchanged.
