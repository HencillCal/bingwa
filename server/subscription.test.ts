import { describe, expect, it } from "vitest";
import {
  applyDarajaCallbackWithDb,
  applyUssdPurchaseCallbackWithDb,
  buyUssdPlanWithDb,
  debitUssdTokenForAttemptWithDb,
  getUssdAccessForStorefrontWithDb,
  getUssdSubscriptionStatusWithDb,
} from "./db";
import { stkCallbacks, tokenLedgerEntries, tokenOffers, tokenReservations, ussdPurchases, ussdSubscriptions, ussdTokenBalances, ussdTokenDebits, paymentTransactions, orders } from "../drizzle/schema";

type State = {
  purchases: any[];
  subscriptions: any[];
  balances: any[];
  debits: any[];
  payments: any[];
  orders: any[];
  // Phase 28 tables. Optional in the type so older literals keep
  // working; rowsFor creates them lazily when the ledger code touches
  // them.
  ledger?: any[];
  reservations?: any[];
  callbacks?: any[];
  offers?: any[];
};

function duplicateKeyError() {
  return Object.assign(new Error("Duplicate entry for key 'unique'"), { code: "ER_DUP_ENTRY", errno: 1062 });
}

// An opening CREDIT row is what the Phase 28 backfill writes for a
// storefront that already holds tokens: without it the ledger has no
// record of the balance, and a debit is (correctly) refused rather
// than recorded against a balance the ledger cannot see.
const openingCreditRow = (balance: number) => ({
  id: 90, storefrontId: 3, kind: "CREDIT", tokens: balance, balanceAfter: balance, reservedAfter: 0,
  referenceType: "OPENING", referenceId: "3", actorUserId: null, reason: "Opening balance",
  idempotencyKey: "opening:3", createdAt: new Date("2026-12-10T10:00:00Z"),
});

function fakeDb(state: State) {
  const rowsFor = (table: unknown) =>
    table === ussdPurchases ? state.purchases
    : table === ussdSubscriptions ? state.subscriptions
    : table === ussdTokenBalances ? state.balances
    : table === ussdTokenDebits ? state.debits
    : table === paymentTransactions ? state.payments
    : table === orders ? state.orders
    : table === tokenLedgerEntries ? (state.ledger ??= [])
    : table === tokenReservations ? (state.reservations ??= [])
    : table === stkCallbacks ? (state.callbacks ??= [])
    : table === tokenOffers ? (state.offers ??= [])
    : [];
  let nextId = 100;
  const db: any = {
    select: () => {
      let table: unknown;
      const builder: any = {
        from: (source: unknown) => { table = source; return builder; },
        where: () => builder,
        orderBy: () => builder,
        // The builder is thenable (like the Phase 18 fake) so chains
        // ending in .limit(1).for("update") — the Phase 28 row lock —
        // keep working under await.
        limit: () => builder,
        for: () => builder,
        then: (resolve: (rows: unknown[]) => void, reject?: (error: unknown) => void) => {
          try { resolve(rowsFor(table)); } catch (error) { reject?.(error); }
        },
      };
      return builder;
    },
    transaction: async (callback: (tx: any) => Promise<unknown>) => callback(db),
    insert: (table: unknown) => ({
      values: async (values: any) => {
        // Phase 28 — the (storefrontId, idempotencyKey) unique index:
        // a concurrent double-buy that raced past the lookup must fail
        // here so the buy code can replay the first purchase.
        if (table === ussdPurchases && values.idempotencyKey && rowsFor(table).some(row => row.idempotencyKey === values.idempotencyKey)) {
          throw duplicateKeyError();
        }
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

describe("buy idempotency (Phase 28)", () => {
  let calls: any[];
  const stkOk = async (args: any) => {
    calls.push(args);
    return { merchantRequestId: "m-1", checkoutRequestId: "c-1", responseCode: "0", responseDescription: "Accepted", customerMessage: "Success" };
  };

  it("returns the same purchase and sends one STK push when the same idempotency key is used twice", async () => {
    calls = [];
    const state: State = { purchases: [], subscriptions: [], balances: [], debits: [], payments: [], orders: [] };
    const db = fakeDb(state);
    const key = "11111111-1111-4111-8111-111111111111";
    const first = await buyUssdPlanWithDb(db, 3, { planCode: "TOKENS_150", phone: "0712345678", idempotencyKey: key }, { stkPush: stkOk });
    const second = await buyUssdPlanWithDb(db, 3, { planCode: "TOKENS_150", phone: "0712345678", idempotencyKey: key }, { stkPush: stkOk });
    expect(first).toMatchObject({ status: "PENDING", checkoutRequestId: "c-1" });
    expect(second).toMatchObject({ purchaseId: first.purchaseId, status: "PENDING", checkoutRequestId: "c-1", replayed: true });
    expect(state.purchases).toHaveLength(1);
    expect(calls).toHaveLength(1);
  });

  it("sends one STK push when two buys with the same key race", async () => {
    calls = [];
    const state: State = { purchases: [], subscriptions: [], balances: [], debits: [], payments: [], orders: [] };
    const db = fakeDb(state);
    const key = "22222222-2222-4222-8222-222222222222";
    const [first, second] = await Promise.all([
      buyUssdPlanWithDb(db, 3, { planCode: "TOKENS_150", phone: "0712345678", idempotencyKey: key }, { stkPush: stkOk }),
      buyUssdPlanWithDb(db, 3, { planCode: "TOKENS_150", phone: "0712345678", idempotencyKey: key }, { stkPush: stkOk }),
    ]);
    expect(state.purchases).toHaveLength(1);
    expect(calls).toHaveLength(1);
    expect(first.purchaseId).toBe(state.purchases[0].id);
    expect(second.purchaseId).toBe(state.purchases[0].id);
  });

  it("generates a server-side key when the client sends none", async () => {
    calls = [];
    const state: State = { purchases: [], subscriptions: [], balances: [], debits: [], payments: [], orders: [] };
    const db = fakeDb(state);
    const result = await buyUssdPlanWithDb(db, 3, { planCode: "DAILY", phone: "0712345678" }, { stkPush: stkOk });
    expect(result.status).toBe("PENDING");
    expect(state.purchases).toHaveLength(1);
    expect(state.purchases[0].idempotencyKey).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    expect(calls).toHaveLength(1);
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
    // Phase 28 — the credit is a ledger CREDIT row in the same
    // transaction as the PAID marking and the balance update.
    expect(state.ledger).toHaveLength(1);
    expect(state.ledger![0]).toMatchObject({ kind: "CREDIT", tokens: 300, balanceAfter: 300, referenceType: "PURCHASE", referenceId: "7", idempotencyKey: "purchase:7" });
    expect(await applyUssdPurchaseCallbackWithDb(db, successCallback({ amountKes: 50 }), new Date("2026-12-03T10:00:00Z"))).toMatchObject({ status: "DUPLICATE" });
    expect(state.balances[0].balance).toBe(300);
    expect(state.ledger).toHaveLength(1);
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
    const state: State = { purchases: [], subscriptions: [], balances: [{ id: 1, storefrontId: 3, balance: 5 }], debits: [], payments: [], orders: [], ledger: [openingCreditRow(5)] };
    const db = fakeDb(state);
    const first = await debitUssdTokenForAttemptWithDb(db, 3, "device-9-1", new Date("2026-12-03T10:00:00Z"));
    expect(first).toMatchObject({ tokensDebited: 1, balanceAfter: 4, chargedVia: "TOKENS", reused: false });
    expect(state.balances[0].balance).toBe(4);
    expect(state.debits).toHaveLength(1);
    // Phase 28 — the debit is a ledger DEBIT row in the same
    // transaction as the balance update.
    expect(state.ledger).toHaveLength(2);
    expect(state.ledger![1]).toMatchObject({ kind: "DEBIT", tokens: -1, balanceAfter: 4, referenceId: "device-9-1", idempotencyKey: "debit:device-9-1" });
    const second = await debitUssdTokenForAttemptWithDb(db, 3, "device-9-1", new Date("2026-12-03T10:00:00Z"));
    expect(second.reused).toBe(true);
    expect(state.balances[0].balance).toBe(4);
    expect(state.debits).toHaveLength(1);
    expect(state.ledger).toHaveLength(2);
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
    // Phase 28 — nothing is reserved, so all 42 tokens are spendable.
    expect(status.reservedTokens).toBe(0);
    expect(status.availableTokens).toBe(42);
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


describe("admin token offers are server-side only (Phase 44)", () => {
  const baseState = (offers: any[]): State => ({
    purchases: [], subscriptions: [], balances: [], debits: [], payments: [], orders: [], offers,
  });
  const stkOk = async () => ({ merchantRequestId: "m1", checkoutRequestId: "c1", responseCode: "0", responseDescription: "ok", customerMessage: "ok" });

  it("charges the admin-set price, ignoring any client-side price idea", async () => {
    const state = baseState([
      { id: 1, code: "TOKENS_300", kind: "TOKENS", label: "300 Tokens", durationDays: null, tokensGranted: 300, amountKes: 75, badge: null, published: true, sortOrder: 0 },
    ]);
    const result = await buyUssdPlanWithDb(fakeDb(state) as any, 3,
      { planCode: "TOKENS_300", phone: "0712345678" }, { stkPush: stkOk });
    expect(result.status).toBe("PENDING");
    expect(state.purchases[0]).toMatchObject({ amountKes: 75, tokensGranted: 300 });
  });

  it("refuses an unpublished offer — no bundled-catalogue bypass", async () => {
    const state = baseState([
      { id: 1, code: "TOKENS_300", kind: "TOKENS", label: "300 Tokens", durationDays: null, tokensGranted: 300, amountKes: 50, badge: null, published: false, sortOrder: 0 },
    ]);
    await expect(buyUssdPlanWithDb(fakeDb(state) as any, 3,
      { planCode: "TOKENS_300", phone: "0712345678" }, { stkPush: stkOk }))
      .rejects.toThrow("That offer is not available.");
    expect(state.purchases).toHaveLength(0);
  });

  it("refuses a deleted/unknown code once admin offers exist", async () => {
    const state = baseState([
      { id: 1, code: "TOKENS_999", kind: "TOKENS", label: "999 Tokens", durationDays: null, tokensGranted: 999, amountKes: 90, badge: null, published: true, sortOrder: 0 },
    ]);
    await expect(buyUssdPlanWithDb(fakeDb(state) as any, 3,
      { planCode: "TOKENS_150", phone: "0712345678" }, { stkPush: stkOk }))
      .rejects.toThrow("Choose a subscription plan or token pack.");
    expect(state.purchases).toHaveLength(0);
  });
});
