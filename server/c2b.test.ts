import { describe, expect, it } from "vitest";
import { applyDarajaC2bCallbackWithDb } from "./db";
import { parseDarajaC2bCallback } from "./daraja";
import { c2bCallbacks, catalogueProducts, fulfillmentAttempts, orderItems, orders, paymentTransactions, sellerOffers, storefronts } from "../drizzle/schema";

function c2bBody(overrides: Record<string, unknown> = {}) {
  return {
    TransactionType: "Pay Bill",
    TransID: "NLJ7RT61SV",
    TransTime: "20261113182633",
    TransAmount: 19,
    BusinessShortCode: "123456",
    BillRefNumber: "",
    InvoiceNumber: "",
    MSISDN: "254712345678",
    FirstName: "JANE",
    ...overrides,
  };
}

type State = {
  storefronts: any[];
  orders: any[];
  orderItems: any[];
  paymentTransactions: any[];
  offers: any[];
  products: any[];
  c2bCallbacks: any[];
  fulfillmentAttempts: any[];
  insertedAttempts: any[];
};

function fakeDb(state: State) {
  const rowsFor = (table: unknown) => table === storefronts ? state.storefronts
    : table === orders ? state.orders
    : table === orderItems ? state.orderItems
    : table === paymentTransactions ? state.paymentTransactions
    : table === sellerOffers ? state.offers
    : table === catalogueProducts ? state.products
    : table === c2bCallbacks ? state.c2bCallbacks
    : table === fulfillmentAttempts ? state.fulfillmentAttempts
    : [];
  const db: any = {
    transaction: async (callback: (tx: any) => Promise<unknown>) => callback(db),
    select: () => {
      let table: unknown;
      const builder: any = {
        from: (source: unknown) => { table = source; return builder; },
        innerJoin: () => builder,
        where: () => builder,
        orderBy: () => builder,
        limit: (n: number) => Promise.resolve(rowsFor(table).slice(0, n)),
        then: (resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) => Promise.resolve(rowsFor(table)).then(resolve, reject),
      };
      return builder;
    },
    insert: (table: unknown) => ({
      values: async (row: any) => {
        if (table === c2bCallbacks) state.c2bCallbacks.push({ ...row });
        if (table === fulfillmentAttempts) { state.fulfillmentAttempts.push({ ...row }); state.insertedAttempts.push({ ...row }); }
        return [{ insertId: 1 }];
      },
    }),
    update: (table: unknown) => ({
      set: (values: any) => ({
        where: async () => {
          if (table === orders) state.orders = state.orders.map(row => ({ ...row, ...values }));
          if (table === paymentTransactions) state.paymentTransactions = state.paymentTransactions.map(row => ({ ...row, ...values }));
          return { affectedRows: 1 };
        },
      }),
    }),
  };
  return db;
}

function paidState(orderCount: number): State {
  const state: State = {
    storefronts: [{ id: 7, c2bShortcode: "123456" }],
    orders: Array.from({ length: orderCount }, (_, index) => ({
      id: 100 + index, storefrontId: 7, status: "AWAITING_PAYMENT", totalKes: 19,
      payingPhone: "+254712345678", receivingPhone: "+254798765432", publicId: `MB-${index}`,
      createdAt: new Date(),
    })),
    orderItems: [{ id: 1, orderId: 100, offerId: 55, productNameSnapshot: "1gb valid for 1hr", categorySnapshot: "Hourly Data", valueSnapshot: "1GB", validitySnapshot: "1 hour" }],
    paymentTransactions: [{ id: 9, orderId: 100, state: "INITIATED" }],
    offers: [{ id: 55, ussdCode: "*180*5*2*pn*7*1#", executeSim: "SIM1", notificationSim: "SIM1", paymentMode: "TILL_SIM", autoRetry: true, autoRetryMax: 1 }],
    products: [{ id: 1 }],
    c2bCallbacks: [],
    fulfillmentAttempts: [],
    insertedAttempts: [],
  };
  return state;
}

describe("Daraja C2B callbacks", () => {
  it("parses a confirmation payload", () => {
    const parsed = parseDarajaC2bCallback(c2bBody());
    expect(parsed).toMatchObject({ transId: "NLJ7RT61SV", transAmount: 19, businessShortCode: "123456", msisdn: "254712345678" });
  });

  it("rejects malformed confirmation payloads", () => {
    expect(parseDarajaC2bCallback(null)).toBeNull();
    expect(parseDarajaC2bCallback({})).toBeNull();
    expect(parseDarajaC2bCallback(c2bBody({ TransAmount: "abc" }))).toBeNull();
    expect(parseDarajaC2bCallback(c2bBody({ TransID: "" }))).toBeNull();
  });

  it("matches exactly one pending order and queues device fulfilment", async () => {
    const state = paidState(1);
    const parsed = parseDarajaC2bCallback(c2bBody())!;
    const result = await applyDarajaC2bCallbackWithDb(fakeDb(state), parsed);
    expect(result.status).toBe("MATCHED");
    expect(state.c2bCallbacks[0].matchState).toBe("MATCHED");
    expect(state.insertedAttempts[0]).toMatchObject({ orderId: 100, provider: "device-ussd", status: "PENDING", attemptKey: "device-100-1" });
  });

  it("marks ambiguous matches for manual review", async () => {
    const state = paidState(2);
    const parsed = parseDarajaC2bCallback(c2bBody())!;
    const result = await applyDarajaC2bCallbackWithDb(fakeDb(state), parsed);
    expect(result.status).toBe("AMBIGUOUS");
    expect(state.insertedAttempts).toHaveLength(0);
  });

  it("ignores callbacks for unregistered shortcodes", async () => {
    const state = paidState(1);
    state.storefronts = [];
    const parsed = parseDarajaC2bCallback(c2bBody())!;
    const result = await applyDarajaC2bCallbackWithDb(fakeDb(state), parsed);
    expect(result.status).toBe("IGNORED");
    expect(state.c2bCallbacks[0].matchState).toBe("IGNORED");
  });
});
