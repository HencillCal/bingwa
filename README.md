# Bingwa Multi-Tenant Commerce

A phased, multi-tenant mobile-commerce platform for Kenyan sellers of authorized mobile data, airtime, minutes, SMS and related products. The primary currency is KES and the planned payment architecture is Safaricom Daraja M-Pesa.

## Current status

**Phase 1 complete: application foundation and design system.** The project has documented architecture, requirements, open decisions, the phased roadmap, permanent coding-agent rules, and a responsive landing page foundation. The customer storefront catalogue and checkout are intentionally deferred to Phase 2.

Read:

- `AGENTS.md` for permanent engineering and safety rules.
- `plan.md` for implementation approach and design direction.
- `TODO.md` for outcome-level progress.
- `docs/PHASE_ROADMAP.md` for phase scope and stop gates.
- `docs/OPEN_DECISIONS.md` for unresolved product and infrastructure choices.

## Initialized project

This managed project currently uses the Webdev `web-db-user` starter: React, Vite, Express, tRPC and Drizzle with a managed MySQL-compatible database. The source brief recommends Next.js App Router and PostgreSQL; that compatibility decision is recorded for explicit review before any migration or database-schema phase.

## Commands

- `pnpm dev`: development server; honors `PORT` (default 3000).
- `pnpm build` / `pnpm start`: build and serve `dist/index.js` and `dist/public/`.
- `pnpm db:migrate`: apply checked-in migrations.
- `pnpm db:push`: generate and apply intentional schema changes.
- `pnpm check`: TypeScript checks.
- `pnpm test`: application tests.

No real payment credentials, supplier credentials, customer money or production fulfilment are used by the current phase.

## VPS deployment

The Phase 1 website is deployed at `http://bigwa.jinwiiltech.co.uk` on the supplied VPS. The replacement runs as `/opt/multibingwa/current` under `multibingwa.service` on an internal port behind Nginx. The previously confirmed `/opt/bingwa/current` deployment and `bingwa-api` process were removed; MariaDB databases were preserved. HTTPS certificate configuration remains a VPS follow-up because the server began rate-limiting SSH sessions during the final Certbot attempt.

docker start bingwa-db     # if it isn't already up
pnpm dev                   # wait ~60–90s on Windows before the port opens