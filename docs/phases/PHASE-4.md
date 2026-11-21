# Phase 4 — Authentication and seller onboarding

## Delivered

Phase 4 preserves the existing Manus OAuth session implementation and adds server-side role and tenant authorization for customer, seller, and admin actors. Authenticated users can submit one seller application with a store name, lowercase public slug, Kenyan support number, and reviewer notes. Application records have explicit `pending`, `approved`, `rejected`, and `suspended` states.

Admins can review applications through `/admin/sellers`. Approved applications create or reactivate an owner membership and a draft storefront in one database transaction. Suspended memberships fail the active seller authorization gate. Rejected applications cannot be re-approved, and only approved sellers can be suspended or reactivated. Application user IDs and review user IDs come from the authenticated server context rather than browser payloads.

The seller entry page is `/seller`. It shows the real Manus login entry point, onboarding form, application status, and the approved/suspended boundary. Catalogue editing remains intentionally deferred to Phase 5.

## Validation evidence

- `pnpm db:migrate` applied migrations `0002_productive_plazm` and `0003_wakeful_doomsday` successfully.
- The managed database contains the new `sellerApplications` and `sellerMemberships` tables with unique constraints on application user and requested slug. Both are empty because no real seller application has been submitted.
- `pnpm check` passed.
- `pnpm test` passed: 3 files, 12 tests, including admin denial, inactive seller denial, admin read access, Kenyan input normalization, and lifecycle transition policy.
- `pnpm build` passed; the existing Vite informational warning for `/api/platform/config.js` remains non-blocking.
- `GET /api/health` returned `{"status":"ok"}`.
- The route manifest contains `/seller` and `/admin/sellers`.
- Visual validation confirmed the logged-out seller onboarding and admin sign-in states.

## Deferred to later phases

Catalogue CRUD, seller branding controls, persistent customer order creation, Daraja STK Push, callback reconciliation, fulfilment, notifications, accounting, and super-admin platform operations remain separate roadmap phases.
