# Phase 1 Evidence — Project Initialization and Design System

## Implemented

Phase 1 now includes a responsive Bingwa landing page, a Soft Civic Commerce design direction, reusable existing Button primitives, mobile navigation, accessible focus styling, responsive spacing and colour tokens, a static route manifest, and an environment-variable example with no credentials.

The page intentionally presents a product foundation rather than customer catalogue functionality. It does not claim real seller onboarding, inventory, payments, or fulfilment.

## Validation evidence

- `pnpm check` passes after the Phase 1 edits.
- `pnpm build` passes, producing the client bundle and server bundle.
- The development server serves the page on port 3000 and `/api/health` returns `{\"status\":\"ok\"}`.
- `/manus-routes.json` returns the declared route set with HTTP 200.

## Deployment note

The requested VPS deployment is separate from the managed project checkpoint. The VPS inventory found an existing Bingwa deployment at `/opt/bingwa/current`, with `/etc/nginx/sites-enabled/bingwa.conf`, PM2 process `bingwa-api`, and API port `3092`. That deployment must not be removed until the user confirms that this exact existing deployment is the intended “bigwaapp” target and confirms whether its database should remain untouched.
