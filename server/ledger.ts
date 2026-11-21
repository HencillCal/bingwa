import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/mysql2";
import { ledgerEntries, ledgerPostings } from "../drizzle/schema";
import { LedgerPostingInput, validateLedgerPosting } from "./accounting";

export type LedgerDatabase = ReturnType<typeof drizzle>;

export function isDuplicateKeyError(error: unknown) {
  return error instanceof Error && /duplicate|unique/i.test(error.message);
}

export async function createLedgerPostingWithDb(db: LedgerDatabase, input: LedgerPostingInput) {
  validateLedgerPosting(input);
  const existing = await db.select().from(ledgerPostings).where(eq(ledgerPostings.idempotencyKey, input.idempotencyKey)).limit(1);
  if (existing[0]) {
    if (existing[0].sourceReference !== input.sourceReference || existing[0].sourceType !== input.sourceType) throw new Error("LEDGER_IDEMPOTENCY_MISMATCH");
    return { posting: existing[0], replayed: true };
  }
  const source = await db.select().from(ledgerPostings).where(and(eq(ledgerPostings.sourceType, input.sourceType), eq(ledgerPostings.sourceReference, input.sourceReference))).limit(1);
  if (source[0]) throw new Error("LEDGER_SOURCE_ALREADY_POSTED");
  try {
    return await db.transaction(async tx => {
      const publicId = `LP-${randomUUID().replaceAll("-", "").slice(0, 24).toUpperCase()}`;
      const inserted = await tx.insert(ledgerPostings).values({
        publicId,
        idempotencyKey: input.idempotencyKey,
        storefrontId: input.storefrontId,
        sourceType: input.sourceType,
        sourceReference: input.sourceReference,
        currency: "KES",
        memo: input.memo,
      });
      const postingId = Number(inserted[0].insertId);
      await tx.insert(ledgerEntries).values(input.entries.map(entry => ({ postingId, accountCode: entry.accountCode, direction: entry.direction, amountKes: entry.amountKes })));
      const rows = await tx.select().from(ledgerPostings).where(eq(ledgerPostings.id, postingId)).limit(1);
      if (!rows[0]) throw new Error("LEDGER_POSTING_NOT_PERSISTED");
      return { posting: rows[0], replayed: false };
    });
  } catch (error) {
    if (!isDuplicateKeyError(error)) throw error;
    const raced = await db.select().from(ledgerPostings).where(eq(ledgerPostings.idempotencyKey, input.idempotencyKey)).limit(1);
    if (!raced[0]) throw error;
    if (raced[0].sourceReference !== input.sourceReference || raced[0].sourceType !== input.sourceType) throw new Error("LEDGER_IDEMPOTENCY_MISMATCH");
    return { posting: raced[0], replayed: true };
  }
}
