import { describe, expect, it } from "vitest";
import { InMemoryLedgerStore, validateLedgerPosting } from "./accounting";

const balanced = {
  idempotencyKey: "payment:order-opaque-1",
  storefrontId: 42,
  sourceType: "PAYMENT_SUCCESS",
  sourceReference: "order-opaque-1",
  entries: [
    { accountCode: "PLATFORM_CASH", direction: "DEBIT" as const, amountKes: 150 },
    { accountCode: "SELLER_PAYABLE", direction: "CREDIT" as const, amountKes: 150 },
  ],
};

describe("Phase 10 ledger invariants", () => {
  it("accepts balanced positive integer KES entries", () => {
    expect(() => validateLedgerPosting(balanced)).not.toThrow();
  });

  it.each([
    ["unbalanced", { ...balanced, entries: [{ ...balanced.entries[0], amountKes: 151 }, balanced.entries[1]] }, "LEDGER_POSTING_UNBALANCED"],
    ["fractional", { ...balanced, entries: [{ ...balanced.entries[0], amountKes: 1.5 }, { ...balanced.entries[1], amountKes: 1.5 }] }, "LEDGER_AMOUNT_MUST_BE_POSITIVE_INTEGER"],
    ["negative", { ...balanced, entries: [{ ...balanced.entries[0], amountKes: -1 }, { ...balanced.entries[1], amountKes: -1 }] }, "LEDGER_AMOUNT_MUST_BE_POSITIVE_INTEGER"],
    ["wrong currency", { ...balanced, currency: "USD" as "KES" }, "LEDGER_CURRENCY_UNSUPPORTED"],
  ])("rejects %s postings", (_label, input, error) => {
    expect(() => validateLedgerPosting(input)).toThrow(error);
  });

  it("replays the same idempotency key without creating another posting", async () => {
    const store = new InMemoryLedgerStore();
    const first = await store.create(balanced);
    const second = await store.create(balanced);
    expect(first.replayed).toBe(false);
    expect(second.replayed).toBe(true);
    expect(second.posting.publicId).toBe(first.posting.publicId);
    expect(store.postings).toHaveLength(1);
  });

  it("rejects idempotency reuse with changed accounting data", async () => {
    const store = new InMemoryLedgerStore();
    await store.create(balanced);
    await expect(store.create({ ...balanced, entries: [{ ...balanced.entries[0], amountKes: 200 }, { ...balanced.entries[1], amountKes: 200 }] })).rejects.toThrow("LEDGER_IDEMPOTENCY_MISMATCH");
  });

  it("keeps tenant and source metadata on the immutable posting", async () => {
    const store = new InMemoryLedgerStore();
    const result = await store.create(balanced);
    expect(result.posting.storefrontId).toBe(42);
    expect(result.posting.currency).toBe("KES");
    expect(result.posting.sourceReference).toBe("order-opaque-1");
    expect(() => { (result.posting as { currency: string }).currency = "USD"; }).toThrow();
    expect(result.posting.currency).toBe("KES");
  });
});
