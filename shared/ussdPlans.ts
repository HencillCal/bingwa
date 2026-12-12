// Phase 12 — Buying Tokens / Subscriptions (Bingwa Auto APK port).
//
// Pure, database-free rules for the USSD subscription plans. The server is
// the only place that applies them to real money (see server/db.ts); the
// browser only displays the catalogue returned by the server and never
// decides a price, an expiry, or whether a USSD execution may run.
//
// Bingwa earns from these plans and token packs. A token here is one
// USSD execution bought by the seller in a pack; there is no commission
// or separate Billing page.
export type UssdPlanKind = "TIME" | "TOKENS";

export type UssdPlanCode =
  | "DAILY"
  | "WEEKLY"
  | "MONTHLY"
  | "TOKENS_150"
  | "TOKENS_300"
  | "TOKENS_600";

export type UssdPlan = {
  code: UssdPlanCode;
  kind: UssdPlanKind;
  /** Short label shown on the plan card, e.g. "Daily". */
  label: string;
  /** Days of unlimited USSD for TIME plans. */
  durationDays: number | null;
  /** USSD executions granted for TOKENS plans. */
  tokensGranted: number | null;
  amountKes: number;
  /** Whole-KES per-day price shown under TIME plans (rounded down). */
  perDayKes: number | null;
  /** Per-token price in KES, shown under TOKENS plans. */
  perTokenKes: number | null;
  /** "No expiry" for token packs, "1 day" / "7 days" / "30 days" otherwise. */
  validityLabel: string;
  /** Admin-set badge shown on the card, e.g. "Best value" (Phase 43). */
  badge?: string | null;
};

export const USSD_PLANS: readonly UssdPlan[] = [
  { code: "DAILY", kind: "TIME", label: "Daily", durationDays: 1, tokensGranted: null, amountKes: 20, perDayKes: 20, perTokenKes: null, validityLabel: "1 day" },
  { code: "WEEKLY", kind: "TIME", label: "Weekly", durationDays: 7, tokensGranted: null, amountKes: 120, perDayKes: 17, perTokenKes: null, validityLabel: "7 days" },
  { code: "MONTHLY", kind: "TIME", label: "Monthly", durationDays: 30, tokensGranted: null, amountKes: 400, perDayKes: 13, perTokenKes: null, validityLabel: "30 days" },
  { code: "TOKENS_150", kind: "TOKENS", label: "150 Tokens", durationDays: null, tokensGranted: 150, amountKes: 30, perDayKes: null, perTokenKes: 0.2, validityLabel: "No expiry" },
  { code: "TOKENS_300", kind: "TOKENS", label: "300 Tokens", durationDays: null, tokensGranted: 300, amountKes: 50, perDayKes: null, perTokenKes: 0.17, validityLabel: "No expiry" },
  { code: "TOKENS_600", kind: "TOKENS", label: "600 Tokens", durationDays: null, tokensGranted: 600, amountKes: 100, perDayKes: null, perTokenKes: 0.17, validityLabel: "No expiry" },
] as const;

export function isUssdPlanCode(value: unknown): value is UssdPlanCode {
  return typeof value === "string" && USSD_PLANS.some(plan => plan.code === value);
}

/** Server-side price authority: the only lookup a purchase may use. */
export function ussdPlanByCode(code: string | null | undefined): UssdPlan | null {
  if (!code) return null;
  return USSD_PLANS.find(plan => plan.code === code) ?? null;
}

/** The window a TIME purchase activates. A purchase made while a plan is
 * still active extends from that plan's expiry (no day is lost); otherwise
 * it starts now. */
export function computeSubscriptionWindow(plan: UssdPlan, now: Date, currentExpiresAt: Date | null): { startsAt: Date; expiresAt: Date } {
  if (plan.kind !== "TIME" || plan.durationDays === null) {
    throw new Error("computeSubscriptionWindow only applies to time-based plans.");
  }
  const startsAt = currentExpiresAt && currentExpiresAt.getTime() > now.getTime() ? new Date(currentExpiresAt) : new Date(now);
  const expiresAt = new Date(startsAt.getTime() + plan.durationDays * 24 * 60 * 60 * 1000);
  return { startsAt, expiresAt };
}

export type UssdAccessInput = {
  /** Expiry of the currently active time subscription, or null. */
  activeSubscriptionExpiresAt: Date | null;
  /** USSD tokens remaining (token packs never expire). */
  tokenBalance: number;
};

export type UssdAccessReason = "ACTIVE_SUBSCRIPTION" | "TOKENS_AVAILABLE" | "SUBSCRIPTION_REQUIRED";

/** A seller may run USSD while a time plan is active OR while they hold
 * at least one prepaid token. */
export function hasUssdAccess(input: UssdAccessInput, now: Date): boolean {
  return ussdAccessReason(input, now) !== "SUBSCRIPTION_REQUIRED";
}

export function ussdAccessReason(input: UssdAccessInput, now: Date): UssdAccessReason {
  if (input.activeSubscriptionExpiresAt && input.activeSubscriptionExpiresAt.getTime() > now.getTime()) return "ACTIVE_SUBSCRIPTION";
  if (input.tokenBalance > 0) return "TOKENS_AVAILABLE";
  return "SUBSCRIPTION_REQUIRED";
}

/**
 * Phase 28 — tokens a seller can actually spend right now: the stored
 * balance minus the tokens currently held by reservations for claimed
 * but undelivered jobs. Never negative, even if the inputs disagree
 * (a reservation is released, never over-spent).
 */
export function availableTokens(tokenBalance: number, reservedTokens: number): number {
  return Math.max(0, Math.floor(tokenBalance) - Math.max(0, Math.floor(reservedTokens)));
}

/**
 * How many tokens a DELIVERED USSD execution costs. A time subscription
 * covers executions for free; otherwise exactly one token is debited.
 * Never returns a negative debit, and never debits when there is nothing
 * to debit from (that delivery is recorded as unbilled, not blocked —
 * the execution already happened).
 */
export function tokenDebitForDelivery(input: UssdAccessInput, now: Date): { tokensDebited: 0 | 1; balanceAfter: number; chargedVia: "SUBSCRIPTION" | "TOKENS" | "NONE" } {
  if (input.activeSubscriptionExpiresAt && input.activeSubscriptionExpiresAt.getTime() > now.getTime()) {
    return { tokensDebited: 0, balanceAfter: input.tokenBalance, chargedVia: "SUBSCRIPTION" };
  }
  if (input.tokenBalance > 0) {
    return { tokensDebited: 1, balanceAfter: input.tokenBalance - 1, chargedVia: "TOKENS" };
  }
  return { tokensDebited: 0, balanceAfter: input.tokenBalance, chargedVia: "NONE" };
}
