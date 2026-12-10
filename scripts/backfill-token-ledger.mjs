#!/usr/bin/env node
// Phase 28 — one-off opening-balance backfill for the token ledger.
//
// Run AFTER migration 0025 is applied and BEFORE the Phase 28 code is
// deployed. For every storefront it reconciles the stored
// `ussdTokenBalances.balance` against the purchase/debit history:
//
//   expected = SUM(tokensGranted of PAID TOKENS purchases)
//            - SUM(tokensDebited)
//
// and, when they agree exactly, writes one opening CREDIT ledger row
// (tokens = balance, balanceAfter = balance, reservedAfter = 0,
// idempotencyKey `opening:<storefrontId>`). Any mismatch BLOCKS the
// deploy: the row is skipped, the discrepancy is printed, and the
// script exits non-zero. Never adjust a live balance to fit the
// ledger — a mismatch goes to manual review.
//
// Idempotent: re-running it skips storefronts that already have an
// opening row. Storefronts with a zero balance get no row (ledger
// entries never move zero tokens).
//
//   Dry run (default, writes nothing):
//     node scripts/backfill-token-ledger.mjs
//   Write the opening rows:
//     node scripts/backfill-token-ledger.mjs --apply
//
// Reads DATABASE_URL from the environment (dotenv, i.e. the VPS .env
// when run from ~/bingwa). Never prints secrets or connection strings.

import "dotenv/config";
import mysql from "mysql2/promise";

const APPLY = process.argv.includes("--apply");

function fail(message) {
  console.error(`[backfill] ${message}`);
  process.exitCode = 1;
}

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  fail("DATABASE_URL is not set. Run from the app directory (~/bingwa) so .env is loaded.");
  process.exit(1);
}

const connection = await mysql.createConnection(databaseUrl);
try {
  const [tables] = await connection.execute(
    "SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = 'tokenLedgerEntries'",
  );
  if (Number(tables[0]?.n ?? 0) === 0) {
    fail("tokenLedgerEntries does not exist — apply migration 0025 first.");
    process.exit(1);
  }

  const [balanceRows] = await connection.execute(
    "SELECT storefrontId, balance FROM ussdTokenBalances ORDER BY storefrontId",
  );
  const [purchaseRows] = await connection.execute(
    "SELECT storefrontId, COALESCE(SUM(tokensGranted), 0) AS granted FROM ussdPurchases WHERE kind = 'TOKENS' AND status = 'PAID' GROUP BY storefrontId",
  );
  const [debitRows] = await connection.execute(
    "SELECT storefrontId, COALESCE(SUM(tokensDebited), 0) AS debited FROM ussdTokenDebits GROUP BY storefrontId",
  );
  const grantedByStore = new Map(purchaseRows.map(row => [Number(row.storefrontId), Number(row.granted)]));
  const debitedByStore = new Map(debitRows.map(row => [Number(row.storefrontId), Number(row.debited)]));

  // A storefront with PAID token purchases but no balance row is a
  // mismatch too: the credit path always creates the balance row.
  const storefrontIds = new Set([
    ...balanceRows.map(row => Number(row.storefrontId)),
    ...grantedByStore.keys(),
  ]);

  let checked = 0;
  let written = 0;
  let skipped = 0;
  let blocked = 0;

  for (const storefrontId of [...storefrontIds].sort((a, b) => a - b)) {
    checked += 1;
    const stored = balanceRows.find(row => Number(row.storefrontId) === storefrontId);
    const expected = (grantedByStore.get(storefrontId) ?? 0) - (debitedByStore.get(storefrontId) ?? 0);
    const balance = stored ? Number(stored.balance) : 0;
    if (!stored && expected !== 0) {
      fail(`storefront ${storefrontId}: no balance row but history expects ${expected} tokens — BLOCKED, manual review required.`);
      blocked += 1;
      continue;
    }
    if (balance !== expected) {
      fail(`storefront ${storefrontId}: stored balance ${balance} but history expects ${expected} (granted ${grantedByStore.get(storefrontId) ?? 0} - debited ${debitedByStore.get(storefrontId) ?? 0}) — BLOCKED, manual review required.`);
      blocked += 1;
      continue;
    }
    if (balance === 0) {
      console.log(`[backfill] storefront ${storefrontId}: balance 0, no opening row needed.`);
      skipped += 1;
      continue;
    }
    const [existing] = await connection.execute(
      "SELECT id FROM tokenLedgerEntries WHERE idempotencyKey = ? LIMIT 1",
      [`opening:${storefrontId}`],
    );
    if (existing.length > 0) {
      console.log(`[backfill] storefront ${storefrontId}: opening row already exists (id ${existing[0].id}), skipping.`);
      skipped += 1;
      continue;
    }
    const [ledgerRows] = await connection.execute(
      "SELECT COUNT(*) AS n FROM tokenLedgerEntries WHERE storefrontId = ?",
      [storefrontId],
    );
    if (Number(ledgerRows[0]?.n ?? 0) > 0) {
      fail(`storefront ${storefrontId}: ledger rows already exist but no opening row — BLOCKED, manual review required (the backfill must run before any Phase 28 code writes to the ledger).`);
      blocked += 1;
      continue;
    }
    if (!APPLY) {
      console.log(`[backfill] storefront ${storefrontId}: DRY RUN — would write opening CREDIT of ${balance} tokens.`);
      continue;
    }
    await connection.execute(
      "INSERT INTO tokenLedgerEntries (storefrontId, kind, tokens, balanceAfter, reservedAfter, referenceType, referenceId, actorUserId, reason, idempotencyKey) VALUES (?, 'CREDIT', ?, ?, 0, 'OPENING', ?, NULL, 'Opening balance (Phase 28 backfill)', ?)",
      [storefrontId, balance, balance, String(storefrontId), `opening:${storefrontId}`],
    );
    console.log(`[backfill] storefront ${storefrontId}: wrote opening CREDIT of ${balance} tokens.`);
    written += 1;
  }

  console.log(`[backfill] done: ${checked} checked, ${written} written, ${skipped} skipped, ${blocked} blocked.${APPLY ? "" : " (dry run — nothing was written; re-run with --apply to write.)"}`);
  if (blocked > 0) {
    console.error("[backfill] BLOCKED: resolve the mismatches above before deploying Phase 28. Nothing was adjusted.");
    process.exitCode = 1;
  }
} finally {
  await connection.end();
}
