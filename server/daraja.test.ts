import { describe, expect, it } from "vitest";
import { applyDarajaCallbackWithDb, markStaleDarajaPaymentsWithDb } from "./db";
import { buildStkPayload, buildStkReference, classifyDarajaResultCode, getDarajaAccessToken, getDarajaConfig, initiateDarajaStkPush, parseDarajaCallback, parseDarajaStkQueryResponse, queryDarajaStkPush } from "./daraja";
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
    const config = { environment: "sandbox" as const, consumerKey: "key", consumerSecret: "secret", shortcode: "174379", tillNumber: null, passkey: "pass", callbackUrl: "https://example.test/api/daraja/callback", transactionType: "CustomerPayBillOnline" as const };
    const payload = buildStkPayload({ config, amountKes: 99, payingPhone: "+254712345678", reference: "MB-ORDER", at: new Date("2026-01-02T03:04:05Z") });
    // Daraja wants the MSISDN without the leading "+": production
    // rejects "+254…" with 400.002.02 "Invalid PhoneNumber".
    expect(payload).toMatchObject({ BusinessShortCode: "174379", Amount: 99, PartyA: "254712345678", PhoneNumber: "254712345678", AccountReference: "MB-ORDER", TransactionType: "CustomerPayBillOnline" });
    expect(payload.Password).not.toContain("pass");
  });

  it("builds a short STK reference from the order id (Phase 29)", () => {
    // Daraja allows at most 12 characters for AccountReference; the
    // 23-character public order id risked prompt failures (1025).
    expect(buildStkReference(90001)).toBe("MB90001");
    expect(buildStkReference(7)).toBe("MB7");
    expect(buildStkReference(90001).length).toBeLessThanOrEqual(12);
    const config = { environment: "sandbox" as const, consumerKey: "key", consumerSecret: "secret", shortcode: "174379", tillNumber: null, passkey: "pass", callbackUrl: "https://example.test/api/daraja/callback", transactionType: "CustomerPayBillOnline" as const };
    const payload = buildStkPayload({ config, amountKes: 20, payingPhone: "+254712345678", reference: buildStkReference(90001), at: new Date("2026-01-02T03:04:05Z") });
    expect(payload.AccountReference).toBe("MB90001");
    expect(payload.TransactionDesc).toBe("Bingwa MB90001");
  });

  it("refuses an STK reference longer than Daraja's 12-character maximum", () => {
    const config = { environment: "sandbox" as const, consumerKey: "key", consumerSecret: "secret", shortcode: "174379", tillNumber: null, passkey: "pass", callbackUrl: "https://example.test/api/daraja/callback", transactionType: "CustomerPayBillOnline" as const };
    expect(() => buildStkPayload({ config, amountKes: 20, payingPhone: "+254712345678", reference: "MB-3A638D4A6A7443748786" })).toThrow(/at most 12/);
    expect(() => buildStkPayload({ config, amountKes: 20, payingPhone: "+254712345678", reference: "MB1234567890" })).not.toThrow();
  });

  it("performs sandbox OAuth and STK requests through an injected fetch", async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const responses = [
      new Response(JSON.stringify({ access_token: "sandbox-token" }), { status: 200 }),
      new Response(JSON.stringify({ access_token: "sandbox-token" }), { status: 200 }),
      new Response(JSON.stringify({ MerchantRequestID: "merchant-1", CheckoutRequestID: "checkout-1", ResponseCode: "0", CustomerMessage: "Success. Request accepted for processing" }), { status: 200 }),
    ];
    const fetchImpl = (async (url: string | URL, init?: RequestInit) => { calls.push({ url: String(url), init }); return responses.shift()!; }) as typeof fetch;
    const config = { environment: "sandbox" as const, consumerKey: "key", consumerSecret: "secret", shortcode: "174379", tillNumber: null, passkey: "pass", callbackUrl: "https://example.test/api/daraja/callback", transactionType: "CustomerPayBillOnline" as const };
    expect(await getDarajaAccessToken(config, fetchImpl)).toBe("sandbox-token");
    const result = await initiateDarajaStkPush({ config, amountKes: 99, payingPhone: "+254712345678", reference: "MB-ORDER", fetchImpl });
    expect(result).toMatchObject({ checkoutRequestId: "checkout-1", responseCode: "0" });
    expect(calls[0].url).toContain("sandbox.safaricom.co.ke/oauth");
    expect(calls[2].url).toContain("sandbox.safaricom.co.ke/mpesa/stkpush");
  });

  it("parses success, failure, and malformed callbacks safely", () => {
    // Real Daraja nests metadata as { Item: [...] } — the shape a live
    // payment actually arrives in. A bare array is also accepted.
    const success = parseDarajaCallback({ Body: { stkCallback: { MerchantRequestID: "m", CheckoutRequestID: "c", ResultCode: 0, ResultDesc: "Success", CallbackMetadata: { Item: [{ Name: "MpesaReceiptNumber", Value: "ABC123" }, { Name: "Amount", Value: 99 }, { Name: "PhoneNumber", Value: 254712345678 }] } } } });
    expect(success).toMatchObject({ checkoutRequestId: "c", resultCode: 0, receipt: "ABC123", amountKes: 99 });
    const legacy = parseDarajaCallback({ Body: { stkCallback: { MerchantRequestID: "m", CheckoutRequestID: "c", ResultCode: 0, ResultDesc: "Success", CallbackMetadata: [{ Name: "MpesaReceiptNumber", Value: "ABC123" }, { Name: "Amount", Value: 99 }, { Name: "PhoneNumber", Value: 254712345678 }] } } });
    expect(legacy).toMatchObject({ receipt: "ABC123", amountKes: 99 });
    expect(parseDarajaCallback({ nope: true })).toBeNull();
  });

  it("re-parses a stored raw callback identically (Phase 28)", () => {
    // The callback route stores the raw body before parsing, so a
    // mis-parsed callback can always be re-examined. What is stored
    // must parse back to exactly the fields the live callback carried
    // — this is the round-trip the 2026-12-10 failure could not do,
    // because callbacks were parsed and discarded.
    const rawBody = { Body: { stkCallback: { MerchantRequestID: "m-1", CheckoutRequestID: "ws_CO_10122026154212939769365617", ResultCode: 0, ResultDesc: "The service request is processed successfully.", CallbackMetadata: { Item: [{ Name: "MpesaReceiptNumber", Value: "QK7X1ABC23" }, { Name: "Amount", Value: 30 }, { Name: "PhoneNumber", Value: 254769365617 }] } } } };
    const stored = JSON.stringify(rawBody);
    const first = parseDarajaCallback(rawBody);
    const reparsed = parseDarajaCallback(JSON.parse(stored));
    expect(reparsed).toEqual(first);
    expect(reparsed).toMatchObject({
      checkoutRequestId: "ws_CO_10122026154212939769365617",
      merchantRequestId: "m-1",
      resultCode: 0,
      receipt: "QK7X1ABC23",
      amountKes: 30,
      phone: "254769365617",
    });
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

describe("Daraja Till linking (Phase 27)", () => {
  const baseEnv = {
    MPESA_CONSUMER_KEY: "key",
    MPESA_CONSUMER_SECRET: "secret",
    MPESA_SHORTCODE: "123456",
    MPESA_PASSKEY: "pass",
    MPESA_CALLBACK_URL: "https://example.test/api/daraja/callback",
  };

  it("sends the STK push to the Till and defaults to Buy Goods in production", () => {
    const config = getDarajaConfig({ ...baseEnv, MPESA_ENVIRONMENT: "production", MPESA_TILL_NUMBER: "654321" })!;
    expect(config.tillNumber).toBe("654321");
    expect(config.transactionType).toBe("CustomerBuyGoodsOnline");
    const at = new Date("2026-01-02T03:04:05Z");
    const payload = buildStkPayload({ config, amountKes: 50, payingPhone: "+254712345678", reference: "MB-TILL", at });
    expect(payload).toMatchObject({ BusinessShortCode: "123456", PartyB: "654321", TransactionType: "CustomerBuyGoodsOnline" });
    // The STK password is built from the Store / Head Office shortcode,
    // never from the Till. The timestamp is built from local clock parts,
    // so derive the expectation from the same date instead of hardcoding
    // UTC parts (the test runs in EAT as well as UTC).
    const pad = (n: number) => String(n).padStart(2, "0");
    const expectedTs = `${at.getFullYear()}${pad(at.getMonth() + 1)}${pad(at.getDate())}${pad(at.getHours())}${pad(at.getMinutes())}${pad(at.getSeconds())}`;
    expect(payload.Timestamp).toBe(expectedTs);
    expect(payload.Password).toBe(Buffer.from(`123456pass${expectedTs}`).toString("base64"));
  });

  it("falls back to the shortcode as PartyB and PayBill in sandbox with no Till", () => {
    const config = getDarajaConfig({ ...baseEnv, MPESA_ENVIRONMENT: "sandbox" })!;
    expect(config.tillNumber).toBeNull();
    expect(config.transactionType).toBe("CustomerPayBillOnline");
    const payload = buildStkPayload({ config, amountKes: 50, payingPhone: "+254712345678", reference: "MB-NOTILL" });
    expect(payload).toMatchObject({ BusinessShortCode: "123456", PartyB: "123456", TransactionType: "CustomerPayBillOnline" });
  });

  it("ignores a malformed Till number instead of routing money to it", () => {
    const config = getDarajaConfig({ ...baseEnv, MPESA_ENVIRONMENT: "sandbox", MPESA_TILL_NUMBER: "till-abc" })!;
    expect(config.tillNumber).toBeNull();
    expect(buildStkPayload({ config, amountKes: 50, payingPhone: "+254712345678", reference: "MB-BADTILL" }).PartyB).toBe("123456");
  });

  it("lets an explicit transaction type override the default in both directions", () => {
    const tillBuyGoods = getDarajaConfig({ ...baseEnv, MPESA_ENVIRONMENT: "production", MPESA_TILL_NUMBER: "654321", MPESA_TRANSACTION_TYPE: "CustomerPayBillOnline" })!;
    expect(tillBuyGoods.transactionType).toBe("CustomerPayBillOnline");
    const noTillPayBill = getDarajaConfig({ ...baseEnv, MPESA_ENVIRONMENT: "sandbox", MPESA_TRANSACTION_TYPE: "CustomerBuyGoodsOnline" })!;
    expect(noTillPayBill.transactionType).toBe("CustomerBuyGoodsOnline");
  });

  it("classifies STK result codes", () => {
    expect(classifyDarajaResultCode(0)).toBe("SUCCESS");
    expect(classifyDarajaResultCode(1032)).toBe("CANCELLED");
    expect(classifyDarajaResultCode(1037)).toBe("FAILED");
    expect(classifyDarajaResultCode(1)).toBe("FAILED");
  });

  it("queries an STK push and parses success and cancelled outcomes", async () => {
    const calls: string[] = [];
    const responses = [
      new Response(JSON.stringify({ access_token: "tok" }), { status: 200 }),
      new Response(JSON.stringify({ ResponseCode: "0", ResponseDescription: "The service request has been accepted successfully", MerchantRequestID: "m-q", CheckoutRequestID: "c-q", ResultCode: 0, ResultDesc: "The service request is processed successfully.", CallbackMetadata: { Item: [{ Name: "MpesaReceiptNumber", Value: "RCPT1" }, { Name: "Amount", Value: 50 }, { Name: "PhoneNumber", Value: 254712345678 }] } }), { status: 200 }),
      new Response(JSON.stringify({ access_token: "tok" }), { status: 200 }),
      new Response(JSON.stringify({ ResponseCode: "0", ResponseDescription: "Accepted", MerchantRequestID: "m-q2", CheckoutRequestID: "c-q2", ResultCode: 1032, ResultDesc: "Request cancelled by user", CallbackMetadata: { Item: [] } }), { status: 200 }),
    ];
    const fetchImpl = (async (url: string | URL) => { calls.push(String(url)); return responses.shift()!; }) as typeof fetch;
    const config = getDarajaConfig({ ...baseEnv, MPESA_ENVIRONMENT: "sandbox", MPESA_TILL_NUMBER: "654321" })!;
    const success = await queryDarajaStkPush({ config, checkoutRequestId: "c-q", fetchImpl });
    expect(success).toMatchObject({ resultCode: 0, checkoutRequestId: "c-q", receipt: "RCPT1", amountKes: 50, phone: "254712345678" });
    expect(calls[1]).toContain("sandbox.safaricom.co.ke/mpesa/stkpushquery/v1/query");
    const cancelled = await queryDarajaStkPush({ config, checkoutRequestId: "c-q2", fetchImpl });
    expect(cancelled).toMatchObject({ resultCode: 1032, receipt: null, amountKes: null });
    expect(parseDarajaStkQueryResponse({ nope: true })).toBeNull();
    expect(parseDarajaStkQueryResponse({ CheckoutRequestID: "c", ResultCode: "bad" })).toBeNull();
  });
});
