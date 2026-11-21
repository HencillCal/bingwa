# Architecture

## Product boundaries

The platform has three applications over one tenant-aware system:

1. **Customer storefront:** public seller-scoped pages, catalogue discovery, package selection, recipient and paying-number capture, order summary, and later payment/fulfilment status.
2. **Seller dashboard:** authenticated seller operations for branding, products, prices, orders, payment visibility, fulfilment visibility, reports, earnings, and permitted payment settings.
3. **Super-admin dashboard:** platform-level seller approval, global catalogue, suppliers, commissions, disputes, refunds/reversals through authorized procedures, settlements, settings, audit logs, and health monitoring.

## Tenant model

Every seller-owned record carries a seller identifier. Public lookup begins with a normalized store slug. Backend service functions must scope reads and writes to the authenticated seller membership or an explicitly authorized admin context. Seller IDs from URLs or browser payloads are never sufficient authorization. PostgreSQL Row-Level Security was requested in the source brief, but the initialized managed database is MySQL-compatible; the equivalent database enforcement strategy remains an open decision.

Global catalogue definitions describe authorized product concepts. Seller listings connect those concepts to a seller-specific price, availability, category visibility, and supplier mapping. Orders snapshot product name, quantity, validity, category and price so later edits cannot change historical orders.

## State and money boundaries

Orders, payments and fulfilments use separate state machines. An order can be paid while fulfilment is pending, and payment can have multiple attempts. Monetary values use integer minor units or another decimal-safe type and always carry `KES`; JavaScript floating-point arithmetic is not an accounting source of truth. Financial changes append auditable ledger entries rather than relying on a mutable wallet balance.

## Integration boundaries

- M-Pesa Daraja is a payment provider abstraction. STK initiation is not proof of payment. Callbacks are persisted and deduplicated, and uncertain outcomes require verification/reconciliation before fulfilment.
- Telecom delivery is a separate fulfilment-provider abstraction. A mock provider is allowed for development; supplier support must be capability-based and must not be inferred from an SDK name.
- Notifications are separate from payment and fulfilment. SMS/email credentials remain server-side.
- Background jobs are planned for retries, backoff, locking, idempotency, reconciliation and manual-review handling. Redis/BullMQ are not enabled in the initialized project yet.

## Initialized environment

The managed Webdev project is a React/Vite/Express/tRPC/Drizzle starter with server and a managed MySQL-compatible database selected. It includes a checked-in users migration, a Vite client root, an Express server entry, and `pnpm` scripts for development, checking, testing, building and migrations. The source brief names Next.js App Router and PostgreSQL, while this environment provides a different starter and database dialect. No migration is being attempted in Phase 0; the choice is recorded in `OPEN_DECISIONS.md`.

Observed toolchain: Node.js 22.23.4, pnpm 10.18.0, npm 10.9.9, Git 2.43.0. Docker, `psql`, and `redis-cli` are not installed in the sandbox. A managed `DATABASE_URL`/`DRIZZLE_DATABASE_URL` is available to the project process. The diagnostics hook is registered for TypeScript.

## Reference observation

The supplied reference URL was reachable and rendered a seller page titled “Bingwa Store - samirdatasolutions.” Its visible structure included seller name/monogram, share-store-link affordance, phone and email contact links, a search field with placeholder “Search by size, price or category…”, category buttons with plan counts, and an order panel. The order panel showed paying number, receiving number, a same-as-paying-number checkbox, and a disabled “Select a package first” action with copy that an M-Pesa prompt will be sent to the phone. The page initially displayed “Loading store…” before the rendered state, so dynamic data and payment behavior were not treated as verified.

Reference: https://onlinestore.bingwastore.com/samirdatasolutions
