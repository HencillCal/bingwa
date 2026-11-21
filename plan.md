# Multi-Tenant Mobile Commerce Platform — Plan

## Current scope

The current work is Phase 0 only: inspect the initialized repository and environment, record the observable reference experience, establish architecture and requirements documentation, identify open decisions, and create the roadmap. No customer storefront or payment implementation is being claimed complete in this phase.

## Implementation approach

The platform will be delivered incrementally. The public customer experience will use seller-scoped URLs such as `/samirdatasolutions`, while seller and administrator areas will be protected by role and tenant authorization. Shared catalogue definitions will be separated from seller-specific listings and prices. Orders will snapshot the authoritative product and price at creation. Payment, fulfilment and notification providers will be adapters behind application services, with mock providers used only in development and clearly labelled.

The initialized project is a React/Vite/Express/tRPC/Drizzle starter with server and managed MySQL-compatible database enabled. The supplied brief recommends Next.js App Router and PostgreSQL. This plan keeps the initialized project intact during Phase 0 and records the stack decision for explicit review before Phase 1/3 changes. No real M-Pesa or telecom credentials will be requested until the relevant phase needs them.

## Planned project structure

- `client/src/`: public storefront, shared UI, and later seller/admin interfaces.
- `server/`: HTTP/tRPC entry points, services, authorization, and database queries.
- `drizzle/`: schema and additive migrations for the selected database driver.
- `shared/`: cross-boundary types and constants.
- `docs/`: requirements, architecture, security, payment, fulfilment, decisions, and phase evidence.
- `tests/`: unit, integration, security, and end-to-end tests as each phase introduces the behavior.

Only folders needed by the active phase should be created.

## Design direction

### Alternatives considered

- **0.07 — Merchant console minimalism:** dense utility layouts, strong hierarchy, compact data cards.
- **0.06 — Soft civic commerce:** warm neutrals, calm green accents, approachable mobile-first forms.
- **0.08 — Editorial telecom utility:** sharp typography, restrained colour blocks, clear product scanning.

### Chosen direction: Soft civic commerce

- **Design movement:** contemporary East African service design with the calm clarity of a well-run mobile money counter.
- **Core principles:** trustworthy, quick to scan, mobile-first, and explicit about status.
- **Colour philosophy:** off-white surfaces and charcoal text support readability; a distinctive deep teal-green signals verified action without using loud gradients; amber is reserved for pending states.
- **Layout paradigm:** a narrow reading column for seller identity and catalogue discovery paired with a persistent order rail on larger screens; on mobile, the order rail becomes a clear sequential checkout section.
- **Signature elements:** seller monogram badge, category count chips, and compact status pills with plain-language labels.
- **Interaction philosophy:** every primary action explains what happens next; disabled actions explain why; money and recipient details remain visible before submission.
- **Animation:** subtle 120–180ms transitions for filtering, focus and status changes; no decorative motion during payment or checkout.
- **Typography system:** a readable sans-serif with strong numeric rendering; large page title, compact section labels, and tabular-feeling KES amounts.
- **Brand essence:** a dependable storefront operating layer for Kenyan mobile-commerce sellers. Personality: grounded, clear, dependable.
- **Brand voice:** direct and reassuring. Example lines: “Choose a bundle that fits today.” “Your M-Pesa prompt will be sent after we confirm this order.”
- **Wordmark and logo:** a compact rounded monogram mark that can carry a seller’s initials beside the seller name; platform branding remains separate from seller branding.
- **Signature brand colour:** deep teal-green, used sparingly for primary actions and verified states.

## Phase sequence

Phase 0 establishes the repository and decisions. Phase 1 establishes the approved application foundation and design system. Phase 2 builds a demo-data customer storefront. Phase 3 introduces the persistent tenant-aware data model. Later phases add authentication, seller administration, checkout/order orchestration, M-Pesa sandbox integration, fulfilment adapters, notifications, accounting, admin operations, security hardening, and production readiness. The detailed sequence and stop gates are in `docs/PHASE_ROADMAP.md`.
