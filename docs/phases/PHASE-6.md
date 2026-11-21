# Phase 6 — Customer orders and checkout orchestration

## Delivered

Phase 6 adds a versioned `publicV1` tRPC surface for live storefront catalogue reads, customer checkout creation, and public order-reference lookup. The database-backed customer storefront is available at `/store/:slug`, while `/samirdatasolutions` remains the clearly labelled Phase 2 demo storefront. `/order/status` provides the public tracking surface.

Checkout resolves an open storefront and an available, active, seller-owned offer by slug and offer ID. The browser cannot submit a trusted price, product name, category, or package value. The server validates and normalizes paying and receiving Kenyan mobile numbers to `+254...`, recalculates the total from the current seller offer price, and stores immutable product and price snapshots in an order item.

Order creation runs transactionally across the order, order item, and initial Daraja payment transaction. Orders receive non-sequential `MB-...` public references, begin in `AWAITING_PAYMENT`, keep fulfilment in `NOT_STARTED`, and create a payment transaction in `INITIATED`. The implementation does not call Daraja, collect an M-Pesa PIN, claim payment success, or claim fulfilment.

Checkout idempotency uses a unique key with request matching across storefront, phones, offer, and quantity. A matching retry returns the original reference, mismatched or cross-tenant reuse is rejected, and duplicate-key races are recovered when the original row is available. The live storefront keeps one key for the checkout attempt so a client retry does not create another order. Public status responses use the reference, mask phone numbers, and omit sequential database identifiers.

## Validation evidence

- Migration `0005_tranquil_iceman` added `orders.idempotencyKey` and `orders.fulfillmentStatus`; `pnpm db:migrate` applied successfully.
- Read-only database checks confirmed both columns and zero persisted test orders in the managed database.
- `pnpm check` passed.
- `pnpm test` passed: 6 files, 20 tests. Coverage includes strict rejection of browser-supplied price/product fields, Kenyan normalization, versioned router contracts, status lookup, in-memory transaction-boundary snapshots, idempotent replay, invalid phones, and cross-tenant idempotency rejection.
- `pnpm build` passed. Existing informational warnings remain: the platform config script is not bundled as a module, and the application bundle is above the Vite advisory chunk size.
- `GET /api/health` returned `{"status":"ok"}`.
- `/manus-routes.json` includes `/store/:slug` and `/order/status`.
- Visual validation confirmed the order lookup screen and existing demo storefront navigation.

## Deferred to later phases

Phase 7 owns Daraja sandbox OAuth, STK Push initiation, callback persistence, verified payment transitions, duplicate callbacks, timeout handling, and reconciliation. Fulfilment adapters, supplier references, worker queues, notifications, accounting, settlements, refunds, rate limiting, production privacy controls, and broader release hardening remain later roadmap work.
