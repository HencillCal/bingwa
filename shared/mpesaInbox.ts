// Phase 49 — M-PESA inbox (executor SMS sync + Rerun + OFFERS reply).
//
// The executor phone reads payment SMS from verified senders and syncs
// them here. An SMS is evidence the seller can read, NOT a verified
// payment: sender IDs can be spoofed and text can be forged, so nothing
// in this file ever marks an order paid. Rerun only links a message to a
// payment the server already verified through its normal payment path
// (a matching receipt code on a stored callback / payment row), or flags
// it for the seller to review by hand. See
// docs/phases/PHASE-49-MPESA-INBOX-EXECUTOR-SETTINGS.md.

export type MpesaSmsKind = "RECEIVED" | "SENT" | "PAID" | "UNKNOWN";

export interface ParsedMpesaSms {
  receiptCode: string | null;
  /** Whole KES only; a fractional amount cannot match an order price, so it stays null. */
  amountKes: number | null;
  /** Canonical +254… payer phone when the text carries one. */
  phone: string | null;
  kind: MpesaSmsKind;
}

const RECEIPT_AT_START = /^\s*([A-Z][A-Z0-9]{9})\b\s+Confirmed\b/i;
const RECEIPT_LABELLED = /\b(?:code|receipt|ref(?:erence)?)[:\s]+([A-Z][A-Z0-9]{9})\b/i;
const AMOUNT_PATTERN = /\b(?:Ksh|KES)\s?([\d,]+(?:\.\d{1,2})?)/i;
const PHONE_PATTERN = /(?:\+?254|0)([17]\d{8})\b/;

export function parseMpesaSms(body: string): ParsedMpesaSms {
  const text = (body ?? "").trim();
  const receiptMatch = text.match(RECEIPT_AT_START) ?? text.match(RECEIPT_LABELLED);
  const receiptCode = receiptMatch ? receiptMatch[1].toUpperCase() : null;

  let amountKes: number | null = null;
  const amountMatch = text.match(AMOUNT_PATTERN);
  if (amountMatch) {
    const numeric = Number(amountMatch[1].replace(/,/g, ""));
    if (Number.isFinite(numeric) && numeric > 0 && Number.isInteger(numeric)) {
      amountKes = numeric;
    }
  }

  const phoneMatch = text.match(PHONE_PATTERN);
  const phone = phoneMatch ? `+254${phoneMatch[1]}` : null;

  const lower = text.toLowerCase();
  let kind: MpesaSmsKind = "UNKNOWN";
  if (/you have received|received ksh|received kes/.test(lower)) kind = "RECEIVED";
  else if (/you have sent|sent to|send money/.test(lower)) kind = "SENT";
  else if (/paid to|you paid|payment of/.test(lower)) kind = "PAID";

  return { receiptCode, amountKes, phone, kind };
}

/** Upper-case, letters/digits only — "BINGWA-PAY" and "Bingwa Pay" are the same sender. */
export function normalizeSenderId(raw: string): string {
  return (raw ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
}

/**
 * Verified Senders filter: true only when the SMS sender matches one of
 * the seller's configured sender IDs (comma-separated). Comparison is on
 * the normalised form, so punctuation/case in either side never matters.
 * An empty filter matches nothing — fail closed.
 */
export function senderMatchesFilter(sender: string, senderFilter: string): boolean {
  const wanted = normalizeSenderId(sender);
  if (!wanted) return false;
  return senderFilter
    .split(",")
    .map(part => normalizeSenderId(part))
    .filter(part => part.length > 0)
    .includes(wanted);
}

/**
 * Canonical string the server hashes for dedupe. A receipt code is the
 * strongest identity (the same payment SMS re-read from the inbox and
 * received live dedupes to one row). Without one, sender + body + the
 * minute it arrived identifies the message; the same text arriving in a
 * different minute is a different message.
 */
export function inboxDedupeKey(input: {
  sender: string;
  body: string;
  receiptCode: string | null;
  receivedAt: Date;
}): string {
  if (input.receiptCode) return `receipt:${input.receiptCode.toUpperCase()}`;
  const body = input.body.trim().replace(/\s+/g, " ");
  const minute = Math.floor(input.receivedAt.getTime() / 60_000);
  return `sms:${normalizeSenderId(input.sender)}:${minute}:${body}`;
}

export type InboxMessageStatus = "NEW" | "MATCHED" | "IGNORED" | "RERUN_QUEUED";

export type InboxRerunDecision =
  | { action: "ALREADY_MATCHED"; matchedOrderId: number | null; note: string }
  | { action: "MATCH_VERIFIED"; matchedOrderId: number; note: string }
  | { action: "FLAG_MANUAL_REVIEW"; matchedOrderId: number; note: string }
  | { action: "FLAG_AMBIGUOUS"; matchedOrderId: null; note: string }
  | { action: "NO_MATCH"; matchedOrderId: null; note: string }
  | { action: "NOT_A_PAYMENT"; matchedOrderId: null; note: string };

/**
 * Pure Rerun decision. `verifiedOrderId` is an order the server already
 * verified as paid with this exact receipt code (stored payment
 * callback / payment row) — linking to it changes no money state.
 * `candidateOrderIds` are waiting orders matching amount + payer phone.
 * A candidate is only ever FLAGGED for manual review: an SMS alone
 * never marks an order paid, because SMS text can be forged. Running
 * Rerun twice is idempotent — a MATCHED message stays MATCHED and a
 * flagged message re-flags the same order.
 */
export function decideInboxRerun(input: {
  status: InboxMessageStatus;
  matchedOrderId: number | null;
  kind: MpesaSmsKind;
  amountKes: number | null;
  phone: string | null;
  verifiedOrderId: number | null;
  candidateOrderIds: number[];
}): InboxRerunDecision {
  if (input.status === "MATCHED") {
    return {
      action: "ALREADY_MATCHED",
      matchedOrderId: input.matchedOrderId,
      note: "Already matched to a verified payment. Nothing changed.",
    };
  }
  if (input.verifiedOrderId !== null) {
    return {
      action: "MATCH_VERIFIED",
      matchedOrderId: input.verifiedOrderId,
      note: "Receipt code matches a payment the server already verified. Linked to that order; no new payment was created.",
    };
  }
  if (input.kind === "SENT" || input.kind === "PAID") {
    return {
      action: "NOT_A_PAYMENT",
      matchedOrderId: null,
      note: "This message is money going out, not a payment received, so there is nothing to match.",
    };
  }
  if (input.amountKes === null || input.phone === null) {
    return {
      action: "NO_MATCH",
      matchedOrderId: null,
      note: "No amount and payer number could be read from this message, so it cannot be matched automatically. Check it by hand.",
    };
  }
  if (input.candidateOrderIds.length === 1) {
    return {
      action: "FLAG_MANUAL_REVIEW",
      matchedOrderId: input.candidateOrderIds[0],
      note: "Amount and payer number match one waiting order. Flagged for your review — an SMS alone never marks an order paid, so confirm the payment yourself before delivering.",
    };
  }
  if (input.candidateOrderIds.length > 1) {
    return {
      action: "FLAG_AMBIGUOUS",
      matchedOrderId: null,
      note: "Amount and payer number match more than one waiting order, so none was picked. Check them by hand.",
    };
  }
  return {
    action: "NO_MATCH",
    matchedOrderId: null,
    note: "No waiting order matches this amount and payer number. The message stays here so you can check it by hand.",
  };
}

/** True when an incoming SMS asks for the price list (the word OFFERS anywhere in it). */
export function isOffersKeyword(body: string): boolean {
  return /\boffers\b/i.test(body ?? "");
}

/** OFFERS replies are rate-limited to one per sender per hour. */
export const OFFERS_REPLY_COOLDOWN_MS = 60 * 60 * 1000;

export function shouldSendOffersReply(lastSentAtMs: number | null, nowMs: number): boolean {
  if (lastSentAtMs === null) return true;
  return nowMs - lastSentAtMs >= OFFERS_REPLY_COOLDOWN_MS;
}

export interface OffersReplyPlan {
  name: string;
  priceKes: number;
}

/**
 * The OFFERS auto-reply text: published plans with prices plus how to
 * pay. Customer copy only — it never names payment plumbing. Capped so
 * a huge catalogue cannot produce an endless SMS.
 */
export function buildOffersReply(input: {
  shopName: string;
  organization?: string | null;
  plans: OffersReplyPlan[];
  tillNumber?: string | null;
  c2bShortcode?: string | null;
  supportPhone?: string | null;
}): string {
  const header = input.organization?.trim()
    ? `${input.organization.trim()} (${input.shopName})`
    : input.shopName;
  const lines: string[] = [`${header} — available offers:`];
  const plans = input.plans.filter(plan => plan.name.trim() && plan.priceKes > 0).slice(0, 20);
  if (plans.length === 0) {
    lines.push("No offers are published right now. Please check again later.");
  } else {
    for (const plan of plans) lines.push(`${plan.name.trim()} — KES ${plan.priceKes}`);
    if (input.plans.length > plans.length) lines.push("…and more in the shop.");
  }
  const payLines: string[] = [];
  if (input.tillNumber?.trim()) payLines.push(`Pay to Till ${input.tillNumber.trim()}`);
  if (input.c2bShortcode?.trim()) payLines.push(`Paybill ${input.c2bShortcode.trim()}`);
  if (payLines.length > 0) lines.push(`${payLines.join(" or ")}. You will pay using Mpesa.`);
  if (input.supportPhone?.trim()) lines.push(`Help: ${input.supportPhone.trim()}`);
  return lines.join("\n").slice(0, 900);
}

/** Mask a stored secret for display: only the last 4 characters ever leave the server. */
export function maskSecret(secret: string): string {
  const trimmed = (secret ?? "").trim();
  if (!trimmed) return "";
  return `••••${trimmed.slice(-4)}`;
}

export function isMaskedSecret(value: string): boolean {
  return value.startsWith("••••");
}

/** Retention cutoff for auto-delete; 0 days means keep forever (null). */
export function retentionCutoff(autoDeleteDays: number, now = new Date()): Date | null {
  if (!Number.isInteger(autoDeleteDays) || autoDeleteDays <= 0) return null;
  return new Date(now.getTime() - autoDeleteDays * 86_400_000);
}

export type CustomerInsight = "NEW" | "REGULAR" | "CHURN_RISK" | "NEVER_BOUGHT";

/**
 * Client-metrics thresholds (Advanced Setup): a customer whose first
 * purchase is within `newClientDays` is NEW; a buyer who has not bought
 * for `churnClientDays` is CHURN_RISK. Pure so the Customers page and
 * tests share one definition.
 */
export function customerInsight(input: {
  totalPurchases: number;
  createdAt: Date | string;
  lastPurchaseAt: Date | string | null;
  newClientDays: number;
  churnClientDays: number;
  now?: Date;
}): CustomerInsight {
  if (input.totalPurchases <= 0) return "NEVER_BOUGHT";
  const nowMs = (input.now ?? new Date()).getTime();
  const lastMs = input.lastPurchaseAt ? new Date(input.lastPurchaseAt).getTime() : NaN;
  if (Number.isFinite(lastMs) && nowMs - lastMs >= input.churnClientDays * 86_400_000) {
    return "CHURN_RISK";
  }
  const createdMs = new Date(input.createdAt).getTime();
  if (Number.isFinite(createdMs) && nowMs - createdMs <= input.newClientDays * 86_400_000) {
    return "NEW";
  }
  return "REGULAR";
}
