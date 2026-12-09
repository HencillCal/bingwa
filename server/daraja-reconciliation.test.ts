import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { reconcileStaleDarajaPaymentsWithDb } from "./db";
import type { DarajaStkQueryResult } from "./daraja";
import { orders, paymentTransactions, ussdPurchases, ussdSubscriptions, ussdTokenBalances } from "../drizzle/schema";

type State = {
  purchases: any[];
  subscriptions: any[];
  balances: any[];
  payments: any[];
  orders: any[];
};

// Minimal in-memory stand-in following the fakeDb pattern in
// daraja.test.ts / subscription.test.ts: where/orderBy are ignored, so
// each test keeps exactly one row per table it exercises.
function fakeDb(state: State) {
  const rowsFor = (table: unknown) =>
    table === ussdPurchases ? state.purchases
    : table === ussdSubscriptions ? state.subscriptions
    : table === ussdTokenBalances ? state.balances
    : table === paymentTransactions ? state.payments
    : table === orders ? state.orders
    : [];
  let nextId = 100;
  const db: any = {
    select: () => {
      let table: unknown;
      const builder: any = {
        from: (source: unknown) => { table = source; return builder; },
        where: () => builder,
        orderBy: () => builder,
        limit: () => Promise.resolve(rowsFor(table)),
        then: (resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) => Promise.resolve(rowsFor(table)).then(resolve, reject),
      };
      return builder;
    },
    transaction: async (callback: (tx: any) => Promise<unknown>) => callback(db),
    insert: (table: unknown) => ({
      values: async (values: any) => {
        const row = { ...values, id: nextId++ };
        rowsFor(table).push(row);
        return [{ insertId: row.id }];
      },
    }),
    update: (table: unknown) => ({
      set: (values: any) => ({
        where: async () => {
          for (const row of rowsFor(table)) Object.assign(row, values);
        },
      }),
    }),
  };
  return db;
}

const NOW = new Date("2026-01-01T00:20:00Z");
const OLD = new Date("2026-01-01T00:00:00Z");

const DARAJA_ENV = {
  MPESA_ENVIRONMENT: "sandbox",
  MPESA_CONSUMER_KEY: "key",
  MPESA_CONSUMER_SECRET: "secret",
  MPESA_SHORTCODE: "174379",
  MPESA_PASSKEY: "pass",
  MPESA_CALLBACK_URL: "https://example.test/api/daraja/callback",
} as const;

let savedEnv: NodeJS.ProcessEnv;

beforeEach(() => {
  savedEnv = { ...process.env };
  Object.assign(process.env, DARAJA_ENV);
  delete process.env.MPESA_TILL_NUMBER;
  delete process.env.MPESA_TRANSACTION_TYPE;
});

afterEach(() => {
  process.env = savedEnv;
});

function queryOutcome(overrides: Partial<DarajaStkQueryResult> & { checkoutRequestId: string }): DarajaStkQueryResult {
  return {
    resultCode: 0,
    resultDescription: "The service request is processed successfully.",
    merchantRequestId: "m-q",
    receipt: "RCPT1",
    amountKes: 30,
    phone: "254712345678",
    ...overrides,
  };
}

describe("STK-push query reconciliation (Phase 27)", () => {
  it("pays and credits a token purchase when the query confirms a matching payment", async () => {
    const state: State = {
      purchases: [{ id: 1, storefrontId: 3, kind: "TOKENS", planCode: "TOKENS_150", amountKes: 30, tokensGranted: 150, status: "PENDING", darajaCheckoutRequestId: "c-1", phone: "+254712345678", createdAt: OLD }],
      subscriptions: [], balances: [], payments: [], orders: [],
    };
    const result = await reconcileStaleDarajaPaymentsWithDb(fakeDb(state), 10, {
      now: NOW,
      queryStk: async () => queryOutcome({ checkoutRequestId: "c-1" }),
    });
    expect(result).toEqual({ configured: true, ussd: { queried: 1, paid: 1, cancelled: 0, failed: 0, stillPending: 0 }, orders: { queried: 0, paid: 0, cancelled: 0, failed: 0, stillPending: 0 } });
    expect(state.purchases[0]).toMatchObject({ status: "PAID", receipt: "RCPT1" });
    expect(state.balances[0]).toMatchObject({ storefrontId: 3, balance: 150 });
  });

  it("does not pay when the queried amount does not match the purchase", async () => {
    const state: State = {
      purchases: [{ id: 1, storefrontId: 3, kind: "TOKENS", planCode: "TOKENS_150", amountKes: 30, tokensGranted: 150, status: "PENDING", darajaCheckoutRequestId: "c-1", phone: "+254712345678", createdAt: OLD }],
      subscriptions: [], balances: [], payments: [], orders: [],
    };
    const result = await reconcileStaleDarajaPaymentsWithDb(fakeDb(state), 10, {
      now: NOW,
      queryStk: async () => queryOutcome({ checkoutRequestId: "c-1", amountKes: 25 }),
    });
    expect(result.ussd).toMatchObject({ queried: 1, paid: 0, failed: 1 });
    expect(state.purchases[0].status).toBe("FAILED");
    expect(state.balances).toHaveLength(0);
  });

  it("cancels a purchase when the query says 1032", async () => {
    const state: State = {
      purchases: [{ id: 1, storefrontId: 3, kind: "TOKENS", planCode: "TOKENS_150", amountKes: 30, tokensGranted: 150, status: "PENDING", darajaCheckoutRequestId: "c-1", phone: "+254712345678", createdAt: OLD }],
      subscriptions: [], balances: [], payments: [], orders: [],
    };
    const result = await reconcileStaleDarajaPaymentsWithDb(fakeDb(state), 10, {
      now: NOW,
      queryStk: async checkoutRequestId => queryOutcome({
        checkoutRequestId,
        resultCode: 1032,
        resultDescription: "Request cancelled by user",
        receipt: null, amountKes: null, phone: null,
      }),
    });
    expect(result.ussd).toMatchObject({ queried: 1, cancelled: 1 });
    expect(state.purchases[0].status).toBe("CANCELLED");
  });

  it("cancels an order payment when the query says 1032 and leaves the order retryable", async () => {
    const state: State = {
      purchases: [], subscriptions: [], balances: [],
      payments: [{ id: 5, orderId: 10, checkoutRequestId: "c-o1", state: "PENDING", amountKes: 99, updatedAt: OLD }],
      orders: [{ id: 10, status: "AWAITING_PAYMENT", totalKes: 99, payingPhone: "+254712345678" }],
    };
    const result = await reconcileStaleDarajaPaymentsWithDb(fakeDb(state), 10, {
      now: NOW,
      queryStk: async checkoutRequestId => queryOutcome({
        checkoutRequestId,
        resultCode: 1032,
        resultDescription: "Request cancelled by user",
        receipt: null, amountKes: null, phone: null,
      }),
    });
    expect(result.orders).toMatchObject({ queried: 1, cancelled: 1 });
    expect(state.payments[0].state).toBe("CANCELLED");
    expect(state.orders[0].status).toBe("AWAITING_PAYMENT");
  });

  it("leaves a row pending when the query is still waiting (1037)", async () => {
    const state: State = {
      purchases: [{ id: 1, storefrontId: 3, kind: "TOKENS", planCode: "TOKENS_150", amountKes: 30, tokensGranted: 150, status: "PENDING", darajaCheckoutRequestId: "c-1", phone: "+254712345678", createdAt: OLD }],
      subscriptions: [], balances: [], payments: [], orders: [],
    };
    const result = await reconcileStaleDarajaPaymentsWithDb(fakeDb(state), 10, {
      now: NOW,
      queryStk: async checkoutRequestId => queryOutcome({ checkoutRequestId, resultCode: 1037, resultDescription: "DS timeout", receipt: null, amountKes: null, phone: null }),
    });
    expect(result.ussd).toMatchObject({ queried: 1, paid: 0, stillPending: 1 });
    expect(state.purchases[0].status).toBe("PENDING");
  });

  it("touches nothing when Daraja is not configured", async () => {
    delete process.env.MPESA_CONSUMER_KEY;
    delete process.env.MPESA_CONSUMER_SECRET;
    delete process.env.MPESA_SHORTCODE;
    delete process.env.MPESA_PASSKEY;
    delete process.env.MPESA_CALLBACK_URL;
    const state: State = {
      purchases: [{ id: 1, storefrontId: 3, kind: "TOKENS", planCode: "TOKENS_150", amountKes: 30, tokensGranted: 150, status: "PENDING", darajaCheckoutRequestId: "c-1", phone: "+254712345678", createdAt: OLD }],
      subscriptions: [], balances: [], payments: [], orders: [],
    };
    let queried = 0;
    const result = await reconcileStaleDarajaPaymentsWithDb(fakeDb(state), 10, {
      now: NOW,
      queryStk: async () => { queried += 1; return null; },
    });
    expect(result.configured).toBe(false);
    expect(result.ussd).toMatchObject({ queried: 0, stillPending: 0 });
    expect(queried).toBe(0);
    expect(state.purchases[0].status).toBe("PENDING");
  });
});
