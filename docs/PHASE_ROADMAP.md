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

## Phase 12 — Production readiness

Complete security hardening, rate limiting, privacy operations, accessibility, performance, monitoring, backup/recovery procedures, deployment configuration, documentation and full automated test coverage. **Stop gate:** release review and explicit production authorization.
