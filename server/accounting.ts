import { randomUUID } from "node:crypto";

export type LedgerDirection = "DEBIT" | "CREDIT";
export type LedgerEntryInput = {
  accountCode: string;
  direction: LedgerDirection;
  amountKes: number;
};

export type LedgerPostingInput = {
  idempotencyKey: string;
  storefrontId: number | null;
  sourceType: string;
  sourceReference: string;
  currency?: "KES";
  memo?: string;
  entries: readonly LedgerEntryInput[];
};

export type LedgerPosting = LedgerPostingInput & {
  publicId: string;
  currency: "KES";
  createdAt: Date;
};

export interface LedgerStore {
  create(input: LedgerPostingInput): Promise<{ posting: LedgerPosting; replayed: boolean }>;
}

export function validateLedgerPosting(input: LedgerPostingInput) {
  if (!input.idempotencyKey || input.idempotencyKey.length > 160) throw new Error("LEDGER_IDEMPOTENCY_KEY_INVALID");
  if (!input.sourceType || input.sourceType.length > 64) throw new Error("LEDGER_SOURCE_TYPE_INVALID");
  if (!input.sourceReference || input.sourceReference.length > 128) throw new Error("LEDGER_SOURCE_REFERENCE_INVALID");
  if (input.currency !== undefined && input.currency !== "KES") throw new Error("LEDGER_CURRENCY_UNSUPPORTED");
  if (!Number.isInteger(input.storefrontId) && input.storefrontId !== null) throw new Error("LEDGER_TENANT_INVALID");
  if (input.entries.length < 2) throw new Error("LEDGER_ENTRIES_REQUIRED");

  let debits = 0;
  let credits = 0;
  for (const entry of input.entries) {
    if (!/^[A-Z][A-Z0-9_.:-]{1,95}$/.test(entry.accountCode)) throw new Error("LEDGER_ACCOUNT_CODE_INVALID");
    if (!Number.isSafeInteger(entry.amountKes) || entry.amountKes <= 0) throw new Error("LEDGER_AMOUNT_MUST_BE_POSITIVE_INTEGER");
    if (entry.direction === "DEBIT") debits += entry.amountKes;
    else if (entry.direction === "CREDIT") credits += entry.amountKes;
    else throw new Error("LEDGER_DIRECTION_INVALID");
  }
  if (!Number.isSafeInteger(debits) || !Number.isSafeInteger(credits)) throw new Error("LEDGER_TOTAL_OUT_OF_RANGE");
  if (debits !== credits) throw new Error("LEDGER_POSTING_UNBALANCED");
  return input;
}

export class InMemoryLedgerStore implements LedgerStore {
  readonly postings: LedgerPosting[] = [];

  async create(input: LedgerPostingInput) {
    validateLedgerPosting(input);
    const existing = this.postings.find(posting => posting.idempotencyKey === input.idempotencyKey);
    if (existing) {
      if (JSON.stringify(existing.entries) !== JSON.stringify(input.entries) || existing.sourceReference !== input.sourceReference) {
        throw new Error("LEDGER_IDEMPOTENCY_MISMATCH");
      }
      return { posting: existing, replayed: true };
    }
    if (this.postings.some(posting => posting.sourceType === input.sourceType && posting.sourceReference === input.sourceReference)) {
      throw new Error("LEDGER_SOURCE_ALREADY_POSTED");
    }
    const posting: LedgerPosting = Object.freeze({
      ...input,
      entries: Object.freeze(input.entries.map(entry => Object.freeze({ ...entry }))),
      currency: "KES",
      publicId: `LP-${randomUUID().replaceAll("-", "").slice(0, 24).toUpperCase()}`,
      createdAt: new Date(),
    });
    this.postings.push(posting);
    return { posting, replayed: false };
  }
}
