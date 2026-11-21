export type DarajaConfig = {
  environment: "sandbox" | "production";
  consumerKey: string;
  consumerSecret: string;
  shortcode: string;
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
  return {
    environment,
    consumerKey,
    consumerSecret,
    shortcode,
    passkey,
    callbackUrl,
    transactionType: env.MPESA_TRANSACTION_TYPE === "CustomerBuyGoodsOnline" ? "CustomerBuyGoodsOnline" : "CustomerPayBillOnline",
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

export function buildStkPayload(input: {
  config: DarajaConfig;
  amountKes: number;
  payingPhone: string;
  reference: string;
  at?: Date;
}) {
  const at = input.at ?? new Date();
  const requestTimestamp = timestamp(at);
  return {
    BusinessShortCode: input.config.shortcode,
    Password: buildStkPassword(input.config.shortcode, input.config.passkey, at),
    Timestamp: requestTimestamp,
    TransactionType: input.config.transactionType,
    Amount: input.amountKes,
    PartyA: input.payingPhone,
    PartyB: input.config.shortcode,
    PhoneNumber: input.payingPhone,
    CallBackURL: input.config.callbackUrl,
    AccountReference: input.reference,
    TransactionDesc: `Bingwa order ${input.reference}`,
  };
}

async function requestJson(fetchImpl: typeof fetch, url: string, init: RequestInit) {
  const response = await fetchImpl(url, init);
  const body = await response.text();
  let parsed: unknown = {};
  try { parsed = body ? JSON.parse(body) : {}; } catch { parsed = {}; }
  if (!response.ok) throw new Error(`Daraja sandbox request failed with HTTP ${response.status}.`);
  return parsed as Record<string, unknown>;
}

export async function getDarajaAccessToken(config: DarajaConfig, fetchImpl: typeof fetch = fetch) {
  if (config.environment !== "sandbox") throw new Error("Production Daraja is disabled in Phase 7.");
  const basic = Buffer.from(`${config.consumerKey}:${config.consumerSecret}`).toString("base64");
  const body = await requestJson(fetchImpl, `${baseUrl(config)}/oauth/v1/generate?grant_type=client_credentials`, {
    method: "GET",
    headers: { Authorization: `Basic ${basic}` },
  });
  const token = typeof body.access_token === "string" ? body.access_token : "";
  if (!token) throw new Error("Daraja sandbox OAuth did not return an access token.");
  return token;
}

export async function initiateDarajaStkPush(input: {
  config: DarajaConfig;
  amountKes: number;
  payingPhone: string;
  reference: string;
  fetchImpl?: typeof fetch;
  at?: Date;
}) {
  if (input.config.environment !== "sandbox") throw new Error("Production Daraja is disabled in Phase 7.");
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
  if (input.config.environment !== "sandbox") throw new Error("Production Daraja is disabled until payments are authorized.");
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
  const metadata = Array.isArray(callback.CallbackMetadata) ? callback.CallbackMetadata : [];
  const items = metadata.filter(item => item && typeof item === "object") as Array<{ Name?: unknown; Value?: unknown }>;
  const value = (name: string) => items.find(item => item.Name === name)?.Value;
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
