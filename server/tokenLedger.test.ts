import { describe, expect, it } from "vitest";
import {
  appendTokenLedgerEntry,
  extractStkCallbackIds,
  getTokenAvailability,
  getWalletStatementWithDb,
  recordStkCallbackRawWithDb,
  releaseReservation,
  reserveTokensForAttempt,
  settleReservation,
} from "./tokenLedger";
import { parseDarajaCallback } from "./daraja";
import { stkCallbacks, tokenLedgerEntries, tokenReservations, ussdTokenBalances } from "../drizzle/schema";
import { availableTokens } from "@shared/ussdPlans";

// Phase 28 — Token Wallet 2.0 foundation.
//
// The fake below follows the Phase 12 pattern (subscription.test.ts):
// `select` ignores where/order/limit and returns every row, so the
// production code filters in-code where a result must be exact; `update`
// applies to every row of the table, so tests seed states where that
// is unambiguous (one reservation, one balance row). Two additions:
// unique-key enforcement on insert (so the duplicate-key replay paths
// are exercised for real) and a serialized `transaction` — it runs
// transactions one at a time, the way MySQL serializes them behind
// the balance-row lock in reserveTokensForAttempt, so a concurrent
// double-claim test is deterministic.

type Row = Record<string, any>;
type State = { ledger: Row[]; reservations: Row[]; balances: Row[]; callbacks: Row[] };

const emptyState = (): State => ({ ledger: [], reservations: [], balances: [], callbacks: [] });

function duplicateKeyError() {
  return Object.assign(new Error("Duplicate entry for key 'unique'"), { code: "ER_DUP_ENTRY", errno: 1062 });
}

function fakeDb(state: State) {
  const rowsFor = (table: unknown) =>
    table === tokenLedgerEntries ? state.ledger
    : table === tokenReservations ? state.reservations
    : table === ussdTokenBalances ? state.balances
    : table === stkCallbacks ? state.callbacks
    : [];
  let nextId = 100;
  let txQueue: Promise<unknown> = Promise.resolve();
  const db: any = {
    select: () => {
      let table: unknown;
      const builder: any = {
        from: (source: unknown) => { table = source; return builder; },
        where: () => builder,
        orderBy: () => builder,
        limit: () => builder,
        offset: () => builder,
        for: () => builder,
        then: (resolve: (rows: Row[]) => void, reject?: (error: unknown) => void) => {
          try { resolve([...rowsFor(table)]); } catch (error) { reject?.(error); }
        },
      };
      return builder;
    },
    transaction: async (callback: (tx: any) => Promise<unknown>) => {
      const run = txQueue.then(() => callback(db));
      txQueue = run.catch(() => {});
      return run;
    },
    insert: (table: unknown) => ({
      values: async (values: any) => {
        const rows = rowsFor(table);
        if (table === tokenLedgerEntries && rows.some(row => row.idempotencyKey === values.idempotencyKey)) throw duplicateKeyError();
        if (table === tokenReservations && rows.some(row => row.attemptKey === values.attemptKey)) throw duplicateKeyError();
        const row = { ...values, id: nextId++, createdAt: values.createdAt ?? new Date(), updatedAt: new Date() };
        rows.push(row);
        return [{ insertId: row.id }];
      },
    }),
    update: (table: unknown) => ({
      set: (values: any) => ({
        where: async () => { for (const row of rowsFor(table)) Object.assign(row, values); },
      }),
    }),
  };
  return db;
}

// An opening CREDIT row is what the Phase 28 backfill writes for a
// storefront that already holds tokens: without it the ledger has no
// record of the balance, and a reservation is (correctly) refused
// rather than recorded against a balance the ledger cannot see.
const openingCredit = (storefrontId: number, balance: number) => ({
  id: 1, storefrontId, kind: "CREDIT", tokens: balance, balanceAfter: balance, reservedAfter: 0,
  referenceType: "OPENING", referenceId: String(storefrontId), actorUserId: null, reason: "Opening balance",
  idempotencyKey: `opening:${storefrontId}`, createdAt: new Date("2026-12-10T10:00:00Z"),
});

const rawSuccessCallback = {
  Body: {
    stkCallback: {
      MerchantRequestID: "m-1",
      CheckoutRequestID: "ws_CO_10122026154212939769365617",
      ResultCode: 0,
      ResultDesc: "The service request is processed successfully.",
      CallbackMetadata: {
        Item: [
          { Name: "MpesaReceiptNumber", Value: "QK7X1ABC23" },
          { Name: "Amount", Value: 30 },
          { Name: "PhoneNumber", Value: 254769365617 },
        ],
      },
    },
  },
};

describe("token ledger append (Phase 28)", () => {
  it("chains balanceAfter/reservedAfter from the previous row", async () => {
    const state = emptyState();
    const db = fakeDb(state);
    const credit = await appendTokenLedgerEntry(db, {
      storefrontId: 3, kind: "CREDIT", tokens: 150, referenceType: "PURCHASE", referenceId: "7", idempotencyKey: "purchase:7",
    });
    expect(credit.replayed).toBe(false);
    expect(credit.entry).toMatchObject({ balanceAfter: 150, reservedAfter: 0 });
    const debit = await appendTokenLedgerEntry(db, {
      storefrontId: 3, kind: "DEBIT", tokens: -1, referenceType: "ATTEMPT", referenceId: "device-9-1", idempotencyKey: "debit:device-9-1",
    });
    expect(debit.entry).toMatchObject({ balanceAfter: 149, reservedAfter: 0 });
    expect(state.ledger).toHaveLength(2);
  });

  it("replays a double-append with the same idempotency key instead of posting twice", async () => {
    const state = emptyState();
    const db = fakeDb(state);
    const input = {
      storefrontId: 3, kind: "CREDIT" as const, tokens: 150, referenceType: "PURCHASE", referenceId: "7", idempotencyKey: "purchase:7",
    };
    const first = await appendTokenLedgerEntry(db, input);
    const second = await appendTokenLedgerEntry(db, input);
    expect(first.replayed).toBe(false);
    expect(second.replayed).toBe(true);
    expect(second.entry.id).toBe(first.entry.id);
    expect(state.ledger).toHaveLength(1);
  });

  it("posts exactly one row when two appends race with the same key", async () => {
    const state = emptyState();
    const db = fakeDb(state);
    const input = {
      storefrontId: 3, kind: "CREDIT" as const, tokens: 150, referenceType: "PURCHASE", referenceId: "7", idempotencyKey: "purchase:7",
    };
    const [first, second] = await Promise.all([appendTokenLedgerEntry(db, input), appendTokenLedgerEntry(db, input)]);
    expect(state.ledger).toHaveLength(1);
    expect([first.replayed, second.replayed].filter(Boolean)).toHaveLength(1);
    expect(state.ledger[0]).toMatchObject({ balanceAfter: 150, tokens: 150 });
  });

  it("refuses a mismatched replay and a zero or negative-balance entry", async () => {
    const state = emptyState();
    const db = fakeDb(state);
    const input = {
      storefrontId: 3, kind: "CREDIT" as const, tokens: 150, referenceType: "PURCHASE", referenceId: "7", idempotencyKey: "purchase:7",
    };
    await appendTokenLedgerEntry(db, input);
    await expect(appendTokenLedgerEntry(db, { ...input, tokens: 300 })).rejects.toThrow("TOKEN_LEDGER_IDEMPOTENCY_MISMATCH");
    await expect(appendTokenLedgerEntry(db, { ...input, idempotencyKey: "other", tokens: 0 })).rejects.toThrow("non-zero");
    await expect(appendTokenLedgerEntry(db, { ...input, idempotencyKey: "debit-too-much", kind: "DEBIT", tokens: -200, referenceId: "x" })).rejects.toThrow("negative");
    expect(state.ledger).toHaveLength(1);
  });
});

describe("token reservations (Phase 28)", () => {
  it("lets one of two concurrent claims hold the last token", async () => {
    const state = emptyState();
    state.balances.push({ id: 1, storefrontId: 3, balance: 1 });
    state.ledger.push(openingCredit(3, 1));
    const db = fakeDb(state);
    const [first, second] = await Promise.all([
      db.transaction((tx: any) => reserveTokensForAttempt(tx, 3, "device-1-1")),
      db.transaction((tx: any) => reserveTokensForAttempt(tx, 3, "device-1-2")),
    ]);
    expect([first.ok, second.ok].filter(Boolean)).toHaveLength(1);
    const loser = [first, second].find(result => !result.ok);
    expect(loser).toMatchObject({ reason: "INSUFFICIENT_TOKENS", available: 0 });
    expect(state.reservations.filter(row => row.status === "HELD")).toHaveLength(1);
    expect(state.ledger.filter(row => row.kind === "RESERVE")).toHaveLength(1);
    expect(state.ledger.find(row => row.kind === "RESERVE")).toMatchObject({ balanceAfter: 1, reservedAfter: 1 });
    expect(await getTokenAvailability(db, 3)).toEqual({ balance: 1, reserved: 1, available: 0 });
  });

  it("replays a reservation for the same attempt instead of holding twice", async () => {
    const state = emptyState();
    state.balances.push({ id: 1, storefrontId: 3, balance: 1 });
    state.ledger.push(openingCredit(3, 1));
    const db = fakeDb(state);
    const first = await reserveTokensForAttempt(db, 3, "device-1-1");
    const second = await reserveTokensForAttempt(db, 3, "device-1-1");
    expect(first.ok).toBe(true);
    expect(second).toMatchObject({ ok: true, replayed: true });
    expect(state.reservations).toHaveLength(1);
    expect(state.ledger.filter(row => row.kind === "RESERVE")).toHaveLength(1);
  });

  it("refuses a reservation when the balance is already fully held", async () => {
    const state = emptyState();
    state.balances.push({ id: 1, storefrontId: 3, balance: 0 });
    const db = fakeDb(state);
    const result = await reserveTokensForAttempt(db, 3, "device-1-1");
    expect(result).toMatchObject({ ok: false, reason: "INSUFFICIENT_TOKENS", available: 0 });
    expect(state.reservations).toHaveLength(0);
    expect(state.ledger).toHaveLength(0);
  });

  it("releases a held token back to available on failure", async () => {
    const state = emptyState();
    state.balances.push({ id: 1, storefrontId: 3, balance: 5 });
    state.ledger.push(openingCredit(3, 5));
    const db = fakeDb(state);
    await reserveTokensForAttempt(db, 3, "device-1-1");
    expect(await getTokenAvailability(db, 3)).toEqual({ balance: 5, reserved: 1, available: 4 });
    const released = await releaseReservation(db, 3, "device-1-1");
    expect(released).toMatchObject({ released: true, replayed: false });
    expect(state.reservations[0].status).toBe("RELEASED");
    expect(state.ledger.find(row => row.kind === "RELEASE")).toMatchObject({ balanceAfter: 5, reservedAfter: 0 });
    expect(await getTokenAvailability(db, 3)).toEqual({ balance: 5, reserved: 0, available: 5 });
    // A second release is a no-op, not a second ledger row.
    expect(await releaseReservation(db, 3, "device-1-1")).toMatchObject({ released: true, replayed: true });
    expect(state.ledger.filter(row => row.kind === "RELEASE")).toHaveLength(1);
  });

  it("settles a held reservation into a consumed token on delivery", async () => {
    const state = emptyState();
    state.balances.push({ id: 1, storefrontId: 3, balance: 5 });
    state.ledger.push(openingCredit(3, 5));
    const db = fakeDb(state);
    await reserveTokensForAttempt(db, 3, "device-1-1");
    const settled = await settleReservation(db, 3, "device-1-1");
    expect(settled).toMatchObject({ settled: true, replayed: false });
    expect(state.reservations[0].status).toBe("SETTLED");
    expect(state.ledger.find(row => row.kind === "SETTLEMENT")).toMatchObject({ tokens: -1, balanceAfter: 4, reservedAfter: 0 });
    expect(await getTokenAvailability(db, 3)).toEqual({ balance: 5, reserved: 0, available: 5 });
    // The stored balance row itself is only moved by the debit; the
    // ledger is the record of the consumption.
    expect(await settleReservation(db, 3, "device-1-1")).toMatchObject({ settled: true, replayed: true });
    expect(state.ledger.filter(row => row.kind === "SETTLEMENT")).toHaveLength(1);
  });

  it("reports a missing reservation instead of throwing", async () => {
    const state = emptyState();
    const db = fakeDb(state);
    expect(await settleReservation(db, 3, "device-9-9")).toMatchObject({ settled: false, reason: "NO_RESERVATION" });
    expect(await releaseReservation(db, 3, "device-9-9")).toMatchObject({ released: false, reason: "NO_RESERVATION" });
  });
});

describe("available tokens helper (Phase 28)", () => {
  it("subtracts held tokens and never goes negative", () => {
    expect(availableTokens(5, 2)).toBe(3);
    expect(availableTokens(1, 1)).toBe(0);
    expect(availableTokens(0, 5)).toBe(0);
    expect(availableTokens(3, 0)).toBe(3);
  });
});

describe("wallet statement (Phase 28)", () => {
  it("lists entries newest-first with running balances and pagination", async () => {
    const state = emptyState();
    state.balances.push({ id: 1, storefrontId: 3, balance: 149 });
    state.ledger.push(
      { ...openingCredit(3, 150), id: 1 },
      { id: 2, storefrontId: 3, kind: "DEBIT", tokens: -1, balanceAfter: 149, reservedAfter: 0, referenceType: "ATTEMPT", referenceId: "device-9-1", actorUserId: null, reason: null, idempotencyKey: "debit:device-9-1", createdAt: new Date("2026-12-10T10:01:00Z") },
    );
    const db = fakeDb(state);
    const firstPage = await getWalletStatementWithDb(db, 3, { limit: 1 });
    expect(firstPage).toMatchObject({ balance: 149, reserved: 0, available: 149, hasMore: true });
    expect(firstPage.entries).toHaveLength(1);
    expect(firstPage.entries[0]).toMatchObject({ kind: "DEBIT", tokens: -1, balanceAfter: 149, availableAfter: 149 });
    const secondPage = await getWalletStatementWithDb(db, 3, { limit: 1, offset: 1 });
    expect(secondPage.hasMore).toBe(false);
    expect(secondPage.entries[0]).toMatchObject({ kind: "CREDIT", tokens: 150 });
  });
});

describe("raw STK callback retention (Phase 28)", () => {
  it("stores the raw payload and re-parses it identically", async () => {
    const state = emptyState();
    const db = fakeDb(state);
    await recordStkCallbackRawWithDb(db, rawSuccessCallback);
    expect(state.callbacks).toHaveLength(1);
    expect(state.callbacks[0]).toMatchObject({
      checkoutRequestId: "ws_CO_10122026154212939769365617",
      merchantRequestId: "m-1",
    });
    expect(extractStkCallbackIds(rawSuccessCallback)).toEqual({
      checkoutRequestId: "ws_CO_10122026154212939769365617",
      merchantRequestId: "m-1",
    });
    // The stored payload is the evidence: parsing it again must give
    // exactly the fields the live callback carried.
    const reparsed = parseDarajaCallback(JSON.parse(state.callbacks[0].rawPayload));
    expect(reparsed).toMatchObject({
      checkoutRequestId: "ws_CO_10122026154212939769365617",
      merchantRequestId: "m-1",
      resultCode: 0,
      receipt: "QK7X1ABC23",
      amountKes: 30,
      phone: "254769365617",
    });
    expect(parseDarajaCallback(rawSuccessCallback)).toEqual(reparsed);
  });

  it("stores an unparseable body without failing", async () => {
    const state = emptyState();
    const db = fakeDb(state);
    await recordStkCallbackRawWithDb(db, { nonsense: true });
    expect(state.callbacks[0]).toMatchObject({ checkoutRequestId: null, merchantRequestId: null });
    expect(state.callbacks[0].rawPayload).toBe(JSON.stringify({ nonsense: true }));
  });
});
