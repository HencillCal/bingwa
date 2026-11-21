import { describe, expect, it } from "vitest";
import { fulfillmentAttempts, orderItems, orders, paymentTransactions, storefronts } from "../drizzle/schema";
import { dispatchFulfillmentWithDb } from "./db";
import { classifyFulfillmentError, MockFulfillmentProvider, UnsupportedFulfillmentCapabilityError } from "./fulfillment";

type State = {
  orders: any[];
  orderItems: any[];
  paymentTransactions: any[];
  storefronts: any[];
  fulfillmentAttempts: any[];
};

function fakeDatabase(state: State) {
  let nextId = 100;
  const rowsFor = (table: unknown) => table === orders ? state.orders : table === orderItems ? state.orderItems : table === paymentTransactions ? state.paymentTransactions : table === storefronts ? state.storefronts : table === fulfillmentAttempts ? state.fulfillmentAttempts : [];
  const db: any = {
    transaction: async (callback: (tx: any) => Promise<unknown>) => callback(db),
    select: () => {
      let table: unknown;
      const builder: any = {
        from: (source: unknown) => { table = source; return builder; },
        where: () => builder,
        orderBy: () => builder,
        limit: (limit: number) => Promise.resolve(rowsFor(table).slice(0, limit)),
        then: (resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) => Promise.resolve(rowsFor(table)).then(resolve, reject),
      };
      return builder;
    },
    insert: (table: unknown) => ({
      values: async (values: any) => {
        const id = nextId++;
        const row = { id, createdAt: new Date(), updatedAt: new Date(), ...values };
        if (table === fulfillmentAttempts) state.fulfillmentAttempts.push(row);
        return [{ insertId: id }];
      },
    }),
    update: (table: unknown) => ({
      set: (values: any) => ({
        where: async () => {
          const rows = rowsFor(table);
          Object.assign(rows[0], values);
        },
      }),
    }),
  };
  return db;
}

function paidState(category = "Data"): State {
  return {
    orders: [{ id: 7, publicId: "MB-PAID-ORDER", storefrontId: 3, status: "PAID", fulfillmentStatus: "NOT_STARTED", receivingPhone: "+254712345678" }],
    orderItems: [{ id: 8, orderId: 7, categorySnapshot: category, valueSnapshot: "1 GB" }],
    paymentTransactions: [{ id: 9, orderId: 7, state: "SUCCESS", createdAt: new Date() }],
    storefronts: [{ id: 3, slug: "seller-three" }],
    fulfillmentAttempts: [],
  };
}

describe("Phase 8 fulfilment adapters", () => {
  it("declares capabilities and deduplicates mock delivery by attempt key", async () => {
    const provider = new MockFulfillmentProvider();
    const state = paidState();
    const db = fakeDatabase(state);
    const first = await dispatchFulfillmentWithDb(db, "MB-PAID-ORDER", "attempt-key-123456", provider);
    const retry = await dispatchFulfillmentWithDb(db, "MB-PAID-ORDER", "attempt-key-123456", provider);

    expect(provider.capabilities.map(capability => capability.category)).toEqual(["Data", "Minutes", "SMS"]);
    expect(first).toMatchObject({ reused: false, attempt: { status: "DELIVERED", provider: "mock-development", storefrontId: 3 } });
    expect(retry).toMatchObject({ reused: true, attempt: { status: "DELIVERED" } });
    expect(state.fulfillmentAttempts).toHaveLength(1);
    expect(state.orders[0]).toMatchObject({ status: "FULFILLED", fulfillmentStatus: "SUCCESS" });
  });

  it("requires verified payment and rejects unsupported provider capabilities", async () => {
    const unpaid = paidState();
    unpaid.orders[0].status = "AWAITING_PAYMENT";
    await expect(dispatchFulfillmentWithDb(fakeDatabase(unpaid), "MB-PAID-ORDER", "attempt-key-123456", new MockFulfillmentProvider())).rejects.toThrow("verified paid order");

    const provider = new MockFulfillmentProvider();
    const unsupported = paidState("Airtime");
    await expect(dispatchFulfillmentWithDb(fakeDatabase(unsupported), "MB-PAID-ORDER", "attempt-key-123456", provider)).rejects.toBeInstanceOf(UnsupportedFulfillmentCapabilityError);
  });

  it("classifies transient errors as retryable and unknown provider references safely", async () => {
    expect(classifyFulfillmentError(new Error("provider timeout"))).toMatchObject({ status: "PENDING", retryable: true, errorCode: "RETRYABLE_PROVIDER_ERROR" });
    expect(classifyFulfillmentError(new Error("invalid package"))).toMatchObject({ status: "FAILED", retryable: false, errorCode: "PROVIDER_ERROR" });
    const unknown = await new MockFulfillmentProvider().lookup("MOCK-MISSING");
    expect(unknown).toMatchObject({ status: "UNKNOWN", errorCode: "REFERENCE_NOT_FOUND" });
  });
});
