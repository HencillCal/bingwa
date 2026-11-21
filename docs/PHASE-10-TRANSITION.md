# Phase 10 transition plan — accounting and settlements

## Entry conditions

Phase 9 is complete at checkpoint `94c955b`, with worker, scheduler, reconciliation, and development notification behavior validated by 9 test files and 34 tests. The dependency audit triage is recorded separately in `docs/DEPENDENCY-AUDIT-TRIAGE.md`; production worker activation remains blocked until critical/high findings, bounded job-payload validation, and operational metrics are addressed.

The user has explicitly opened Phase 10. This document remains the scope boundary: the first slice may establish ledger persistence and invariants, but it does not authorize real payouts, commissions, tax treatment, supplier-cost assumptions, or financial promises.

## Core objective

Implement a tenant-safe, integer-KES accounting layer that explains every commercial movement from a paid order through seller commission, platform revenue, supplier cost where authorized, wallet balances, payouts, settlements, reversals, refunds, and reconciliation. Accounting must be append-only and auditable; operational order or fulfilment state must never be treated as a ledger entry.

## Planned implementation sequence

First define approved business rules and write them into the project decisions: commission basis and rate, seller/platform split, supplier-cost treatment, tax/fee treatment, rounding, payout minimums, settlement timing, refund ownership, reversal behavior, and treatment of manual-review orders. Do not invent these values from the storefront or provider responses.

Next add a ledger model with currency explicitly recorded as KES, signed integer minor units, immutable entries, idempotency keys, source references, tenant scope, actor, and timestamps. Add balanced double-entry or an equivalent approved invariant so every posting has equal debits and credits. Use unique posting keys for payment success, fulfilment settlement, refund, reversal, and payout events.

Then add seller wallet accounts and platform accounts, calculate commissions with integer arithmetic, create settlement batches, and model payout lifecycle states separately from order and fulfilment states. Reconciliation should compare payment, order, fulfilment, ledger, wallet, settlement, and payout totals without silently repairing history.

Finally add protected seller/admin views for balances, ledger entries, settlement batches, payout requests, reversals, and reconciliation exceptions. Public APIs must expose opaque references and never sequential database IDs.

## Testing and stop gate

Add property-style and table-driven tests for KES arithmetic, rounding, balanced entries, duplicate event replay, refund/reversal idempotency, cross-tenant isolation, payout eligibility, settlement cutoffs, negative-balance prevention where required by the approved rules, and reconciliation mismatch escalation. Test persistence boundaries with injected stores and do not seed fake money movements into the shared database.

The Phase 10 stop gate is: approved money rules are documented, ledger and wallet invariants pass, settlement/payout lifecycle tests pass, reconciliation mismatch tests pass, migration/build/runtime checks pass, and evidence is recorded in `docs/phases/PHASE-10.md` before stopping.

## Deferred and prohibited until authorization

Do not activate real payouts, bank/mobile-wallet transfers, tax calculations, supplier-cost assumptions, or financial promises without explicit business and operational authorization. Do not use floating-point KES arithmetic, mutate posted ledger entries, or infer accounting truth from a provider callback alone.
