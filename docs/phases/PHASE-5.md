# Phase 5 — Seller dashboard and catalogue management

## Delivered

Approved sellers with an active membership can use `/seller/dashboard`. The route is backed by `sellerProcedure`, which derives the tenant from the authenticated user and active membership rather than accepting a browser-supplied storefront ID.

The dashboard supports:

- storefront name, normalized Kenyan support phone, and draft/open/paused status updates;
- seller-owned package definitions with category, name, value, validity, description, KES price, and availability;
- tenant-scoped catalogue reads and atomic package metadata/offer price updates;
- disabling an offer through `available=false` without deleting product rows or historical order snapshots;
- seller-scoped order and payment counts/recent records when they exist;
- explicit empty states for orders, payments, and deferred fulfilment rather than fabricated activity.

The schema adds `catalogueProducts.ownerStorefrontId`, a seller-owned package uniqueness constraint, and a per-storefront product offer uniqueness constraint. Global/unowned catalogue products are not included in the seller-owned dashboard list and cannot be edited through seller procedures.

## Validation evidence

- `pnpm db:migrate` applied migration `0004_colorful_vulture` successfully.
- Read-only database checks confirmed `ownerStorefrontId`, the seller offer uniqueness index, and empty `catalogueProducts`/`sellerOffers` tables.
- `pnpm check` passed.
- `pnpm test` passed: 4 files, 14 tests, including protected seller catalogue/summary denial and mocked tenant-scope write/read assertions.
- `pnpm build` passed; the existing Vite informational warning for `/api/platform/config.js` remains non-blocking.
- `GET /api/health` returned `{"status":"ok"}`.
- `/manus-routes.json` includes `/seller/dashboard`.
- Visual validation confirmed the logged-out seller dashboard access boundary.

## Deferred to later phases

Customer order creation and checkout remain Phase 6. Daraja STK Push remains Phase 7. Fulfilment provider operations, notifications, reconciliation, accounting, settlements, and platform-wide admin catalogue controls remain later roadmap phases.
