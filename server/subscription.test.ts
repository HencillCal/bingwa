import { describe, expect, it } from "vitest";
import {
  applyDarajaCallbackWithDb,
  applyUssdPurchaseCallbackWithDb,
  buyUssdPlanWithDb,
  debitUssdTokenForAttemptWithDb,
  getUssdAccessForStorefrontWithDb,
  getUssdSubscriptionStatusWithDb,
} from "./db";
import { ussdPurchases, ussdSubscriptions, ussdTokenBalances, ussdTokenDebits, paymentTransactions, orders } from "../drizzle/schema";

type State = {
  purchases: any[];
  subscriptions: any[];
  balances: any[];
  debits: any[];
  payments: any[];
  orders: any[];
};

function fakeDb(state: State) {
  const rowsFor = (table: unknown) =>
    table === ussdPurchases ? state.purchases
    : table === ussdSubscriptions ? state.subscriptions
    : table === ussdTokenBalances ? state.balances
    : table === ussdTokenDebits ? state.debits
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

const successCallback = (overrides: Record<string, unknown> = {}) => ({
  checkoutRequestId: "checkout-1",
  merchantRequestId: "merchant-1",
  resultCode: 0,
  resultDescription: "The service request is processed successfully.",
  receipt: "QK7X1ABC23",
  amountKes: 120,
  phone: "+254712345678",
  ...overrides,
});

const pendingWeeklyPurchase = () => ({
  id: 7,
  storefrontId: 3,
  kind: "TIME",
  planCode: "WEEKLY",
  amountKes: 120,
  tokensGranted: 0,
  status: "PENDING",
  darajaCheckoutRequestId: "checkout-1",
  darajaMerchantRequestId: "merchant-1",
  phone: "+254712345678",
  receipt: null,
  resultDescription: null,
  paidAt: null,
});

describe("buying a USSD plan (Phase 12)", () => {
  it("charges the server price, normalizes the phone, and stores a PENDING purchase", async () => {
    const state: State = { purchases: [], subscriptions: [], balances: [], debits: [], payments: [], orders: [] };
    const db = fakeDb(state);
    const calls: any[] = [];
    const result = await buyUssdPlanWithDb(db, 3, { planCode: "DAILY", phone: "0712 345 678" }, {
      stkPush: async args => { calls.push(args); return { merchantRequestId: "m-1", checkoutRequestId: "c-1", responseCode: "0", responseDescription: "Accepted", customerMessage: "Success" }; },
    });
    expect(result).toMatchObject({ status: "PENDING", checkoutRequestId: "c-1" });
    expect(state.purchases).toHaveLength(1);
    // Server price authority: DAILY is KES 20 no matter what the browser sent
    // (the buy input carries no price field at all).
    expect(state.purchases[0]).toMatchObject({ amountKes: 20, kind: "TIME", planCode: "DAILY", phone: "+254712345678", status: "PENDING", darajaCheckoutRequestId: "c-1" });
    expect(calls).toEqual([{ amountKes: 20, payingPhone: "+254712345678", reference: `ussd-${state.purchases[0].id}` }]);
  });

  it("rejects unknown plan codes and invalid phones without creating a purchase", async () => {
    const state: State = { purchases: [], subscriptions: [], balances: [], debits: [], payments: [], orders: [] };
    const db = fakeDb(state);
    await expect(buyUssdPlanWithDb(db, 3, { planCode: "TOKENS_999" as never, phone: "0712345678" })).rejects.toThrow("Choose a subscription");
    await expect(buyUssdPlanWithDb(db, 3, { planCode: "DAILY", phone: "020 123 4567" })).rejects.toThrow("valid Kenyan mobile");
    expect(state.purchases).toHaveLength(0);
  });

  it("marks the purchase FAILED when the STK push itself fails", async () => {
    const state: State = { purchases: [], subscriptions: [], balances: [], debits: [], payments: [], orders: [] };
    const db = fakeDb(state);
    const result = await buyUssdPlanWithDb(db, 3, { planCode: "TOKENS_300", phone: "0712345678" }, {
      stkPush: async () => { throw new Error("Daraja sandbox credentials are not configured."); },
    });
    expect(result.status).toBe("FAILED");
    expect(state.purchases[0]).toMatchObject({ status: "FAILED", amountKes: 50, tokensGranted: 300 });
  });

  it("sends the STK push with production credentials (Phase 20: no sandbox-only gate)", async () => {
    // Regression test for the Phase 20 fix: the buy flow used to throw
    // unless MPESA_ENVIRONMENT was "sandbox", so real production
    // credentials could never take a payment. With production credentials
    // configured, the default STK push path must run against the
    // production Daraja base URL.
    const previousEnv = { ...process.env };
    const previousFetch = globalThis.fetch;
    process.env.MPESA_ENVIRONMENT = "production";
    process.env.MPESA_CONSUMER_KEY = "prod-key";
    process.env.MPESA_CONSUMER_SECRET = "prod-secret";
    process.env.MPESA_SHORTCODE = "174379";
    process.env.MPESA_PASSKEY = "prod-passkey";
    process.env.MPESA_CALLBACK_URL = "https://bingwa.jinwiiltech.co.uk/api/daraja/callback";
    const calls: string[] = [];
    globalThis.fetch = (async (url: string | URL) => {
      calls.push(String(url));
      if (String(url).includes("/oauth/v1/generate")) {
        return new Response(JSON.stringify({ access_token: "prod-token", expires_in: "3599" }), { status: 200 });
      }
      return new Response(JSON.stringify({ MerchantRequestID: "m-prod", CheckoutRequestID: "c-prod", ResponseCode: "0", ResponseDescription: "Accepted", CustomerMessage: "Success" }), { status: 200 });
    }) as typeof fetch;
    try {
      const state: State = { purchases: [], subscriptions: [], balances: [], debits: [], payments: [], orders: [] };
      const db = fakeDb(state);
      const result = await buyUssdPlanWithDb(db, 3, { planCode: "DAILY", phone: "0712345678" });
      expect(result).toMatchObject({ status: "PENDING", checkoutRequestId: "c-prod" });
      expect(state.purchases[0]).toMatchObject({ status: "PENDING", amountKes: 20, planCode: "DAILY" });
      expect(calls.some(url => url.includes("api.safaricom.co.ke"))).toBe(true);
      expect(calls.some(url => url.includes("sandbox.safaricom.co.ke"))).toBe(false);
    } finally {
      process.env = previousEnv;
      globalThis.fetch = previousFetch;
    }
  });
});

describe("activating a purchase from a Daraja callback (Phase 12)", () => {
  it("activates a weekly plan once and treats a duplicate callback as a no-op", async () => {
    const state: State = { purchases: [pendingWeeklyPurchase()], subscriptions: [], balances: [], debits: [], payments: [], orders: [] };
    const db = fakeDb(state);
    const now = new Date("2026-12-03T10:00:00Z");
    const result = await applyUssdPurchaseCallbackWithDb(db, successCallback(), now);
    expect(result.status).toBe("PAID");
    expect(result.activated).toMatchObject({ kind: "TIME", planCode: "WEEKLY" });
    expect(state.purchases[0].status).toBe("PAID");
    expect(state.subscriptions).toHaveLength(1);
    expect(state.subscriptions[0]).toMatchObject({ planCode: "WEEKLY", status: "ACTIVE" });
    expect(state.subscriptions[0].startsAt).toEqual(now);
    expect(state.subscriptions[0].expiresAt).toEqual(new Date("2026-12-10T10:00:00Z"));
    // A duplicate callback must not activate or credit twice.
    expect(await applyUssdPurchaseCallbackWithDb(db, successCallback(), now)).toMatchObject({ status: "DUPLICATE" });
    expect(state.subscriptions).toHaveLength(1);
  });

  it("extends from the current expiry when a plan is still active", async () => {
    const state: State = {
      purchases: [pendingWeeklyPurchase()],
      subscriptions: [{ id: 1, storefrontId: 3, planCode: "DAILY", startsAt: new Date("2026-12-02T10:00:00Z"), expiresAt: new Date("2026-12-05T10:00:00Z"), status: "ACTIVE" }],
      balances: [], debits: [], payments: [], orders: [],
    };
    const db = fakeDb(state);
    await applyUssdPurchaseCallbackWithDb(db, successCallback(), new Date("2026-12-03T10:00:00Z"));
    expect(state.subscriptions[0].status).toBe("EXPIRED");
    const renewed = state.subscriptions[1];
    expect(renewed.startsAt).toEqual(new Date("2026-12-05T10:00:00Z"));
    expect(renewed.expiresAt).toEqual(new Date("2026-12-12T10:00:00Z"));
  });

  it("credits token packs to the balance, once only", async () => {
    const state: State = {
      purchases: [{ ...pendingWeeklyPurchase(), kind: "TOKENS", planCode: "TOKENS_300", amountKes: 50, tokensGranted: 300 }],
      subscriptions: [], balances: [], debits: [], payments: [], orders: [],
    };
    const db = fakeDb(state);
    const result = await applyUssdPurchaseCallbackWithDb(db, successCallback({ amountKes: 50 }), new Date("2026-12-03T10:00:00Z"));
    expect(result.activated).toMatchObject({ kind: "TOKENS", tokensCredited: 300 });
    expect(state.balances).toHaveLength(1);
    expect(state.balances[0].balance).toBe(300);
    expect(await applyUssdPurchaseCallbackWithDb(db, successCallback({ amountKes: 50 }), new Date("2026-12-03T10:00:00Z"))).toMatchObject({ status: "DUPLICATE" });
    expect(state.balances[0].balance).toBe(300);
  });

  it("does not activate on a mismatched amount, a cancelled payment, or an unknown reference", async () => {
    const state: State = { purchases: [pendingWeeklyPurchase()], subscriptions: [], balances: [], debits: [], payments: [], orders: [] };
    const db = fakeDb(state);
    const wrongAmount = await applyUssdPurchaseCallbackWithDb(db, successCallback({ amountKes: 20 }), new Date());
    expect(wrongAmount.status).toBe("FAILED");
    expect(state.purchases[0].status).toBe("FAILED");
    expect(state.subscriptions).toHaveLength(0);

    const state2: State = { purchases: [pendingWeeklyPurchase()], subscriptions: [], balances: [], debits: [], payments: [], orders: [] };
    const cancelled = await applyUssdPurchaseCallbackWithDb(fakeDb(state2), successCallback({ resultCode: 1032, receipt: null, amountKes: null }), new Date());
    // Phase 27: a customer cancelling the STK prompt (ResultCode 1032)
    // is a cancellation, not a failure.
    expect(cancelled.status).toBe("CANCELLED");
    expect(state2.purchases[0].status).toBe("CANCELLED");
    expect(state2.subscriptions).toHaveLength(0);

    expect(await applyUssdPurchaseCallbackWithDb(fakeDb({ purchases: [], subscriptions: [], balances: [], debits: [], payments: [], orders: [] }), successCallback({ checkoutRequestId: "no-such-checkout" }), new Date()))
      .toMatchObject({ status: "UNKNOWN_REFERENCE" });
  });

  it("routes a USSD purchase callback through the shared Daraja callback entry point", async () => {
    const state: State = { purchases: [pendingWeeklyPurchase()], subscriptions: [], balances: [], debits: [], payments: [], orders: [] };
    const db = fakeDb(state);
    const result = await applyDarajaCallbackWithDb(db, successCallback());
    expect(result.status).toBe("PAID");
    expect(state.subscriptions).toHaveLength(1);
  });
});

describe("token debit on delivery (Phase 12)", () => {
  it("debits exactly 1 token per delivery and never twice for the same attempt", async () => {
    const state: State = { purchases: [], subscriptions: [], balances: [{ id: 1, storefrontId: 3, balance: 5 }], debits: [], payments: [], orders: [] };
    const db = fakeDb(state);
    const first = await debitUssdTokenForAttemptWithDb(db, 3, "device-9-1", new Date("2026-12-03T10:00:00Z"));
    expect(first).toMatchObject({ tokensDebited: 1, balanceAfter: 4, chargedVia: "TOKENS", reused: false });
    expect(state.balances[0].balance).toBe(4);
    expect(state.debits).toHaveLength(1);
    const second = await debitUssdTokenForAttemptWithDb(db, 3, "device-9-1", new Date("2026-12-03T10:00:00Z"));
    expect(second.reused).toBe(true);
    expect(state.balances[0].balance).toBe(4);
    expect(state.debits).toHaveLength(1);
  });

  it("debits 0 tokens while a time subscription is active", async () => {
    const state: State = {
      purchases: [], debits: [], payments: [], orders: [],
      subscriptions: [{ id: 1, storefrontId: 3, planCode: "MONTHLY", startsAt: new Date("2026-12-01T00:00:00Z"), expiresAt: new Date("2026-12-31T00:00:00Z"), status: "ACTIVE" }],
      balances: [{ id: 1, storefrontId: 3, balance: 5 }],
    };
    const db = fakeDb(state);
    const result = await debitUssdTokenForAttemptWithDb(db, 3, "device-9-2", new Date("2026-12-03T10:00:00Z"));
    expect(result).toMatchObject({ tokensDebited: 0, balanceAfter: 5, chargedVia: "SUBSCRIPTION" });
    expect(state.debits).toHaveLength(0);
  });

  it("debits nothing when the balance is empty", async () => {
    const state: State = { purchases: [], subscriptions: [], balances: [{ id: 1, storefrontId: 3, balance: 0 }], debits: [], payments: [], orders: [] };
    const result = await debitUssdTokenForAttemptWithDb(fakeDb(state), 3, "device-9-3", new Date());
    expect(result).toMatchObject({ tokensDebited: 0, balanceAfter: 0, chargedVia: "NONE" });
  });
});

describe("USSD access gating (Phase 12)", () => {
  it("reports subscription, tokens and purchase history for the dashboard", async () => {
    const state: State = {
      purchases: [{ ...pendingWeeklyPurchase(), status: "PAID", paidAt: new Date("2026-12-01T10:00:00Z") }],
      subscriptions: [{ id: 1, storefrontId: 3, planCode: "WEEKLY", startsAt: new Date("2026-12-01T10:00:00Z"), expiresAt: new Date("2026-12-08T10:00:00Z"), status: "ACTIVE" }],
      balances: [{ id: 1, storefrontId: 3, balance: 42 }],
      debits: [], payments: [], orders: [],
    };
    const status = await getUssdSubscriptionStatusWithDb(fakeDb(state), 3, new Date("2026-12-03T10:00:00Z"));
    expect(status.plans).toHaveLength(6);
    expect(status.canUseUssd).toBe(true);
    expect(status.accessReason).toBe("ACTIVE_SUBSCRIPTION");
    expect(status.tokenBalance).toBe(42);
    expect(status.activeSubscription?.planCode).toBe("WEEKLY");
    expect(status.purchases[0].phone).toBe("+254712***678");
  });

  it("blocks access when the plan expired and no tokens remain", async () => {
    const state: State = {
      purchases: [], debits: [], payments: [], orders: [],
      subscriptions: [{ id: 1, storefrontId: 3, planCode: "DAILY", startsAt: new Date("2026-12-01T00:00:00Z"), expiresAt: new Date("2026-12-02T00:00:00Z"), status: "ACTIVE" }],
      balances: [{ id: 1, storefrontId: 3, balance: 0 }],
    };
    const access = await getUssdAccessForStorefrontWithDb(fakeDb(state), 3, new Date("2026-12-03T10:00:00Z"));
    expect(access).toMatchObject({ canUseUssd: false, accessReason: "SUBSCRIPTION_REQUIRED", activeSubscription: null, tokenBalance: 0 });
  });
});
