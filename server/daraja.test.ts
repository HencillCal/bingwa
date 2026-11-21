import { describe, expect, it } from "vitest";
import { applyDarajaCallbackWithDb, markStaleDarajaPaymentsWithDb } from "./db";
import { buildStkPayload, getDarajaAccessToken, initiateDarajaStkPush, parseDarajaCallback } from "./daraja";
import { orders, paymentTransactions } from "../drizzle/schema";

function fakeDb(state: { payment: any; order: any }) {
  const db: any = {
    select: () => {
      let table: unknown;
      const builder: any = {
        from: (source: unknown) => { table = source; return builder; },
        where: () => builder,
        limit: () => Promise.resolve(table === paymentTransactions ? [state.payment] : table === orders ? [state.order] : []),
        then: (resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) => Promise.resolve(table === paymentTransactions ? [state.payment] : table === orders ? [state.order] : []).then(resolve, reject),
      };
      return builder;
    },
    transaction: async (callback: (tx: any) => Promise<unknown>) => callback(db),
    update: (table: unknown) => ({
      set: (values: any) => ({
        where: async () => {
          if (table === paymentTransactions) state.payment = { ...state.payment, ...values, state: values.state ?? state.payment.state };
          if (table === orders) state.order = { ...state.order, ...values };
        },
      }),
    }),
  };
  return db;
}

describe("Daraja sandbox adapter", () => {
  it("builds an STK payload without exposing credentials", () => {
    const config = { environment: "sandbox" as const, consumerKey: "key", consumerSecret: "secret", shortcode: "174379", passkey: "pass", callbackUrl: "https://example.test/api/daraja/callback", transactionType: "CustomerPayBillOnline" as const };
    const payload = buildStkPayload({ config, amountKes: 99, payingPhone: "+254712345678", reference: "MB-ORDER", at: new Date("2026-01-02T03:04:05Z") });
    expect(payload).toMatchObject({ BusinessShortCode: "174379", Amount: 99, PhoneNumber: "+254712345678", AccountReference: "MB-ORDER", TransactionType: "CustomerPayBillOnline" });
    expect(payload.Password).not.toContain("pass");
  });

  it("performs sandbox OAuth and STK requests through an injected fetch", async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const responses = [
      new Response(JSON.stringify({ access_token: "sandbox-token" }), { status: 200 }),
      new Response(JSON.stringify({ access_token: "sandbox-token" }), { status: 200 }),
      new Response(JSON.stringify({ MerchantRequestID: "merchant-1", CheckoutRequestID: "checkout-1", ResponseCode: "0", CustomerMessage: "Success. Request accepted for processing" }), { status: 200 }),
    ];
    const fetchImpl = (async (url: string | URL, init?: RequestInit) => { calls.push({ url: String(url), init }); return responses.shift()!; }) as typeof fetch;
    const config = { environment: "sandbox" as const, consumerKey: "key", consumerSecret: "secret", shortcode: "174379", passkey: "pass", callbackUrl: "https://example.test/api/daraja/callback", transactionType: "CustomerPayBillOnline" as const };
    expect(await getDarajaAccessToken(config, fetchImpl)).toBe("sandbox-token");
    const result = await initiateDarajaStkPush({ config, amountKes: 99, payingPhone: "+254712345678", reference: "MB-ORDER", fetchImpl });
    expect(result).toMatchObject({ checkoutRequestId: "checkout-1", responseCode: "0" });
    expect(calls[0].url).toContain("sandbox.safaricom.co.ke/oauth");
    expect(calls[2].url).toContain("sandbox.safaricom.co.ke/mpesa/stkpush");
  });

  it("parses success, failure, and malformed callbacks safely", () => {
    const success = parseDarajaCallback({ Body: { stkCallback: { MerchantRequestID: "m", CheckoutRequestID: "c", ResultCode: 0, ResultDesc: "Success", CallbackMetadata: [{ Name: "MpesaReceiptNumber", Value: "ABC123" }, { Name: "Amount", Value: 99 }, { Name: "PhoneNumber", Value: 254712345678 }] } } });
    expect(success).toMatchObject({ checkoutRequestId: "c", resultCode: 0, receipt: "ABC123", amountKes: 99 });
    expect(parseDarajaCallback({ nope: true })).toBeNull();
  });

  it("transitions a payment once and treats a duplicate callback as a no-op", async () => {
    const state = { payment: { id: 3, orderId: 8, checkoutRequestId: "checkout-1", state: "PENDING", merchantRequestId: "m" }, order: { id: 8, status: "AWAITING_PAYMENT", totalKes: 99, payingPhone: "+254712345678" } };
    const db = fakeDb(state);
    const callback = { checkoutRequestId: "checkout-1", merchantRequestId: "m", resultCode: 0, resultDescription: "Success", receipt: "ABC123", amountKes: 99, phone: "+254712345678" };
    expect(await applyDarajaCallbackWithDb(db, callback)).toMatchObject({ status: "SUCCESS" });
    expect(state.payment.state).toBe("SUCCESS");
    expect(state.order.status).toBe("PAID");
    expect(await applyDarajaCallbackWithDb(db, callback)).toMatchObject({ status: "DUPLICATE" });
  });

  it("does not mark an incomplete success callback as paid", async () => {
    const state = { payment: { id: 4, orderId: 9, checkoutRequestId: "checkout-2", state: "PENDING" }, order: { id: 9, status: "AWAITING_PAYMENT" } };
    const db = fakeDb(state);
    const result = await applyDarajaCallbackWithDb(db, { checkoutRequestId: "checkout-2", merchantRequestId: null, resultCode: 0, resultDescription: "Accepted", receipt: null, amountKes: null, phone: null });
    expect(result.status).toBe("RECONCILIATION_REQUIRED");
    expect(state.payment.state).toBe("RECONCILIATION_REQUIRED");
    expect(state.order.status).toBe("MANUAL_REVIEW");
  });

  it("moves stale pending payments to unknown and manual review", async () => {
    const now = new Date("2026-01-01T00:20:00Z");
    const state = { payment: { id: 5, orderId: 10, checkoutRequestId: "checkout-3", state: "PENDING", updatedAt: new Date("2026-01-01T00:00:00Z") }, order: { id: 10, status: "AWAITING_PAYMENT" } };
    const db = fakeDb(state);
    expect(await markStaleDarajaPaymentsWithDb(db, 10, now)).toEqual({ updated: 1 });
    expect(state.payment.state).toBe("UNKNOWN");
    expect(state.order.status).toBe("MANUAL_REVIEW");
  });
});
