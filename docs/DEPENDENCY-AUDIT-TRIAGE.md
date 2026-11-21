# Dependency audit triage — Phase 10 entry review

## Current result

`pnpm audit --prod --audit-level high` fails the release threshold with 96 reported vulnerabilities: 2 critical, 26 high, 54 moderate, and 14 low. No dependency changes were made during triage. The audit is a release blocker, not a reason to silently apply a broad lockfile update during accounting work.

The JSON output returned the audit metadata totals but did not expose the vulnerability map in the expected npm-compatible shape, so package-level findings below are taken from the verified human-readable audit output and `pnpm why` dependency paths.

## Priority 0 — critical, before production

`fast-xml-parser` 5.2.5 is reached through `@aws-sdk/client-s3` and the AWS XML builder chain. The audit reports a patched version at or above 5.3.5. Upgrade the AWS SDK family together, then run the full build and test suite; do not pin only one nested package unless the package manager proves the override is compatible.

`proxy-addr` is reached through Express and is reported vulnerable below 2.0.8. Upgrade Express and its body-parser/proxy dependency chain together, then exercise proxy/header handling behind the intended Nginx or pfSense topology. Do not enable broad proxy trust as a workaround.

## Priority 1 — high, before production

`body-parser` is reached through Express and is reported vulnerable below 1.20.9. Treat it with the Express upgrade because request parsing is security-sensitive for payment callbacks and worker/admin endpoints.

Direct `zod` 4.1.12 is reported vulnerable below 4.6.6. Upgrade it with the application contract tests because Zod schemas guard checkout, payment, fulfilment, and accounting inputs.

Other high findings reported by the audit include tRPC prototype-pollution exposure and DOMPurify through `streamdown`/`mermaid`. Trace each path with `pnpm why`, determine whether the affected code path is server-reachable or build-only, and upgrade the owning direct dependency where possible.

## Priority 2 — moderate and low

After critical/high remediation, group moderate and low findings by direct dependency and update compatible dependency families together. Re-run the audit, review the lockfile diff, run `pnpm check`, focused tests, the full suite, build, migration validation, and runtime health checks. Record residual findings with an owner, affected path, exploit precondition, and explicit risk acceptance if they cannot be removed.

## Triage constraints

Do not use `pnpm audit --fix` blindly on this multi-tenant payment application. Do not change dependency versions in the same checkpoint as the first accounting migration unless the upgrade is independently tested and its lockfile diff is understood. Do not treat a transitive finding as resolved until the installed lockfile path is verified. Keep production worker scheduling disabled while critical findings and unbounded background payloads remain unresolved.
