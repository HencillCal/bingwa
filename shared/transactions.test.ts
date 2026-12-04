import { describe, expect, it } from "vitest";
import {
  last7NairobiDays,
  matchesTransactionSearch,
  nairobiDayKey,
  nairobiDayStart,
  transactionStatusGroup,
  transactionTimeWindow,
} from "./transactions";

describe("transaction status mapping (Phase 15)", () => {
  it("covers every order status in exactly one group", () => {
    const all = [
      "CREATED", "AWAITING_PAYMENT", "PAID", "FULFILLMENT_QUEUED", "FULFILLMENT_PROCESSING",
      "FULFILLED", "FAILED", "CANCELLED", "REFUND_PENDING", "REFUNDED", "MANUAL_REVIEW",
    ];
    const groups = all.map(status => transactionStatusGroup(status));
    expect(groups).not.toContain(null);
    expect(groups.filter(group => group === "PROCESSING")).toHaveLength(3);
    expect(groups.filter(group => group === "SUCCESSFUL")).toHaveLength(4);
    expect(groups.filter(group => group === "FAILED")).toHaveLength(4);
  });

  it("maps the documented groups", () => {
    expect(transactionStatusGroup("CREATED")).toBe("PROCESSING");
    expect(transactionStatusGroup("AWAITING_PAYMENT")).toBe("PROCESSING");
    expect(transactionStatusGroup("MANUAL_REVIEW")).toBe("PROCESSING");
    expect(transactionStatusGroup("PAID")).toBe("SUCCESSFUL");
    expect(transactionStatusGroup("FULFILLED")).toBe("SUCCESSFUL");
    expect(transactionStatusGroup("FAILED")).toBe("FAILED");
    expect(transactionStatusGroup("CANCELLED")).toBe("FAILED");
    expect(transactionStatusGroup("REFUNDED")).toBe("FAILED");
    expect(transactionStatusGroup("REFUND_PENDING")).toBe("FAILED");
  });

  it("returns null for an unknown status instead of silently counting it", () => {
    expect(transactionStatusGroup("BOGUS")).toBeNull();
  });
});

describe("Nairobi time windows (Phase 15)", () => {
  // Friday 2026-12-04 10:00 EAT = 07:00 UTC. Nairobi is UTC+3, no DST.
  const now = new Date("2026-12-04T07:00:00.000Z");

  it("starts days at Nairobi local midnight (21:00 UTC the day before)", () => {
    expect(nairobiDayStart(now).toISOString()).toBe("2026-12-03T21:00:00.000Z");
    expect(nairobiDayKey(now)).toBe("2026-12-04");
    // 20:59 UTC on 3 Dec is still 23:59 EAT on 3 Dec.
    expect(nairobiDayKey(new Date("2026-12-03T20:59:00.000Z"))).toBe("2026-12-03");
  });

  it("TODAY is one Nairobi day, YESTERDAY the day before, LAST_7_DAYS seven days", () => {
    const today = transactionTimeWindow("TODAY", now);
    expect(today.from?.toISOString()).toBe("2026-12-03T21:00:00.000Z");
    expect(today.to?.toISOString()).toBe("2026-12-04T21:00:00.000Z");
    const yesterday = transactionTimeWindow("YESTERDAY", now);
    expect(yesterday.from?.toISOString()).toBe("2026-12-02T21:00:00.000Z");
    expect(yesterday.to?.toISOString()).toBe("2026-12-03T21:00:00.000Z");
    const last7 = transactionTimeWindow("LAST_7_DAYS", now);
    expect(last7.from?.toISOString()).toBe("2026-11-27T21:00:00.000Z");
    expect(last7.to?.toISOString()).toBe("2026-12-04T21:00:00.000Z");
    expect(transactionTimeWindow("ALL_TIME", now)).toEqual({ from: null, to: null });
  });

  it("an order at 23:30 EAT belongs to its own day, not the UTC day", () => {
    // 23:30 EAT on 3 Dec = 20:30 UTC on 3 Dec; 00:30 EAT on 4 Dec = 21:30 UTC on 3 Dec.
    const late = new Date("2026-12-03T20:30:00.000Z");
    const early = new Date("2026-12-03T21:30:00.000Z");
    const yesterday = transactionTimeWindow("YESTERDAY", now);
    const today = transactionTimeWindow("TODAY", now);
    expect(late.getTime()).toBeGreaterThanOrEqual(yesterday.from!.getTime());
    expect(late.getTime()).toBeLessThan(yesterday.to!.getTime());
    expect(early.getTime()).toBeGreaterThanOrEqual(today.from!.getTime());
    expect(early.getTime()).toBeLessThan(today.to!.getTime());
  });

  it("last7NairobiDays returns 7 days ending today, oldest first", () => {
    const days = last7NairobiDays(now);
    expect(days).toHaveLength(7);
    expect(days[0]?.date).toBe("2026-11-28");
    expect(days[6]?.date).toBe("2026-12-04");
    expect(days[6]?.label).toBe("Fri 4 Dec");
    expect(days[0]?.label).toBe("Sat 28 Nov");
  });
});

describe("transaction search matching (Phase 15)", () => {
  const order = { payingPhone: "+254712345678", receivingPhone: "+254722000000", totalKes: 120 };
  const items = [{ productNameSnapshot: "1GB Daily Bundle" }];

  it("matches customer name case-insensitively", () => {
    expect(matchesTransactionSearch(order, items, "Wanjiru Mwangi", "wanj")).toBe(true);
    expect(matchesTransactionSearch(order, items, "Wanjiru Mwangi", "kamau")).toBe(false);
    expect(matchesTransactionSearch(order, items, null, "wanj")).toBe(false);
  });

  it("matches phones in any form, including a local-form query", () => {
    expect(matchesTransactionSearch(order, items, null, "0712")).toBe(true);
    expect(matchesTransactionSearch(order, items, null, "+254712345678")).toBe(true);
    expect(matchesTransactionSearch(order, items, null, "254722")).toBe(true);
    expect(matchesTransactionSearch(order, items, null, "722 000")).toBe(true);
    expect(matchesTransactionSearch(order, items, null, "0799")).toBe(false);
  });

  it("matches the offer name and the amount", () => {
    expect(matchesTransactionSearch(order, items, null, "daily bundle")).toBe(true);
    expect(matchesTransactionSearch(order, items, null, "1GB")).toBe(true);
    expect(matchesTransactionSearch(order, items, null, "120")).toBe(true);
    expect(matchesTransactionSearch(order, items, null, "999")).toBe(false);
  });

  it("an empty query matches everything", () => {
    expect(matchesTransactionSearch(order, items, null, "   ")).toBe(true);
  });
});
