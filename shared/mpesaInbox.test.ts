import { describe, expect, it } from "vitest";
import {
  buildOffersReply,
  customerInsight,
  decideInboxRerun,
  inboxDedupeKey,
  isMaskedSecret,
  isOffersKeyword,
  maskSecret,
  parseMpesaSms,
  retentionCutoff,
  senderMatchesFilter,
  shouldSendOffersReply,
} from "./mpesaInbox";

describe("M-PESA SMS parser (Phase 49)", () => {
  it("parses a received-payment message", () => {
    const parsed = parseMpesaSms(
      "ULB4W5EI31 Confirmed. You have received Ksh20.00 from JOHN DOE 0712345678 on 11/12/26 at 12:34 AM. New M-PESA balance is Ksh1,020.00.",
    );
    expect(parsed.receiptCode).toBe("ULB4W5EI31");
    expect(parsed.amountKes).toBe(20);
    expect(parsed.phone).toBe("+254712345678");
    expect(parsed.kind).toBe("RECEIVED");
  });

  it("parses till-style received text with a 254 number and commas", () => {
    const parsed = parseMpesaSms(
      "QK7X2ABCDE Confirmed. You have received KES 1,500 from 254722000111. Thank you.",
    );
    expect(parsed.receiptCode).toBe("QK7X2ABCDE");
    expect(parsed.amountKes).toBe(1500);
    expect(parsed.phone).toBe("+254722000111");
    expect(parsed.kind).toBe("RECEIVED");
  });

  it("marks money going out as SENT / PAID, never RECEIVED", () => {
    expect(parseMpesaSms("ABC1234567 Confirmed. Ksh50.00 sent to JANE 0722000111.").kind).toBe("SENT");
    expect(parseMpesaSms("ABC1234567 Confirmed. Ksh50.00 paid to SHOP.").kind).toBe("PAID");
  });

  it("returns nulls for text it cannot read, and fractional amounts never match", () => {
    const parsed = parseMpesaSms("Your balance is low. Top up today.");
    expect(parsed.receiptCode).toBeNull();
    expect(parsed.amountKes).toBeNull();
    expect(parsed.phone).toBeNull();
    expect(parsed.kind).toBe("UNKNOWN");
    // Ksh20.50 cannot equal a whole-KES order price, so it must not
    // silently become 20 or 21.
    expect(parseMpesaSms("You have received Ksh20.50 from 0712345678").amountKes).toBeNull();
  });
});

describe("verified senders filter (Phase 49)", () => {
  const filter = "MPESA,SAFARICOM,BINGWA-PAY,334";
  it("accepts the default verified senders, case/punctuation-insensitively", () => {
    expect(senderMatchesFilter("MPESA", filter)).toBe(true);
    expect(senderMatchesFilter("Safaricom", filter)).toBe(true);
    expect(senderMatchesFilter("BINGWA-PAY", filter)).toBe(true);
    expect(senderMatchesFilter("Bingwa Pay", filter)).toBe(true);
    expect(senderMatchesFilter("334", filter)).toBe(true);
  });
  it("rejects everyone else, and an empty filter matches nothing", () => {
    expect(senderMatchesFilter("0712345678", filter)).toBe(false);
    expect(senderMatchesFilter("MPESA-FAKE", filter)).toBe(false);
    expect(senderMatchesFilter("MPESA", "")).toBe(false);
    expect(senderMatchesFilter("", filter)).toBe(false);
  });
});

describe("inbox dedupe key (Phase 49)", () => {
  const at = new Date("2026-12-13T10:00:20Z");
  it("same receipt dedupes across live receiver and missed scan", () => {
    const a = inboxDedupeKey({ sender: "MPESA", body: "ULB4W5EI31 Confirmed. You have received Ksh20.00", receiptCode: "ULB4W5EI31", receivedAt: at });
    const b = inboxDedupeKey({ sender: "MPESA", body: "ULB4W5EI31 Confirmed. You have received Ksh20.00", receiptCode: "ulb4w5ei31", receivedAt: new Date("2026-12-13T18:00:00Z") });
    expect(a).toBe(b);
  });
  it("without a receipt, sender+body+minute identifies the message", () => {
    const a = inboxDedupeKey({ sender: "334", body: "hello  world", receiptCode: null, receivedAt: at });
    const b = inboxDedupeKey({ sender: "334", body: "hello world", receiptCode: null, receivedAt: new Date("2026-12-13T10:00:55Z") });
    const c = inboxDedupeKey({ sender: "334", body: "hello world", receiptCode: null, receivedAt: new Date("2026-12-13T10:02:00Z") });
    expect(a).toBe(b);
    expect(a).not.toBe(c);
  });
});

describe("rerun decision (Phase 49) — never pays from SMS text", () => {
  const base = {
    status: "NEW" as const, matchedOrderId: null, kind: "RECEIVED" as const,
    amountKes: 20, phone: "+254712345678", verifiedOrderId: null, candidateOrderIds: [] as number[],
  };
  it("links only to an already-verified payment by receipt", () => {
    const decision = decideInboxRerun({ ...base, verifiedOrderId: 42, candidateOrderIds: [7] });
    expect(decision.action).toBe("MATCH_VERIFIED");
    expect(decision.matchedOrderId).toBe(42);
  });
  it("a single amount+phone candidate is flagged, not paid", () => {
    const decision = decideInboxRerun({ ...base, candidateOrderIds: [7] });
    expect(decision.action).toBe("FLAG_MANUAL_REVIEW");
    expect(decision.matchedOrderId).toBe(7);
    expect(decision.note).toMatch(/never marks an order paid/);
  });
  it("ambiguous candidates pick none; no candidate stays unmatched", () => {
    expect(decideInboxRerun({ ...base, candidateOrderIds: [7, 8] }).action).toBe("FLAG_AMBIGUOUS");
    expect(decideInboxRerun(base).action).toBe("NO_MATCH");
    expect(decideInboxRerun({ ...base, amountKes: null }).action).toBe("NO_MATCH");
  });
  it("is idempotent: matched stays matched, re-flagging keeps the order", () => {
    const matched = decideInboxRerun({ ...base, status: "MATCHED", matchedOrderId: 42, verifiedOrderId: 42 });
    expect(matched.action).toBe("ALREADY_MATCHED");
    expect(matched.matchedOrderId).toBe(42);
    const reflag = decideInboxRerun({ ...base, status: "RERUN_QUEUED", matchedOrderId: 7, candidateOrderIds: [7] });
    expect(reflag.action).toBe("FLAG_MANUAL_REVIEW");
    expect(reflag.matchedOrderId).toBe(7);
  });
  it("outgoing money is not a payment to match", () => {
    expect(decideInboxRerun({ ...base, kind: "SENT", candidateOrderIds: [7] }).action).toBe("NOT_A_PAYMENT");
  });
});

describe("OFFERS auto-reply (Phase 49)", () => {
  it("detects the keyword and rate-limits to one reply per hour", () => {
    expect(isOffersKeyword("OFFERS")).toBe(true);
    expect(isOffersKeyword("please send offers")).toBe(true);
    expect(isOffersKeyword("offering thanks")).toBe(false);
    const now = 10_000_000_000;
    expect(shouldSendOffersReply(null, now)).toBe(true);
    expect(shouldSendOffersReply(now - 30 * 60_000, now)).toBe(false);
    expect(shouldSendOffersReply(now - 61 * 60_000, now)).toBe(true);
  });
  it("builds a price list with organisation header and payment details", () => {
    const text = buildOffersReply({
      shopName: "Mwangaza Data",
      organization: "Mwangaza Ltd",
      plans: [
        { name: "250MB 24Hrs", priceKes: 20 },
        { name: "1GB 24Hrs", priceKes: 50 },
      ],
      tillNumber: "123456",
      supportPhone: "0712345678",
    });
    expect(text).toContain("Mwangaza Ltd (Mwangaza Data)");
    expect(text).toContain("250MB 24Hrs — KES 20");
    expect(text).toContain("Pay to Till 123456");
    expect(text).toContain("You will pay using Mpesa.");
    expect(text).not.toMatch(/daraja|stk/i);
  });
  it("is honest when nothing is published", () => {
    const text = buildOffersReply({ shopName: "Shop", plans: [] });
    expect(text).toContain("No offers are published right now");
  });
});

describe("secrets, retention, client metrics (Phase 49)", () => {
  it("masks secrets to the last 4 characters", () => {
    expect(maskSecret("eddy-secret-1234")).toBe("••••1234");
    expect(maskSecret("")).toBe("");
    expect(isMaskedSecret("••••1234")).toBe(true);
    expect(isMaskedSecret("eddy-secret-1234")).toBe(false);
  });
  it("retention is off at 0 days", () => {
    const now = new Date("2026-12-13T00:00:00Z");
    expect(retentionCutoff(0, now)).toBeNull();
    expect(retentionCutoff(30, now)?.toISOString()).toBe("2026-11-13T00:00:00.000Z");
  });
  it("buckets customers by the thresholds", () => {
    const now = new Date("2026-12-13T00:00:00Z");
    const base = { newClientDays: 7, churnClientDays: 30, now };
    expect(customerInsight({ ...base, totalPurchases: 0, createdAt: now, lastPurchaseAt: null })).toBe("NEVER_BOUGHT");
    expect(customerInsight({ ...base, totalPurchases: 1, createdAt: "2026-12-12T00:00:00Z", lastPurchaseAt: "2026-12-12T00:00:00Z" })).toBe("NEW");
    expect(customerInsight({ ...base, totalPurchases: 5, createdAt: "2026-01-01T00:00:00Z", lastPurchaseAt: "2026-11-01T00:00:00Z" })).toBe("CHURN_RISK");
    expect(customerInsight({ ...base, totalPurchases: 5, createdAt: "2026-01-01T00:00:00Z", lastPurchaseAt: "2026-12-10T00:00:00Z" })).toBe("REGULAR");
  });
});
