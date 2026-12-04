import { describe, expect, it } from "vitest";
import {
  computeSubscriptionWindow,
  hasUssdAccess,
  tokenDebitForDelivery,
  USSD_PLANS,
  ussdAccessReason,
  ussdPlanByCode,
} from "./ussdPlans";

const now = new Date("2026-12-03T10:00:00Z");

describe("USSD plan catalogue (server price authority)", () => {
  it("lists the six APK plans with the exact prices", () => {
    expect(USSD_PLANS).toHaveLength(6);
    expect(ussdPlanByCode("DAILY")).toMatchObject({ kind: "TIME", durationDays: 1, amountKes: 20, perDayKes: 20 });
    expect(ussdPlanByCode("WEEKLY")).toMatchObject({ kind: "TIME", durationDays: 7, amountKes: 120, perDayKes: 17 });
    expect(ussdPlanByCode("MONTHLY")).toMatchObject({ kind: "TIME", durationDays: 30, amountKes: 400, perDayKes: 13 });
    expect(ussdPlanByCode("TOKENS_150")).toMatchObject({ kind: "TOKENS", tokensGranted: 150, amountKes: 30, perTokenKes: 0.2 });
    expect(ussdPlanByCode("TOKENS_300")).toMatchObject({ kind: "TOKENS", tokensGranted: 300, amountKes: 50 });
    expect(ussdPlanByCode("TOKENS_600")).toMatchObject({ kind: "TOKENS", tokensGranted: 600, amountKes: 100 });
  });

  it("rejects unknown or client-invented plan codes", () => {
    expect(ussdPlanByCode("DAILY_PLUS")).toBeNull();
    expect(ussdPlanByCode("TOKENS_999")).toBeNull();
    expect(ussdPlanByCode("")).toBeNull();
    expect(ussdPlanByCode(null)).toBeNull();
    // A browser-sent price is never part of the lookup: the plan object
    // carries the only amount the server may charge.
    expect(ussdPlanByCode("DAILY")?.amountKes).toBe(20);
  });

  it("starts a fresh time plan now and expires after its duration", () => {
    const window = computeSubscriptionWindow(ussdPlanByCode("WEEKLY")!, now, null);
    expect(window.startsAt).toEqual(now);
    expect(window.expiresAt).toEqual(new Date("2026-12-10T10:00:00Z"));
  });

  it("extends from the current expiry when a plan is still active", () => {
    const currentExpiry = new Date("2026-12-05T10:00:00Z");
    const window = computeSubscriptionWindow(ussdPlanByCode("DAILY")!, now, currentExpiry);
    expect(window.startsAt).toEqual(currentExpiry);
    expect(window.expiresAt).toEqual(new Date("2026-12-06T10:00:00Z"));
  });

  it("starts now again when the previous plan already expired", () => {
    const expired = new Date("2026-12-01T10:00:00Z");
    const window = computeSubscriptionWindow(ussdPlanByCode("MONTHLY")!, now, expired);
    expect(window.startsAt).toEqual(now);
    expect(window.expiresAt).toEqual(new Date("2027-01-02T10:00:00Z"));
  });

  it("refuses to compute a window for token packs", () => {
    expect(() => computeSubscriptionWindow(ussdPlanByCode("TOKENS_150")!, now, null)).toThrow("time-based");
  });
});

describe("USSD access gating", () => {
  it("allows access with an active time subscription", () => {
    const input = { activeSubscriptionExpiresAt: new Date("2026-12-04T10:00:00Z"), tokenBalance: 0 };
    expect(hasUssdAccess(input, now)).toBe(true);
    expect(ussdAccessReason(input, now)).toBe("ACTIVE_SUBSCRIPTION");
  });

  it("allows access with tokens even when no subscription is active", () => {
    const input = { activeSubscriptionExpiresAt: null, tokenBalance: 3 };
    expect(hasUssdAccess(input, now)).toBe(true);
    expect(ussdAccessReason(input, now)).toBe("TOKENS_AVAILABLE");
  });

  it("blocks access when the subscription expired and no tokens remain", () => {
    const input = { activeSubscriptionExpiresAt: new Date("2026-12-03T09:59:59Z"), tokenBalance: 0 };
    expect(hasUssdAccess(input, now)).toBe(false);
    expect(ussdAccessReason(input, now)).toBe("SUBSCRIPTION_REQUIRED");
  });

  it("treats a subscription expiring exactly now as expired", () => {
    const input = { activeSubscriptionExpiresAt: new Date(now), tokenBalance: 0 };
    expect(hasUssdAccess(input, now)).toBe(false);
  });
});

describe("token debit on delivery", () => {
  it("debits 0 tokens while a time subscription is active", () => {
    expect(tokenDebitForDelivery({ activeSubscriptionExpiresAt: new Date("2026-12-10T00:00:00Z"), tokenBalance: 5 }, now))
      .toEqual({ tokensDebited: 0, balanceAfter: 5, chargedVia: "SUBSCRIPTION" });
  });

  it("debits exactly 1 token per delivery without a subscription", () => {
    expect(tokenDebitForDelivery({ activeSubscriptionExpiresAt: null, tokenBalance: 5 }, now))
      .toEqual({ tokensDebited: 1, balanceAfter: 4, chargedVia: "TOKENS" });
  });

  it("never debits below zero", () => {
    expect(tokenDebitForDelivery({ activeSubscriptionExpiresAt: null, tokenBalance: 0 }, now))
      .toEqual({ tokensDebited: 0, balanceAfter: 0, chargedVia: "NONE" });
  });

  it("debits a token when the subscription expired before delivery", () => {
    expect(tokenDebitForDelivery({ activeSubscriptionExpiresAt: new Date("2026-12-01T00:00:00Z"), tokenBalance: 2 }, now))
      .toEqual({ tokensDebited: 1, balanceAfter: 1, chargedVia: "TOKENS" });
  });
});
