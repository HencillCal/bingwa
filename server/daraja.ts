export type DarajaConfig = {
  environment: "sandbox" | "production";
  consumerKey: string;
  consumerSecret: string;
  shortcode: string;
  /** Buy Goods Till that receives the money (PartyB). Null when no Till is linked. */
  tillNumber: string | null;
  passkey: string;
  callbackUrl: string;
  transactionType: "CustomerPayBillOnline" | "CustomerBuyGoodsOnline";
};

export type DarajaStkResponse = {
  MerchantRequestID?: string;
  CheckoutRequestID?: string;
  ResponseCode?: string;
  ResponseDescription?: string;
  CustomerMessage?: string;
};

export type DarajaCallback = {
  checkoutRequestId: string;
  merchantRequestId: string | null;
  resultCode: number;
  resultDescription: string;
  receipt: string | null;
  amountKes: number | null;
  phone: string | null;
};

const sandboxBaseUrl = "https://sandbox.safaricom.co.ke";
const productionBaseUrl = "https://api.safaricom.co.ke";

export function getDarajaConfig(env: NodeJS.ProcessEnv = process.env): DarajaConfig | null {
  const environment = env.MPESA_ENVIRONMENT === "production" ? "production" : "sandbox";
  const consumerKey = env.MPESA_CONSUMER_KEY?.trim() || "";
  const consumerSecret = env.MPESA_CONSUMER_SECRET?.trim() || "";
  const shortcode = env.MPESA_SHORTCODE?.trim() || "";
  const passkey = env.MPESA_PASSKEY?.trim() || "";
  const callbackUrl = env.MPESA_CALLBACK_URL?.trim() || "";
  if (!consumerKey || !consumerSecret || !shortcode || !passkey || !callbackUrl) return null;
  // Till number is optional. A present-but-malformed value (not 5–10
  // digits) is ignored rather than failing all of Daraja: the shortcode
  // alone is still a valid PayBill configuration, and a typo in the Till
  // must never silently route money to the wrong number.
  const rawTill = env.MPESA_TILL_NUMBER?.trim() || "";
  const tillNumber = /^\d{5,10}$/.test(rawTill) ? rawTill : null;
  // An explicit MPESA_TRANSACTION_TYPE wins. Otherwise a linked Till (or
  // production) defaults to Buy Goods; a lone shortcode in sandbox stays
  // PayBill, as before.
  const explicitType = env.MPESA_TRANSACTION_TYPE?.trim();
  const transactionType = explicitType === "CustomerBuyGoodsOnline" || explicitType === "CustomerPayBillOnline"
    ? explicitType
    : tillNumber || environment === "production" ? "CustomerBuyGoodsOnline" : "CustomerPayBillOnline";
  return {
    environment,
    consumerKey,
    consumerSecret,
    shortcode,
    tillNumber,
    passkey,
    callbackUrl,
    transactionType,
  };
}

export function isDarajaSandboxReady(env: NodeJS.ProcessEnv = process.env) {
  const config = getDarajaConfig(env);
  return Boolean(config && config.environment === "sandbox");
}

function baseUrl(config: DarajaConfig) {
  return config.environment === "sandbox" ? sandboxBaseUrl : productionBaseUrl;
}

function timestamp(date = new Date()) {
  const parts = [date.getFullYear(), date.getMonth() + 1, date.getDate(), date.getHours(), date.getMinutes(), date.getSeconds()];
  return parts.map((part, index) => index === 0 ? String(part) : String(part).padStart(2, "0")).join("");
}

export function buildStkPassword(shortcode: string, passkey: string, at = new Date()) {
  return Buffer.from(`${shortcode}${passkey}${timestamp(at)}`).toString("base64");
}

/**
 * Phase 29 — the M-Pesa AccountReference for a shop order. Daraja
 * allows at most 12 characters; the 23-character public order id
 * (MB- + 20 hex chars) risked prompt failures (ResultCode 1025), so
 * the STK reference is the short stable `MB<orderId>` form instead
 * (e.g. MB90001). Callbacks and reconciliation match by
 * checkoutRequestId, never by this reference, so nothing else depends
 * on its value.
 */
export function buildStkReference(orderId: number): string {
  return `MB${Math.trunc(orderId)}`;
}

/** Daraja's documented maximum length for AccountReference. */
export const MAX_STK_REFERENCE_LENGTH = 12;

export function buildStkPayload(input: {
  config: DarajaConfig;
  amountKes: number;
  payingPhone: string;
  reference: string;
  at?: Date;
}) {
  if (input.reference.length > MAX_STK_REFERENCE_LENGTH) {
    throw new Error(`STK AccountReference must be at most ${MAX_STK_REFERENCE_LENGTH} characters (got ${input.reference.length}).`);
  }
  const at = input.at ?? new Date();
  const requestTimestamp = timestamp(at);
  // Daraja rejects a leading "+" on the MSISDN (production returns
  // 400.002.02 "Bad Request - Invalid PhoneNumber"). The canonical
  // phone in Bingwa is "+254…", so send the digits-only form here;
  // the callback still verifies against the stored "+254…" phone.
  const msisdn = input.payingPhone.replace(/^\+/, "");
  return {
    BusinessShortCode: input.config.shortcode,
    Password: buildStkPassword(input.config.shortcode, input.config.passkey, at),
    Timestamp: requestTimestamp,
    TransactionType: input.config.transactionType,
    Amount: input.amountKes,
    PartyA: msisdn,
    // PartyB is the Till that receives the money when one is linked;
    // otherwise the shortcode itself. The STK password is always built
    // from the Store / Head Office shortcode, never from the Till.
    PartyB: input.config.tillNumber ?? input.config.shortcode,
    PhoneNumber: msisdn,
    CallBackURL: input.config.callbackUrl,
    AccountReference: input.reference,
    TransactionDesc: `Bingwa ${input.reference}`,
  };
}

async function requestJson(fetchImpl: typeof fetch, url: string, init: RequestInit) {
  const response = await fetchImpl(url, init);
  const body = await response.text();
  let parsed: unknown = {};
  try { parsed = body ? JSON.parse(body) : {}; } catch { parsed = {}; }
  if (!response.ok) throw new Error(`Daraja request failed with HTTP ${response.status}.`);
  return parsed as Record<string, unknown>;
}

export async function getDarajaAccessToken(config: DarajaConfig, fetchImpl: typeof fetch = fetch) {
  const basic = Buffer.from(`${config.consumerKey}:${config.consumerSecret}`).toString("base64");
  const body = await requestJson(fetchImpl, `${baseUrl(config)}/oauth/v1/generate?grant_type=client_credentials`, {
    method: "GET",
    headers: { Authorization: `Basic ${basic}` },
  });
  const token = typeof body.access_token === "string" ? body.access_token : "";
  if (!token) throw new Error("Daraja OAuth did not return an access token.");
  return token;
}

export type DarajaStkQueryResult = {
  resultCode: number;
  resultDescription: string;
  checkoutRequestId: string | null;
  merchantRequestId: string | null;
  receipt: string | null;
  amountKes: number | null;
  phone: string | null;
};

/** User cancelled the STK prompt on their phone (Daraja ResultCode 1032). */
export function classifyDarajaResultCode(resultCode: number): "SUCCESS" | "CANCELLED" | "FAILED" {
  if (resultCode === 0) return "SUCCESS";
  if (resultCode === 1032) return "CANCELLED";
  return "FAILED";
}

function callbackMetadataItems(metadata: unknown): Array<{ Name?: unknown; Value?: unknown }> {
  const asList = (value: unknown): Array<{ Name?: unknown; Value?: unknown }> =>
    Array.isArray(value) ? (value.filter(item => item && typeof item === "object") as Array<{ Name?: unknown; Value?: unknown }>) : [];
  // Real Daraja replies nest the items: CallbackMetadata: { Item: [...] }.
  // The old code only accepted a bare array, so every real callback parsed
  // with no receipt, no amount and no phone — and every real payment failed
  // verification. Accept both shapes.
  if (Array.isArray(metadata)) return asList(metadata);
  if (metadata && typeof metadata === "object") return asList((metadata as { Item?: unknown }).Item);
  return [];
}

function callbackMetadataValue(metadata: unknown, name: string): unknown {
  return callbackMetadataItems(metadata).find(item => item.Name === name)?.Value;
}

export function parseDarajaStkQueryResponse(payload: unknown): DarajaStkQueryResult | null {
  if (!payload || typeof payload !== "object") return null;
  const body = payload as Record<string, unknown>;
  const rawCode = body.ResultCode;
  const resultCode = typeof rawCode === "number" ? rawCode : Number(rawCode);
  if (!Number.isFinite(resultCode)) return null;
  const checkoutRequestId = typeof body.CheckoutRequestID === "string" ? body.CheckoutRequestID : null;
  if (!checkoutRequestId) return null;
  const metadata = body.CallbackMetadata;
  const receipt = callbackMetadataValue(metadata, "MpesaReceiptNumber");
  const amount = callbackMetadataValue(metadata, "Amount");
  const phone = callbackMetadataValue(metadata, "PhoneNumber");
  return {
    resultCode,
    resultDescription: typeof body.ResultDesc === "string" ? body.ResultDesc : typeof body.ResponseDescription === "string" ? body.ResponseDescription : "Daraja STK query response received.",
    checkoutRequestId,
    merchantRequestId: typeof body.MerchantRequestID === "string" ? body.MerchantRequestID : null,
    receipt: typeof receipt === "string" ? receipt : null,
    amountKes: typeof amount === "number" ? amount : null,
    phone: typeof phone === "number" ? String(phone) : typeof phone === "string" ? phone : null,
  };
}

export async function queryDarajaStkPush(input: {
  config: DarajaConfig;
  checkoutRequestId: string;
  fetchImpl?: typeof fetch;
  at?: Date;
}) {
  const fetchImpl = input.fetchImpl ?? fetch;
  const at = input.at ?? new Date();
  const token = await getDarajaAccessToken(input.config, fetchImpl);
  const body = await requestJson(fetchImpl, `${baseUrl(input.config)}/mpesa/stkpushquery/v1/query`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      BusinessShortCode: input.config.shortcode,
      Password: buildStkPassword(input.config.shortcode, input.config.passkey, at),
      Timestamp: timestamp(at),
      CheckoutRequestID: input.checkoutRequestId,
    }),
  });
  const parsed = parseDarajaStkQueryResponse(body);
  if (!parsed) throw new Error("Daraja STK query did not return a result.");
  return parsed;
}

export async function initiateDarajaStkPush(input: {
  config: DarajaConfig;
  amountKes: number;
  payingPhone: string;
  reference: string;
  fetchImpl?: typeof fetch;
  at?: Date;
}) {
  const fetchImpl = input.fetchImpl ?? fetch;
  const token = await getDarajaAccessToken(input.config, fetchImpl);
  const body = await requestJson(fetchImpl, `${baseUrl(input.config)}/mpesa/stkpush/v1/processrequest`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(buildStkPayload(input)),
  });
  return {
    merchantRequestId: typeof body.MerchantRequestID === "string" ? body.MerchantRequestID : null,
    checkoutRequestId: typeof body.CheckoutRequestID === "string" ? body.CheckoutRequestID : null,
    responseCode: typeof body.ResponseCode === "string" ? body.ResponseCode : null,
    responseDescription: typeof body.ResponseDescription === "string" ? body.ResponseDescription : null,
    customerMessage: typeof body.CustomerMessage === "string" ? body.CustomerMessage : null,
  };
}

export type DarajaC2bCallback = {
  transactionType: string | null;
  transId: string;
  transTime: string | null;
  transAmount: number;
  businessShortCode: string;
  billRefNumber: string | null;
  invoiceNumber: string | null;
  msisdn: string;
  raw: string;
};

export function parseDarajaC2bCallback(payload: unknown): DarajaC2bCallback | null {
  if (!payload || typeof payload !== "object") return null;
  const body = payload as Record<string, unknown>;
  const transId = typeof body.TransID === "string" ? body.TransID.trim() : "";
  const rawAmount = Number(body.TransAmount);
  const msisdn = typeof body.MSISDN === "string" ? body.MSISDN.trim() : "";
  const shortCode = typeof body.BusinessShortCode === "string" || typeof body.BusinessShortCode === "number" ? String(body.BusinessShortCode).trim() : "";
  if (!transId || !Number.isFinite(rawAmount) || rawAmount <= 0 || !msisdn || !shortCode) return null;
  return {
    transactionType: typeof body.TransactionType === "string" ? body.TransactionType : null,
    transId,
    transTime: typeof body.TransTime === "string" ? body.TransTime : null,
    transAmount: Math.trunc(rawAmount),
    businessShortCode: shortCode,
    billRefNumber: typeof body.BillRefNumber === "string" && body.BillRefNumber.trim() ? body.BillRefNumber.trim() : null,
    invoiceNumber: typeof body.InvoiceNumber === "string" && body.InvoiceNumber.trim() ? body.InvoiceNumber.trim() : null,
    msisdn,
    raw: JSON.stringify(body),
  };
}

export async function registerDarajaC2bUrls(input: {
  config: DarajaConfig;
  confirmationUrl: string;
  validationUrl: string;
  fetchImpl?: typeof fetch;
}) {
  const fetchImpl = input.fetchImpl ?? fetch;
  const token = await getDarajaAccessToken(input.config, fetchImpl);
  const body = await requestJson(fetchImpl, `${baseUrl(input.config)}/mpesa/c2b/v1/registerurl`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      ShortCode: input.config.shortcode,
      ResponseType: "Completed",
      ConfirmationURL: input.confirmationUrl,
      ValidationURL: input.validationUrl,
    }),
  });
  return {
    responseCode: typeof body.ResponseCode === "string" ? body.ResponseCode : null,
    responseDescription: typeof body.ResponseDescription === "string" ? body.ResponseDescription : null,
    originatorConversationId: typeof body.OriginatorCoversationID === "string" ? body.OriginatorCoversationID : null,
  };
}

export function parseDarajaCallback(payload: unknown): DarajaCallback | null {
  if (!payload || typeof payload !== "object") return null;
  const callback = (payload as { Body?: { stkCallback?: Record<string, unknown> } }).Body?.stkCallback;
  if (!callback || typeof callback.CheckoutRequestID !== "string") return null;
  const metadata = callback.CallbackMetadata;
  const value = (name: string) => callbackMetadataValue(metadata, name);
  const rawCode = callback.ResultCode;
  const resultCode = typeof rawCode === "number" ? rawCode : Number(rawCode);
  if (!Number.isFinite(resultCode)) return null;
  return {
    checkoutRequestId: callback.CheckoutRequestID,
    merchantRequestId: typeof callback.MerchantRequestID === "string" ? callback.MerchantRequestID : null,
    resultCode,
    resultDescription: typeof callback.ResultDesc === "string" ? callback.ResultDesc : "Daraja callback received.",
    receipt: typeof value("MpesaReceiptNumber") === "string" ? value("MpesaReceiptNumber") as string : null,
    amountKes: typeof value("Amount") === "number" ? value("Amount") as number : null,
    phone: typeof value("PhoneNumber") === "number" ? String(value("PhoneNumber")) : typeof value("PhoneNumber") === "string" ? value("PhoneNumber") as string : null,
  };
}
