import { describe, expect, it } from "vitest";
import { catalogueProducts, orderItems, orders, paymentTransactions, sellerOffers, storefronts } from "../drizzle/schema";
import { createCustomerOrderWithDb } from "./db";

type State = {
  storefronts: any[];
  preferredStorefrontId?: number;
  orders: any[];
  orderItems: any[];
  paymentTransactions: any[];
  offers: any[];
};

function fakeDatabase(state: State) {
  let nextId = 1;
  const rowsFor = (table: unknown) => table === storefronts ? (state.preferredStorefrontId ? state.storefronts.filter(row => row.id === state.preferredStorefrontId) : state.storefronts) : table === orders ? state.orders : table === orderItems ? state.orderItems : table === paymentTransactions ? state.paymentTransactions : table === sellerOffers ? state.offers : [];
  const db: any = {
    transaction: async (callback: (tx: any) => Promise<unknown>) => callback(db),
    select: () => {
      let table: unknown;
      const builder: any = {
        from: (source: unknown) => { table = source; return builder; },
        innerJoin: () => builder,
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
        if (table === orders) state.orders.push(row);
        if (table === orderItems) state.orderItems.push(row);
        if (table === paymentTransactions) state.paymentTransactions.push(row);
        return [{ insertId: id }];
      },
    }),
  };
  return db;
}

describe("real checkout transaction boundary", () => {
  it("creates authoritative snapshots and reuses the original order for matching retries", async () => {
    const state: State = {
      storefronts: [{ id: 1, slug: "samirdatasolutions", status: "open" }],
      orders: [],
      orderItems: [],
      paymentTransactions: [],
      offers: [{ offer: { id: 7, storefrontId: 1, productId: 11, priceKes: 99, available: true }, product: { id: 11, ownerStorefrontId: 1, active: true, name: "Daily 1 GB", category: "Data", value: "1 GB", validity: "24 hours" } }],
    };
    const db = fakeDatabase(state);
    const input = { storefrontSlug: "samirdatasolutions", offerId: 7, quantity: 2, payingPhone: "0712 345 678", receivingPhone: "0798 765 432", idempotencyKey: "checkout-key-123456" };

    const first = await createCustomerOrderWithDb(db, input);
    const retry = await createCustomerOrderWithDb(db, input);

    expect(first).toMatchObject({ totalKes: 198, status: "AWAITING_PAYMENT", fulfillmentStatus: "NOT_STARTED", reused: false });
    expect(first?.payment).toMatchObject({ state: "INITIATED", amountKes: 198 });
    expect(first?.items?.[0]).toMatchObject({ productName: "Daily 1 GB", unitPriceKes: 99, quantity: 2 });
    expect(retry).toMatchObject({ reference: first?.reference, reused: true });
    expect(state.orders).toHaveLength(1);
    expect(state.paymentTransactions).toHaveLength(1);
  });

  it("rejects a matching idempotency key from another storefront and invalid phones", async () => {
    const state: State = {
      storefronts: [{ id: 1, slug: "samirdatasolutions", status: "open" }, { id: 2, slug: "otherstore", status: "open" }],
      preferredStorefrontId: 1,
      orders: [],
      orderItems: [],
      paymentTransactions: [],
      offers: [{ offer: { id: 7, storefrontId: 1, productId: 11, priceKes: 99, available: true }, product: { id: 11, ownerStorefrontId: 1, active: true, name: "Daily 1 GB", category: "Data", value: "1 GB", validity: "24 hours" } }],
    };
    const db = fakeDatabase(state);
    const input = { storefrontSlug: "samirdatasolutions", offerId: 7, quantity: 1, payingPhone: "0712345678", receivingPhone: "0712345678", idempotencyKey: "checkout-key-654321" };
    await createCustomerOrderWithDb(db, input);
    state.preferredStorefrontId = 2;
    await expect(createCustomerOrderWithDb(db, { ...input, storefrontSlug: "otherstore" })).rejects.toThrow("Idempotency key already used");
    await expect(createCustomerOrderWithDb(db, { ...input, idempotencyKey: "checkout-key-654322", payingPhone: "0201234567" })).rejects.toThrow("valid Kenyan");
  });
});
