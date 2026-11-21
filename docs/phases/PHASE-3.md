# Phase 3 — Persistence and authentication foundation

## Scope

This phase adds additive MySQL-compatible Drizzle tables for users, storefronts, catalogue products, seller offers, orders, order items, and Daraja payment transaction records. The existing Manus OAuth callback and `webdev_app_session` contract remain in use. Application roles now include `user`, `seller`, and `admin`; the project owner bootstrap remains the initial admin path.

A protected `/account/orders` page and `orders.mine` procedure provide account-scoped order history. The page uses the real Manus login flow and shows a private empty state until live order creation is implemented.

## Explicitly deferred

Admin catalogue management, order creation from checkout, real Daraja STK Push initiation, callback verification/reconciliation, fulfilment, and production payment activation remain later phases. No payment request is sent in this phase.

## Validation evidence

- `pnpm check` passed.
- `pnpm build` passed; the existing Vite informational warning for `/api/platform/config.js` remains non-blocking.
- `pnpm db:migrate` applied the additive migration successfully.
- Managed database inspection confirmed `users`, `storefronts`, `catalogueProducts`, `sellerOffers`, `orders`, `orderItems`, and `paymentTransactions`.
- `GET /account/orders` returned the application page and `GET /manus-routes.json` returned the complete route set.
- Unauthenticated `orders.mine` returned the expected `401 UNAUTHORIZED`; no order data is exposed without the authenticated Manus session.
