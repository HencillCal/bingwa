# AGENTS.md

## Project purpose

This repository implements a phased, multi-tenant mobile-commerce platform for Kenyan sellers of authorized mobile data, airtime, minutes, SMS and related products. The primary currency is KES and the primary payment architecture is Safaricom Daraja M-Pesa.

## Non-negotiable workflow

- Implement one phase at a time from `docs/PHASE_ROADMAP.md`.
- After completing a phase, test it, document evidence, update `TODO.md`, and stop.
- Do not start the next phase until the user explicitly says `CONTINUE TO NEXT PHASE`.
- A bug-fix request applies only to the current phase unless the user explicitly advances the project.
- Never claim an API works without testing it.
- Never fabricate payment, fulfilment, supplier, inventory or transaction confirmations.
- Use clearly labelled mock data and providers until real integrations are authorized and verified.
- Do not invent third-party endpoints, credentials, package names or supplier capabilities.
- Do not expose secrets or commit `.env` files.

## Engineering rules

- Preserve existing working functionality and avoid unnecessary dependencies.
- Keep seller-owned records tenant-scoped in backend services and database access; frontend filtering is not a security boundary.
- Do not trust browser prices or payment results. Recalculate authoritative prices server-side and wait for verified payment outcomes.
- Keep payment, order and fulfilment states separate.
- Use integer minor units or another decimal-safe representation for money and store currency explicitly as KES.
- Record unresolved product, supplier, regulatory and infrastructure assumptions in `docs/OPEN_DECISIONS.md`.
- Run `pnpm check`, focused tests, and a production build for applicable phases.
- Use the managed project's existing runtime and database guidance. Do not replace the initialized stack without documenting the reason.

## Current project facts

The initialized project is a React/Vite/Express/tRPC/Drizzle starter with a managed MySQL-compatible database. The source brief recommends Next.js/PostgreSQL, so this compatibility decision remains documented as an open decision until the user approves a migration or accepts the current stack.
