import { randomUUID } from "node:crypto";
import type { LedgerDirection, LedgerEntryInput, LedgerPostingInput } from "./accounting";

export type BillingMode = "REVENUE_SHARE" | "TOKENS";

export type AccountingRules = {
  revenueShareBps: number;
  tokenPriceKes: number;
  tokensPerOrder: number;
};

/**
 * Approved Phase 10 rules (2026-11-18): 5% of the selling price or prepaid
 * token credit, weekly statements, no platform-held customer money.
 * The token price is provisional and stored in accountingSettings so it can be
 * corrected without a code change.
 */
export const DEFAULT_ACCOUNTING_RULES: AccountingRules = Object.freeze({
  revenueShareBps: 500,
  tokenPriceKes: 5,
  tokensPerOrder: 1,
});

export const COMMISSION_REVENUE_ACCOUNT = "REVENUE.COMMISSION";
export const TOKEN_REVENUE_ACCOUNT = "REVENUE.TOKENS";
export const CASH_RECEIPTS_ACCOUNT = "CASH.RECEIPTS";
export const sellerReceivableAccount = (storefrontId: number) => `AR.SELLER.${storefrontId}`;
export const tokenCreditAccount = (storefrontId: number) => `LIABILITY.TOKENS.${storefrontId}`;

const DAY_MS = 86_400_000;
const NAIROBI_OFFSET_MS = 180 * 60_000;

export type BillingAccount = { storefrontId: number; mode: BillingMode; creditBalanceKes: number };
export type ChargeKind = "COMMISSION" | "TOKEN_USAGE";
export type SettlementStatus = "ISSUED" | "PAID" | "VOID";

export type ChargeRecord = {
  orderPublicId: string;
  kind: ChargeKind;
  amountKes: number;
  ledgerPublicId: string;
  createdAt: Date;
};

export type SettlementRecord = {
  publicId: string;
  storefrontId: number;
  periodStart: string;
  periodEnd: string;
  status: SettlementStatus;
  commissionKes: number;
  tokenUsageKes: number;
  tokenCreditKes: number;
  amountDueKes: number;
  orderCount: number;
  issuedAt: Date;
  paidAt: Date | null;
};

export type SettlementLineRecord = {
  settlementId: number;
  orderPublicId: string | null;
  kind: ChargeKind | "TOKEN_TOPUP" | "ADJUSTMENT";
  amountKes: number;
  ledgerPublicId: string | null;
};

export type PostingRecord = {
  publicId: string;
  storefrontId: number | null;
  createdAt: Date;
  entries: LedgerEntryInput[];
};

export type NewSettlement = {
  settlement: Omit<SettlementRecord, "issuedAt" | "paidAt">;
  lines: Omit<SettlementLineRecord, "settlementId">[];
};

export type NewAuditEvent = {
  actorUserId: number;
  action: string;
  targetType: string;
  targetReference: string;
  storefrontId: number | null;
  detail: string | null;
};

export interface BillingStore {
  getRules(): Promise<AccountingRules>;
  getAccount(storefrontId: number): Promise<BillingAccount>;
  saveAccount(account: BillingAccount): Promise<void>;
  createPosting(input: LedgerPostingInput): Promise<{ publicId: string; replayed: boolean; createdAt: Date }>;
  findPosting(sourceType: string, sourceReference: string): Promise<PostingRecord | null>;
  listCharges(storefrontId: number, from: Date, to: Date): Promise<ChargeRecord[]>;
  settledLedgerIds(storefrontId: number): Promise<string[]>;
  createSettlement(input: NewSettlement): Promise<SettlementRecord>;
  findSettlementByPeriod(storefrontId: number, periodStart: string): Promise<SettlementRecord | null>;
  getSettlement(publicId: string): Promise<{ settlement: SettlementRecord; lines: SettlementLineRecord[] } | null>;
  listSettlements(storefrontId: number): Promise<SettlementRecord[]>;
  markSettlementPaid(publicId: string, paidByUserId: number, paidAt: Date): Promise<SettlementRecord>;
  recordAudit(event: NewAuditEvent): Promise<void>;
  listAllAccounts(): Promise<BillingAccount[]>;
  listAllCharges(): Promise<ChargeRecord[]>;
  listAllSettlements(): Promise<{ settlement: SettlementRecord; lines: SettlementLineRecord[] }[]>;
  ledgerBalance(accountCode: string): Promise<number>;
}

function assertSafePositiveInteger(value: number, code: string) {
  if (!Number.isSafeInteger(value) || value <= 0) throw new Error(code);
}

export function validateRules(rules: AccountingRules) {
  if (!Number.isSafeInteger(rules.revenueShareBps) || rules.revenueShareBps < 0 || rules.revenueShareBps > 10_000) throw new Error("ACCOUNTING_REVENUE_SHARE_INVALID");
  assertSafePositiveInteger(rules.tokenPriceKes, "ACCOUNTING_TOKEN_PRICE_INVALID");
  assertSafePositiveInteger(rules.tokensPerOrder, "ACCOUNTING_TOKENS_PER_ORDER_INVALID");
  return rules;
}

export function computeCommissionKes(sellingPriceKes: number, basisPoints: number) {
  assertSafePositiveInteger(sellingPriceKes, "COMMISSION_PRICE_INVALID");
  if (!Number.isSafeInteger(basisPoints) || basisPoints < 0 || basisPoints > 10_000) throw new Error("ACCOUNTING_REVENUE_SHARE_INVALID");
  const commission = Math.floor((sellingPriceKes * basisPoints) / 10_000);
  if (!Number.isSafeInteger(commission)) throw new Error("COMMISSION_OUT_OF_RANGE");
  return commission;
}

export function tokenUsageKes(rules: AccountingRules) {
  const amount = rules.tokenPriceKes * rules.tokensPerOrder;
  if (!Number.isSafeInteger(amount) || amount <= 0) throw new Error("TOKEN_USAGE_OUT_OF_RANGE");
  return amount;
}

function isoDate(date: Date) {
  return date.toISOString().slice(0, 10);
}

/** Weekly statements close on Nairobi (EAT, UTC+3, no DST) Monday–Sunday weeks. */
export function weeklyPeriod(instant: Date) {
  if (!Number.isFinite(instant.getTime())) throw new Error("SETTLEMENT_PERIOD_INVALID");
  const shifted = new Date(instant.getTime() + NAIROBI_OFFSET_MS);
  const daysSinceMonday = (shifted.getUTCDay() + 6) % 7;
  const startUtc = Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate() - daysSinceMonday);
  const start = new Date(startUtc);
  return { periodStart: isoDate(start), periodEnd: isoDate(new Date(startUtc + 6 * DAY_MS)) };
}

export function periodBounds(periodStart: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(periodStart)) throw new Error("SETTLEMENT_PERIOD_INVALID");
  const localMidnightUtc = Date.parse(`${periodStart}T00:00:00.000Z`);
  if (!Number.isFinite(localMidnightUtc)) throw new Error("SETTLEMENT_PERIOD_INVALID");
  const from = new Date(localMidnightUtc - NAIROBI_OFFSET_MS);
  return { from, to: new Date(from.getTime() + 7 * DAY_MS) };
}

export function orderCharge(input: { mode: BillingMode; sellingPriceKes: number; rules: AccountingRules }): { kind: ChargeKind; amountKes: number } | null {
  validateRules(input.rules);
  if (input.mode === "REVENUE_SHARE") {
    const amountKes = computeCommissionKes(input.sellingPriceKes, input.rules.revenueShareBps);
    return amountKes > 0 ? { kind: "COMMISSION", amountKes } : null;
  }
  if (input.mode === "TOKENS") return { kind: "TOKEN_USAGE", amountKes: tokenUsageKes(input.rules) };
  throw new Error("BILLING_MODE_INVALID");
}

export function buildOrderChargePosting(input: { orderPublicId: string; storefrontId: number; charge: { kind: ChargeKind; amountKes: number } }): LedgerPostingInput {
  const receivable = sellerReceivableAccount(input.storefrontId);
  const entries: LedgerEntryInput[] = input.charge.kind === "COMMISSION"
    ? [
      { accountCode: receivable, direction: "DEBIT", amountKes: input.charge.amountKes },
      { accountCode: COMMISSION_REVENUE_ACCOUNT, direction: "CREDIT", amountKes: input.charge.amountKes },
    ]
    : [
      { accountCode: tokenCreditAccount(input.storefrontId), direction: "DEBIT", amountKes: input.charge.amountKes },
      { accountCode: TOKEN_REVENUE_ACCOUNT, direction: "CREDIT", amountKes: input.charge.amountKes },
    ];
  return {
    idempotencyKey: `order-charge:${input.orderPublicId}`,
    storefrontId: input.storefrontId,
    sourceType: "order-charge",
    sourceReference: input.orderPublicId,
    memo: `${input.charge.kind === "COMMISSION" ? "Commission" : "Token usage"} for order ${input.orderPublicId}`,
    entries,
  };
}

export function reverseEntries(entries: readonly LedgerEntryInput[]): LedgerEntryInput[] {
  return entries.map(entry => ({ accountCode: entry.accountCode, amountKes: entry.amountKes, direction: (entry.direction === "DEBIT" ? "CREDIT" : "DEBIT") as LedgerDirection }));
}

export function buildReversalPosting(input: { orderPublicId: string; storefrontId: number; entries: readonly LedgerEntryInput[]; reason: string }): LedgerPostingInput {
  if (!input.reason.trim()) throw new Error("REVERSAL_REASON_REQUIRED");
  return {
    idempotencyKey: `order-charge-reversal:${input.orderPublicId}`,
    storefrontId: input.storefrontId,
    sourceType: "order-charge-reversal",
    sourceReference: input.orderPublicId,
    memo: `Reversal for order ${input.orderPublicId}: ${input.reason.trim().slice(0, 160)}`,
    entries: reverseEntries(input.entries),
  };
}

export function buildTokenTopUpPosting(input: { storefrontId: number; amountKes: number; reference: string }): LedgerPostingInput {
  assertSafePositiveInteger(input.amountKes, "TOKEN_TOP_UP_AMOUNT_INVALID");
  if (!input.reference.trim()) throw new Error("TOKEN_TOP_UP_REFERENCE_REQUIRED");
  return {
    idempotencyKey: `token-top-up:${input.reference.trim()}`,
    storefrontId: input.storefrontId,
    sourceType: "token-top-up",
    sourceReference: input.reference.trim(),
    memo: `Token credit top-up KES ${input.amountKes}`,
    entries: [
      { accountCode: CASH_RECEIPTS_ACCOUNT, direction: "DEBIT", amountKes: input.amountKes },
      { accountCode: tokenCreditAccount(input.storefrontId), direction: "CREDIT", amountKes: input.amountKes },
    ],
  };
}

export function buildSettlementIssuePosting(input: { settlementPublicId: string; storefrontId: number; tokenCreditKes: number }): LedgerPostingInput {
  assertSafePositiveInteger(input.tokenCreditKes, "SETTLEMENT_TOKEN_CREDIT_INVALID");
  return {
    idempotencyKey: `settlement-issue:${input.settlementPublicId}`,
    storefrontId: input.storefrontId,
    sourceType: "settlement-issue",
    sourceReference: input.settlementPublicId,
    memo: `Token credit billed on statement ${input.settlementPublicId}`,
    entries: [
      { accountCode: sellerReceivableAccount(input.storefrontId), direction: "DEBIT", amountKes: input.tokenCreditKes },
      { accountCode: tokenCreditAccount(input.storefrontId), direction: "CREDIT", amountKes: input.tokenCreditKes },
    ],
  };
}

export function buildSettlementPaymentPosting(input: { settlementPublicId: string; storefrontId: number; amountKes: number }): LedgerPostingInput {
  assertSafePositiveInteger(input.amountKes, "SETTLEMENT_PAYMENT_AMOUNT_INVALID");
  return {
    idempotencyKey: `settlement-payment:${input.settlementPublicId}`,
    storefrontId: input.storefrontId,
    sourceType: "settlement-payment",
    sourceReference: input.settlementPublicId,
    memo: `Statement ${input.settlementPublicId} settled`,
    entries: [
      { accountCode: CASH_RECEIPTS_ACCOUNT, direction: "DEBIT", amountKes: input.amountKes },
      { accountCode: sellerReceivableAccount(input.storefrontId), direction: "CREDIT", amountKes: input.amountKes },
    ],
  };
}

export function summariseCharges(charges: readonly ChargeRecord[]) {
  let commissionKes = 0;
  let tokenUsageKes = 0;
  const orders = new Set<string>();
  for (const charge of charges) {
    assertSafePositiveInteger(charge.amountKes, "SETTLEMENT_CHARGE_AMOUNT_INVALID");
    if (charge.kind === "COMMISSION") commissionKes += charge.amountKes;
    else if (charge.kind === "TOKEN_USAGE") tokenUsageKes += charge.amountKes;
    else throw new Error("SETTLEMENT_CHARGE_KIND_INVALID");
    orders.add(charge.orderPublicId);
  }
  if (!Number.isSafeInteger(commissionKes) || !Number.isSafeInteger(tokenUsageKes)) throw new Error("SETTLEMENT_TOTAL_OUT_OF_RANGE");
  return { commissionKes, tokenUsageKes, orderCount: orders.size };
}

export function settlementTotal(input: { commissionKes: number; tokenCreditKes: number }) {
  const total = input.commissionKes + input.tokenCreditKes;
  if (!Number.isSafeInteger(total) || total < 0) throw new Error("SETTLEMENT_TOTAL_OUT_OF_RANGE");
  return total;
}

export type ReconciliationMismatch = { code: string; reference: string; detail: string };

export function reconcileBilling(input: {
  accounts: BillingAccount[];
  charges: ChargeRecord[];
  settlements: { settlement: SettlementRecord; lines: SettlementLineRecord[] }[];
  tokenLedgerBalances: Map<number, number>;
}): ReconciliationMismatch[] {
  const mismatches: ReconciliationMismatch[] = [];
  const seen = new Set<string>();
  for (const charge of input.charges) {
    const key = `${charge.orderPublicId}:${charge.kind}`;
    if (seen.has(key)) mismatches.push({ code: "DUPLICATE_CHARGE", reference: charge.orderPublicId, detail: `More than one ${charge.kind} charge posted for the order.` });
    seen.add(key);
  }
  const chargeIds = new Set(input.charges.map(charge => charge.ledgerPublicId));
  for (const { settlement, lines } of input.settlements) {
    if (settlement.status === "VOID") continue;
    const totals = { COMMISSION: 0, TOKEN_USAGE: 0, TOKEN_TOPUP: 0, ADJUSTMENT: 0 };
    for (const line of lines) totals[line.kind] += line.amountKes;
    if (totals.COMMISSION !== settlement.commissionKes || totals.TOKEN_USAGE !== settlement.tokenUsageKes || totals.TOKEN_TOPUP !== settlement.tokenCreditKes) {
      mismatches.push({ code: "SETTLEMENT_TOTAL_MISMATCH", reference: settlement.publicId, detail: `Lines total commission ${totals.COMMISSION}, usage ${totals.TOKEN_USAGE}, credit ${totals.TOKEN_TOPUP}; statement says ${settlement.commissionKes}, ${settlement.tokenUsageKes}, ${settlement.tokenCreditKes}.` });
    } else if (settlement.commissionKes + settlement.tokenCreditKes + totals.ADJUSTMENT !== settlement.amountDueKes) {
      mismatches.push({ code: "SETTLEMENT_TOTAL_MISMATCH", reference: settlement.publicId, detail: `Billable lines total ${settlement.commissionKes + settlement.tokenCreditKes + totals.ADJUSTMENT} but statement says ${settlement.amountDueKes}.` });
    }
    for (const line of lines) {
      if (!line.ledgerPublicId) continue;
      if ((line.kind === "COMMISSION" || line.kind === "TOKEN_USAGE") && !chargeIds.has(line.ledgerPublicId)) {
        mismatches.push({ code: "SETTLEMENT_LINE_WITHOUT_CHARGE", reference: settlement.publicId, detail: `Line ${line.amountKes} references a posting that is not an order charge.` });
      }
    }
  }
  for (const account of input.accounts) {
    const ledgerBalance = input.tokenLedgerBalances.get(account.storefrontId);
    if (ledgerBalance === undefined) continue;
    if (ledgerBalance !== account.creditBalanceKes) {
      mismatches.push({ code: "TOKEN_BALANCE_MISMATCH", reference: `storefront:${account.storefrontId}`, detail: `Account holds ${account.creditBalanceKes} but the token ledger nets ${ledgerBalance}.` });
    }
  }
  return mismatches;
}

export class BillingService {
  constructor(private readonly store: BillingStore) {}

  getAccount(storefrontId: number) {
    return this.store.getAccount(storefrontId);
  }

  getRules() {
    return this.store.getRules();
  }

  async setMode(storefrontId: number, mode: BillingMode, options: { actorUserId?: number } = {}) {
    if (mode !== "REVENUE_SHARE" && mode !== "TOKENS") throw new Error("BILLING_MODE_INVALID");
    const account = await this.store.getAccount(storefrontId);
    if (account.mode === mode) return account;
    const next = { ...account, mode };
    await this.store.saveAccount(next);
    if (options.actorUserId !== undefined) {
      await this.store.recordAudit({
        actorUserId: options.actorUserId,
        action: "billing.mode",
        targetType: "storefront",
        targetReference: String(storefrontId),
        storefrontId,
        detail: `Billing mode changed from ${account.mode} to ${mode}`,
      });
    }
    return next;
  }

  async getSettlement(storefrontId: number, publicId: string) {
    const found = await this.store.getSettlement(publicId);
    if (!found || found.settlement.storefrontId !== storefrontId) return null;
    return found;
  }

  async recordTokenTopUp(input: { storefrontId: number; amountKes: number; reference: string; actorUserId?: number }) {
    const account = await this.store.getAccount(input.storefrontId);
    const posting = buildTokenTopUpPosting(input);
    const result = await this.store.createPosting(posting);
    if (!result.replayed) {
      await this.store.saveAccount({ ...account, creditBalanceKes: account.creditBalanceKes + input.amountKes });
      if (input.actorUserId !== undefined) {
        await this.store.recordAudit({
          actorUserId: input.actorUserId,
          action: "token.topup",
          targetType: "storefront",
          targetReference: input.reference.trim(),
          storefrontId: input.storefrontId,
          detail: `KES ${input.amountKes} token credit received`,
        });
      }
    }
    return { posted: true as const, replayed: result.replayed, ledgerPublicId: result.publicId };
  }

  async accrueOrderCharge(input: { orderPublicId: string; storefrontId: number; sellingPriceKes: number }) {
    const [rules, account] = await Promise.all([this.store.getRules(), this.store.getAccount(input.storefrontId)]);
    const charge = orderCharge({ mode: account.mode, sellingPriceKes: input.sellingPriceKes, rules });
    if (!charge) return { charged: false as const, kind: null, amountKes: 0, replayed: false };
    const existing = await this.store.findPosting("order-charge", input.orderPublicId);
    if (existing) return { charged: true as const, kind: charge.kind, amountKes: charge.amountKes, replayed: true };
    const posting = buildOrderChargePosting({ orderPublicId: input.orderPublicId, storefrontId: input.storefrontId, charge });
    const result = await this.store.createPosting(posting);
    if (!result.replayed && charge.kind === "TOKEN_USAGE") {
      await this.store.saveAccount({ ...account, creditBalanceKes: account.creditBalanceKes - charge.amountKes });
    }
    return { charged: true as const, kind: charge.kind, amountKes: charge.amountKes, replayed: result.replayed };
  }

  async closeWeek(input: { storefrontId: number; now?: Date }) {
    const period = weeklyPeriod(input.now ?? new Date());
    const existing = await this.store.findSettlementByPeriod(input.storefrontId, period.periodStart);
    if (existing) return { settlement: existing, replayed: true as const };
    const account = await this.store.getAccount(input.storefrontId);
    const { from, to } = periodBounds(period.periodStart);
    const charges = await this.store.listCharges(input.storefrontId, from, to);
    const settled = new Set(await this.store.settledLedgerIds(input.storefrontId));
    const open = charges.filter(charge => !settled.has(charge.ledgerPublicId));
    const totals = summariseCharges(open);
    if (open.length === 0 && account.creditBalanceKes >= 0) throw new Error("SETTLEMENT_NOTHING_DUE");
    const owedKes = account.mode === "TOKENS" ? Math.max(0, -account.creditBalanceKes) : 0;
    const amountDueKes = settlementTotal({ commissionKes: totals.commissionKes, tokenCreditKes: owedKes });
    const publicId = `ST-${randomUUID().replaceAll("-", "").slice(0, 20).toUpperCase()}`;
    let issueLedgerPublicId: string | null = null;
    if (owedKes > 0) {
      const issue = await this.store.createPosting(buildSettlementIssuePosting({ settlementPublicId: publicId, storefrontId: input.storefrontId, tokenCreditKes: owedKes }));
      issueLedgerPublicId = issue.publicId;
      await this.store.saveAccount({ ...account, creditBalanceKes: 0 });
    }
    const settlement = await this.store.createSettlement({
      settlement: {
        publicId,
        storefrontId: input.storefrontId,
        periodStart: period.periodStart,
        periodEnd: period.periodEnd,
        status: "ISSUED",
        commissionKes: totals.commissionKes,
        tokenUsageKes: totals.tokenUsageKes,
        tokenCreditKes: owedKes,
        amountDueKes,
        orderCount: totals.orderCount,
      },
      lines: [
        ...open.map(charge => ({ orderPublicId: charge.orderPublicId, kind: charge.kind, amountKes: charge.amountKes, ledgerPublicId: charge.ledgerPublicId })),
        ...(owedKes > 0 ? [{ orderPublicId: null, kind: "TOKEN_TOPUP" as const, amountKes: owedKes, ledgerPublicId: issueLedgerPublicId }] : []),
      ],
    });
    return { settlement, replayed: false as const };
  }

  async markSettlementPaid(input: { settlementPublicId: string; paidByUserId: number; now?: Date }) {
    const found = await this.store.getSettlement(input.settlementPublicId);
    if (!found) throw new Error("SETTLEMENT_NOT_FOUND");
    if (found.settlement.status === "PAID") return { settlement: found.settlement, replayed: true as const };
    if (found.settlement.status === "VOID") throw new Error("SETTLEMENT_VOID");
    if (found.settlement.amountDueKes > 0) {
      await this.store.createPosting(buildSettlementPaymentPosting({ settlementPublicId: found.settlement.publicId, storefrontId: found.settlement.storefrontId, amountKes: found.settlement.amountDueKes }));
    }
    const settlement = await this.store.markSettlementPaid(found.settlement.publicId, input.paidByUserId, input.now ?? new Date());
    await this.store.recordAudit({
      actorUserId: input.paidByUserId,
      action: "settlement.paid",
      targetType: "settlement",
      targetReference: settlement.publicId,
      storefrontId: settlement.storefrontId,
      detail: `KES ${settlement.amountDueKes} marked paid`,
    });
    return { settlement, replayed: false as const };
  }

  async reverseOrderCharge(input: { orderPublicId: string; actorUserId: number; reason: string }) {
    const original = await this.store.findPosting("order-charge", input.orderPublicId);
    if (!original) throw new Error("ORDER_CHARGE_NOT_FOUND");
    if (original.storefrontId === null) throw new Error("ORDER_CHARGE_STOREFRONT_UNKNOWN");
    const existing = await this.store.findPosting("order-charge-reversal", input.orderPublicId);
    if (existing) return { replayed: true as const, ledgerPublicId: existing.publicId };
    if (original.entries.some(entry => entry.accountCode === COMMISSION_REVENUE_ACCOUNT && entry.direction === "CREDIT")
      && (await this.store.settledLedgerIds(original.storefrontId)).includes(original.publicId)) {
      throw new Error("ORDER_CHARGE_ALREADY_SETTLED");
    }
    const account = await this.store.getAccount(original.storefrontId);
    const reversal = buildReversalPosting({ orderPublicId: input.orderPublicId, storefrontId: original.storefrontId, entries: original.entries, reason: input.reason });
    const result = await this.store.createPosting(reversal);
    const tokenDebit = original.entries
      .filter(entry => entry.direction === "DEBIT" && entry.accountCode.startsWith("LIABILITY.TOKENS."))
      .reduce((sum, entry) => sum + entry.amountKes, 0);
    if (!result.replayed && tokenDebit > 0) {
      await this.store.saveAccount({ ...account, creditBalanceKes: account.creditBalanceKes + tokenDebit });
    }
    await this.store.recordAudit({
      actorUserId: input.actorUserId,
      action: "order-charge.reverse",
      targetType: "order",
      targetReference: input.orderPublicId,
      storefrontId: original.storefrontId,
      detail: input.reason.trim(),
    });
    return { replayed: false as const, ledgerPublicId: result.publicId };
  }

  async summary(storefrontId: number, now = new Date()) {
    const period = weeklyPeriod(now);
    const { from, to } = periodBounds(period.periodStart);
    const [account, charges, settled, settlements] = await Promise.all([
      this.store.getAccount(storefrontId),
      this.store.listCharges(storefrontId, from, to),
      this.store.settledLedgerIds(storefrontId),
      this.store.listSettlements(storefrontId),
    ]);
    const settledIds = new Set(settled);
    const openCharges = charges.filter(charge => !settledIds.has(charge.ledgerPublicId));
    return { account, period, openCharges, weekTotals: summariseCharges(openCharges), settlements };
  }

  async reconcile() {
    const [accounts, charges, settlements] = await Promise.all([
      this.store.listAllAccounts(),
      this.store.listAllCharges(),
      this.store.listAllSettlements(),
    ]);
    const tokenLedgerBalances = new Map<number, number>();
    for (const account of accounts) {
      tokenLedgerBalances.set(account.storefrontId, await this.store.ledgerBalance(tokenCreditAccount(account.storefrontId)));
    }
    return reconcileBilling({ accounts, charges, settlements, tokenLedgerBalances });
  }
}
