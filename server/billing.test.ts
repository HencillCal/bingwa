import { describe, expect, it } from "vitest";
import { InMemoryLedgerStore } from "./accounting";
import {
  BillingService,
  buildReversalPosting,
  buildTokenTopUpPosting,
  computeCommissionKes,
  DEFAULT_ACCOUNTING_RULES,
  orderCharge,
  periodBounds,
  reconcileBilling,
  settlementTotal,
  summariseCharges,
  validateRules,
  weeklyPeriod,
  type AccountingRules,
  type BillingAccount,
  type BillingStore,
  type ChargeRecord,
  type NewAuditEvent,
  type NewSettlement,
  type PostingRecord,
  type SettlementLineRecord,
  type SettlementRecord,
} from "./billing";

class InMemoryBillingStore implements BillingStore {
  readonly ledger = new InMemoryLedgerStore();
  readonly accounts = new Map<number, BillingAccount>();
  readonly settlements: SettlementRecord[] = [];
  readonly lines: SettlementLineRecord[] = [];
  readonly audits: NewAuditEvent[] = [];
  rules: AccountingRules = { ...DEFAULT_ACCOUNTING_RULES };

  async getRules() {
    return this.rules;
  }

  async getAccount(storefrontId: number) {
    const existing = this.accounts.get(storefrontId);
    if (existing) return { ...existing };
    const created: BillingAccount = { storefrontId, mode: "REVENUE_SHARE", creditBalanceKes: 0 };
    this.accounts.set(storefrontId, created);
    return { ...created };
  }

  async saveAccount(account: BillingAccount) {
    this.accounts.set(account.storefrontId, { ...account });
  }

  async createPosting(input: Parameters<BillingStore["createPosting"]>[0]) {
    const result = await this.ledger.create(input);
    return { publicId: result.posting.publicId, replayed: result.replayed, createdAt: result.posting.createdAt };
  }

  async findPosting(sourceType: string, sourceReference: string): Promise<PostingRecord | null> {
    const posting = this.ledger.postings.find(candidate => candidate.sourceType === sourceType && candidate.sourceReference === sourceReference);
    if (!posting) return null;
    return { publicId: posting.publicId, storefrontId: posting.storefrontId, createdAt: posting.createdAt, entries: posting.entries.map(entry => ({ ...entry })) };
  }

  private charges(): (ChargeRecord & { storefrontId: number | null })[] {
    return this.ledger.postings
      .filter(posting => posting.sourceType === "order-charge")
      .map(posting => {
        const credit = posting.entries.find(entry => entry.direction === "CREDIT" && (entry.accountCode === "REVENUE.COMMISSION" || entry.accountCode === "REVENUE.TOKENS"));
        if (!credit) return null;
        return {
          orderPublicId: posting.sourceReference,
          kind: credit.accountCode === "REVENUE.COMMISSION" ? "COMMISSION" as const : "TOKEN_USAGE" as const,
          amountKes: credit.amountKes,
          ledgerPublicId: posting.publicId,
          createdAt: posting.createdAt,
          storefrontId: posting.storefrontId,
        };
      })
      .filter((charge): charge is ChargeRecord & { storefrontId: number | null } => charge !== null);
  }

  async listCharges(storefrontId: number, from: Date, to: Date) {
    return this.charges()
      .filter(charge => charge.storefrontId === storefrontId)
      .filter(charge => charge.createdAt >= from && charge.createdAt < to);
  }

  async settledLedgerIds(storefrontId: number) {
    const ids: string[] = [];
    this.settlements.forEach((settlement, index) => {
      if (settlement.storefrontId !== storefrontId || settlement.status === "VOID") return;
      for (const line of this.lines) {
        if (line.settlementId === index + 1 && line.ledgerPublicId) ids.push(line.ledgerPublicId);
      }
    });
    return ids;
  }

  async createSettlement(input: NewSettlement) {
    const duplicate = this.settlements.find(settlement => settlement.storefrontId === input.settlement.storefrontId && settlement.periodStart === input.settlement.periodStart);
    if (duplicate) return duplicate;
    const settlement: SettlementRecord = { ...input.settlement, issuedAt: new Date(), paidAt: null };
    this.settlements.push(settlement);
    for (const line of input.lines) this.lines.push({ ...line, settlementId: this.settlements.length });
    return settlement;
  }

  async findSettlementByPeriod(storefrontId: number, periodStart: string) {
    return this.settlements.find(settlement => settlement.storefrontId === storefrontId && settlement.periodStart === periodStart) ?? null;
  }

  async getSettlement(publicId: string) {
    const settlement = this.settlements.find(candidate => candidate.publicId === publicId);
    if (!settlement) return null;
    return { settlement, lines: this.lines.filter(line => line.settlementId === this.settlements.indexOf(settlement) + 1) };
  }

  async listSettlements(storefrontId: number) {
    return this.settlements.filter(settlement => settlement.storefrontId === storefrontId);
  }

  async markSettlementPaid(publicId: string, paidByUserId: number, paidAt: Date) {
    const settlement = this.settlements.find(candidate => candidate.publicId === publicId);
    if (!settlement) throw new Error("SETTLEMENT_NOT_FOUND");
    settlement.status = "PAID";
    settlement.paidAt = paidAt;
    void paidByUserId;
    return settlement;
  }

  async recordAudit(event: NewAuditEvent) {
    this.audits.push(event);
  }

  async listAllAccounts() {
    return [...this.accounts.values()].map(account => ({ ...account }));
  }

  async listAllCharges() {
    return this.charges().map(charge => ({ ...charge }));
  }

  async listAllSettlements() {
    return this.settlements.map(settlement => ({ settlement, lines: this.lines.filter(line => line.settlementId === this.settlements.indexOf(settlement) + 1) }));
  }

  async ledgerBalance(accountCode: string) {
    let balance = 0;
    for (const posting of this.ledger.postings) {
      for (const entry of posting.entries) {
        if (entry.accountCode !== accountCode) continue;
        balance += entry.direction === "CREDIT" ? entry.amountKes : -entry.amountKes;
      }
    }
    return balance;
  }
}

const service = (store: InMemoryBillingStore) => new BillingService(store);

describe("billing rules", () => {
  it("computes commission as a floor of the selling price", () => {
    expect(computeCommissionKes(110, 500)).toBe(5);
    expect(computeCommissionKes(99, 500)).toBe(4);
    expect(computeCommissionKes(50, 500)).toBe(2);
    expect(computeCommissionKes(1, 500)).toBe(0);
    expect(computeCommissionKes(250, 0)).toBe(0);
    expect(() => computeCommissionKes(0, 500)).toThrow("COMMISSION_PRICE_INVALID");
    expect(() => computeCommissionKes(12.5, 500)).toThrow("COMMISSION_PRICE_INVALID");
  });

  it("rejects invalid accounting rules", () => {
    expect(() => validateRules({ ...DEFAULT_ACCOUNTING_RULES, revenueShareBps: 10_001 })).toThrow("ACCOUNTING_REVENUE_SHARE_INVALID");
    expect(() => validateRules({ ...DEFAULT_ACCOUNTING_RULES, revenueShareBps: 250.5 })).toThrow("ACCOUNTING_REVENUE_SHARE_INVALID");
    expect(() => validateRules({ ...DEFAULT_ACCOUNTING_RULES, tokenPriceKes: 0 })).toThrow("ACCOUNTING_TOKEN_PRICE_INVALID");
    expect(() => validateRules({ ...DEFAULT_ACCOUNTING_RULES, tokensPerOrder: -1 })).toThrow("ACCOUNTING_TOKENS_PER_ORDER_INVALID");
    expect(validateRules(DEFAULT_ACCOUNTING_RULES)).toBe(DEFAULT_ACCOUNTING_RULES);
  });

  it("builds the weekly Nairobi period around Monday boundaries", () => {
    expect(weeklyPeriod(new Date("2026-11-18T10:00:00.000Z"))).toEqual({ periodStart: "2026-11-16", periodEnd: "2026-11-22" });
    // Sunday 23:30 UTC is already Monday 02:30 in Nairobi, so it opens the next week.
    expect(weeklyPeriod(new Date("2026-11-15T23:30:00.000Z"))).toEqual({ periodStart: "2026-11-16", periodEnd: "2026-11-22" });
    // Sunday 20:00 UTC is Sunday 23:00 in Nairobi and still belongs to the closing week.
    expect(weeklyPeriod(new Date("2026-11-15T20:00:00.000Z"))).toEqual({ periodStart: "2026-11-09", periodEnd: "2026-11-15" });
    expect(() => weeklyPeriod(new Date("nope"))).toThrow("SETTLEMENT_PERIOD_INVALID");
  });

  it("maps a Nairobi week to UTC bounds", () => {
    const { from, to } = periodBounds("2026-11-16");
    expect(from.toISOString()).toBe("2026-11-15T21:00:00.000Z");
    expect(to.toISOString()).toBe("2026-11-22T21:00:00.000Z");
    expect(() => periodBounds("16-11-2026")).toThrow("SETTLEMENT_PERIOD_INVALID");
  });

  it("charges commission or a token value depending on the seller mode", () => {
    expect(orderCharge({ mode: "REVENUE_SHARE", sellingPriceKes: 110, rules: DEFAULT_ACCOUNTING_RULES })).toEqual({ kind: "COMMISSION", amountKes: 5 });
    expect(orderCharge({ mode: "TOKENS", sellingPriceKes: 110, rules: DEFAULT_ACCOUNTING_RULES })).toEqual({ kind: "TOKEN_USAGE", amountKes: 5 });
    expect(orderCharge({ mode: "TOKENS", sellingPriceKes: 110, rules: { ...DEFAULT_ACCOUNTING_RULES, tokenPriceKes: 2, tokensPerOrder: 3 } })).toEqual({ kind: "TOKEN_USAGE", amountKes: 6 });
    expect(orderCharge({ mode: "REVENUE_SHARE", sellingPriceKes: 1, rules: DEFAULT_ACCOUNTING_RULES })).toBeNull();
  });

  it("keeps reversal postings balanced and adds a reason", () => {
    const posting = buildReversalPosting({
      orderPublicId: "BG-1",
      storefrontId: 4,
      entries: [
        { accountCode: "AR.SELLER.4", direction: "DEBIT", amountKes: 5 },
        { accountCode: "REVENUE.COMMISSION", direction: "CREDIT", amountKes: 5 },
      ],
      reason: "Customer sold out",
    });
    expect(posting.entries).toEqual([
      { accountCode: "AR.SELLER.4", direction: "CREDIT", amountKes: 5 },
      { accountCode: "REVENUE.COMMISSION", direction: "DEBIT", amountKes: 5 },
    ]);
    expect(() => buildReversalPosting({ orderPublicId: "BG-1", storefrontId: 4, entries: [], reason: "  " })).toThrow("REVERSAL_REASON_REQUIRED");
    expect(() => buildTokenTopUpPosting({ storefrontId: 4, amountKes: 0, reference: "MPESA-1" })).toThrow("TOKEN_TOP_UP_AMOUNT_INVALID");
  });

  it("refuses settlement totals that overflow or go negative", () => {
    expect(settlementTotal({ commissionKes: 5, tokenCreditKes: 10 })).toBe(15);
    expect(() => settlementTotal({ commissionKes: -1, tokenCreditKes: 0 })).toThrow("SETTLEMENT_TOTAL_OUT_OF_RANGE");
    expect(() => summariseCharges([{ orderPublicId: "BG-1", kind: "COMMISSION", amountKes: 0, ledgerPublicId: "LP-1", createdAt: new Date() }])).toThrow("SETTLEMENT_CHARGE_AMOUNT_INVALID");
  });
});

describe("billing service", () => {
  it("accrues one commission posting per order and replays safely", async () => {
    const store = new InMemoryBillingStore();
    const billing = service(store);
    const first = await billing.accrueOrderCharge({ orderPublicId: "BG-100", storefrontId: 1, sellingPriceKes: 110 });
    const second = await billing.accrueOrderCharge({ orderPublicId: "BG-100", storefrontId: 1, sellingPriceKes: 110 });
    expect(first).toMatchObject({ charged: true, kind: "COMMISSION", amountKes: 5, replayed: false });
    expect(second.replayed).toBe(true);
    expect(store.ledger.postings).toHaveLength(1);
    expect(store.ledger.postings[0].entries).toEqual([
      { accountCode: "AR.SELLER.1", direction: "DEBIT", amountKes: 5 },
      { accountCode: "REVENUE.COMMISSION", direction: "CREDIT", amountKes: 5 },
    ]);
  });

  it("draws down prepaid token credit and never double charges", async () => {
    const store = new InMemoryBillingStore();
    const billing = service(store);
    await billing.setMode(1, "TOKENS");
    await billing.recordTokenTopUp({ storefrontId: 1, amountKes: 20, reference: "MPESA-TOPUP-1" });
    const charge = await billing.accrueOrderCharge({ orderPublicId: "BG-200", storefrontId: 1, sellingPriceKes: 110 });
    expect(charge).toMatchObject({ charged: true, kind: "TOKEN_USAGE", amountKes: 5 });
    expect((await billing.getAccount(1)).creditBalanceKes).toBe(15);
    await billing.recordTokenTopUp({ storefrontId: 1, amountKes: 20, reference: "MPESA-TOPUP-1" });
    expect((await billing.getAccount(1)).creditBalanceKes).toBe(15);
  });

  it("keeps tenant charges separate", async () => {
    const store = new InMemoryBillingStore();
    const billing = service(store);
    await billing.accrueOrderCharge({ orderPublicId: "BG-1", storefrontId: 1, sellingPriceKes: 100 });
    await billing.accrueOrderCharge({ orderPublicId: "BG-2", storefrontId: 2, sellingPriceKes: 100 });
    const summary = await billing.summary(1);
    expect(summary.weekTotals).toEqual({ commissionKes: 5, tokenUsageKes: 0, orderCount: 1 });
    expect(store.ledger.postings.every(posting => posting.storefrontId !== null)).toBe(true);
  });

  it("closes a weekly statement, then replays instead of duplicating", async () => {
    const store = new InMemoryBillingStore();
    const billing = service(store);
    await billing.accrueOrderCharge({ orderPublicId: "BG-1", storefrontId: 3, sellingPriceKes: 110 });
    await billing.accrueOrderCharge({ orderPublicId: "BG-2", storefrontId: 3, sellingPriceKes: 99 });
    const closed = await billing.closeWeek({ storefrontId: 3 });
    expect(closed.replayed).toBe(false);
    expect(closed.settlement).toMatchObject({ status: "ISSUED", commissionKes: 9, tokenUsageKes: 0, tokenCreditKes: 0, amountDueKes: 9, orderCount: 2 });
    expect(closed.settlement.periodStart).toBe(weeklyPeriod(new Date()).periodStart);
    const replay = await billing.closeWeek({ storefrontId: 3 });
    expect(replay.replayed).toBe(true);
    expect(replay.settlement.publicId).toBe(closed.settlement.publicId);
    await expect(billing.closeWeek({ storefrontId: 99 })).rejects.toThrow("SETTLEMENT_NOTHING_DUE");
  });

  it("issues a nil statement when prepaid credit covers the week", async () => {
    const store = new InMemoryBillingStore();
    const billing = service(store);
    await billing.setMode(8, "TOKENS");
    await billing.recordTokenTopUp({ storefrontId: 8, amountKes: 20, reference: "MPESA-8" });
    await billing.accrueOrderCharge({ orderPublicId: "BG-8", storefrontId: 8, sellingPriceKes: 110 });
    const closed = await billing.closeWeek({ storefrontId: 8 });
    expect(closed.settlement).toMatchObject({ status: "ISSUED", tokenUsageKes: 5, tokenCreditKes: 0, amountDueKes: 0, orderCount: 1 });
    const detail = await store.getSettlement(closed.settlement.publicId);
    expect(detail?.lines).toEqual([{ settlementId: expect.any(Number), orderPublicId: "BG-8", kind: "TOKEN_USAGE", amountKes: 5, ledgerPublicId: expect.any(String) }]);
    const paid = await billing.markSettlementPaid({ settlementPublicId: closed.settlement.publicId, paidByUserId: 1 });
    expect(paid.settlement.status).toBe("PAID");
    expect(store.ledger.postings.some(posting => posting.sourceType === "settlement-payment")).toBe(false);
    expect((await billing.getAccount(8)).creditBalanceKes).toBe(15);
  });

  it("still restores token credit when a covered charge is reversed", async () => {
    const store = new InMemoryBillingStore();
    const billing = service(store);
    await billing.setMode(9, "TOKENS");
    await billing.recordTokenTopUp({ storefrontId: 9, amountKes: 20, reference: "MPESA-9" });
    await billing.accrueOrderCharge({ orderPublicId: "BG-9-R", storefrontId: 9, sellingPriceKes: 110 });
    await billing.closeWeek({ storefrontId: 9 });
    const reversal = await billing.reverseOrderCharge({ orderPublicId: "BG-9-R", actorUserId: 3, reason: "Undelivered plan" });
    expect(reversal.replayed).toBe(false);
    expect((await billing.getAccount(9)).creditBalanceKes).toBe(20);
  });

  it("audits mode changes and token top-ups when an actor is supplied", async () => {
    const store = new InMemoryBillingStore();
    const billing = service(store);
    await billing.setMode(2, "TOKENS", { actorUserId: 44 });
    await billing.recordTokenTopUp({ storefrontId: 2, amountKes: 20, reference: "MPESA-2", actorUserId: 44 });
    expect(store.audits.map(event => event.action)).toEqual(["billing.mode", "token.topup"]);
    expect(store.audits[1]).toMatchObject({ actorUserId: 44, storefrontId: 2, targetReference: "MPESA-2" });
  });

  it("scopes statement reads to the owning storefront", async () => {
    const store = new InMemoryBillingStore();
    const billing = service(store);
    await billing.accrueOrderCharge({ orderPublicId: "BG-T", storefrontId: 10, sellingPriceKes: 110 });
    const { settlement } = await billing.closeWeek({ storefrontId: 10 });
    expect((await billing.getSettlement(10, settlement.publicId))?.settlement.publicId).toBe(settlement.publicId);
    expect(await billing.getSettlement(11, settlement.publicId)).toBeNull();
  });

  it("bills token usage beyond the prepaid balance and clears the balance on issue", async () => {
    const store = new InMemoryBillingStore();
    const billing = service(store);
    await billing.setMode(4, "TOKENS");
    await billing.accrueOrderCharge({ orderPublicId: "BG-9", storefrontId: 4, sellingPriceKes: 110 });
    await billing.accrueOrderCharge({ orderPublicId: "BG-10", storefrontId: 4, sellingPriceKes: 110 });
    expect((await billing.getAccount(4)).creditBalanceKes).toBe(-10);
    const closed = await billing.closeWeek({ storefrontId: 4 });
    expect(closed.settlement).toMatchObject({ commissionKes: 0, tokenUsageKes: 10, tokenCreditKes: 10, amountDueKes: 10, orderCount: 2 });
    expect((await billing.getAccount(4)).creditBalanceKes).toBe(0);
    const issue = await store.findPosting("settlement-issue", closed.settlement.publicId);
    expect(issue?.entries).toEqual([
      { accountCode: "AR.SELLER.4", direction: "DEBIT", amountKes: 10 },
      { accountCode: "LIABILITY.TOKENS.4", direction: "CREDIT", amountKes: 10 },
    ]);
  });

  it("marks a statement paid exactly once and audits it", async () => {
    const store = new InMemoryBillingStore();
    const billing = service(store);
    await billing.accrueOrderCharge({ orderPublicId: "BG-1", storefrontId: 5, sellingPriceKes: 200 });
    const { settlement } = await billing.closeWeek({ storefrontId: 5 });
    const paid = await billing.markSettlementPaid({ settlementPublicId: settlement.publicId, paidByUserId: 77 });
    expect(paid.settlement.status).toBe("PAID");
    expect(paid.settlement.paidAt).toBeInstanceOf(Date);
    const replay = await billing.markSettlementPaid({ settlementPublicId: settlement.publicId, paidByUserId: 77 });
    expect(replay.replayed).toBe(true);
    expect(store.ledger.postings.filter(posting => posting.sourceType === "settlement-payment")).toHaveLength(1);
    expect(store.audits).toEqual([expect.objectContaining({ action: "settlement.paid", actorUserId: 77, storefrontId: 5 })]);
    await expect(billing.markSettlementPaid({ settlementPublicId: "ST-UNKNOWN", paidByUserId: 1 })).rejects.toThrow("SETTLEMENT_NOT_FOUND");
  });

  it("reverses a charge once and restores token credit", async () => {
    const store = new InMemoryBillingStore();
    const billing = service(store);
    await billing.setMode(6, "TOKENS");
    await billing.recordTokenTopUp({ storefrontId: 6, amountKes: 20, reference: "MPESA-6" });
    await billing.accrueOrderCharge({ orderPublicId: "BG-6", storefrontId: 6, sellingPriceKes: 110 });
    expect((await billing.getAccount(6)).creditBalanceKes).toBe(15);
    const reversal = await billing.reverseOrderCharge({ orderPublicId: "BG-6", actorUserId: 9, reason: "Plan was not delivered" });
    expect(reversal.replayed).toBe(false);
    expect((await billing.getAccount(6)).creditBalanceKes).toBe(20);
    const replay = await billing.reverseOrderCharge({ orderPublicId: "BG-6", actorUserId: 9, reason: "Plan was not delivered" });
    expect(replay.replayed).toBe(true);
    expect(store.audits).toEqual([expect.objectContaining({ action: "order-charge.reverse", targetReference: "BG-6" })]);
    await expect(billing.reverseOrderCharge({ orderPublicId: "BG-404", actorUserId: 9, reason: "missing" })).rejects.toThrow("ORDER_CHARGE_NOT_FOUND");
  });

  it("refuses to reverse a charge that is already on a statement", async () => {
    const store = new InMemoryBillingStore();
    const billing = service(store);
    await billing.accrueOrderCharge({ orderPublicId: "BG-7", storefrontId: 7, sellingPriceKes: 110 });
    await billing.closeWeek({ storefrontId: 7 });
    await expect(billing.reverseOrderCharge({ orderPublicId: "BG-7", actorUserId: 1, reason: "late" })).rejects.toThrow("ORDER_CHARGE_ALREADY_SETTLED");
  });

  it("detects duplicate charges, statement drift and token ledger drift", () => {
    const charge = { orderPublicId: "BG-1", kind: "COMMISSION" as const, amountKes: 5, ledgerPublicId: "LP-1", createdAt: new Date() };
    expect(reconcileBilling({ accounts: [], charges: [charge], settlements: [], tokenLedgerBalances: new Map() })).toEqual([]);
    const duplicates = reconcileBilling({ accounts: [], charges: [charge, { ...charge, ledgerPublicId: "LP-2" }], settlements: [], tokenLedgerBalances: new Map() });
    expect(duplicates.map(mismatch => mismatch.code)).toContain("DUPLICATE_CHARGE");
    const settlement: SettlementRecord = {
      publicId: "ST-1", storefrontId: 1, periodStart: "2026-11-16", periodEnd: "2026-11-22", status: "ISSUED",
      commissionKes: 5, tokenUsageKes: 0, tokenCreditKes: 4, amountDueKes: 12, orderCount: 1, issuedAt: new Date(), paidAt: null,
    };
    const drift = reconcileBilling({
      accounts: [{ storefrontId: 1, mode: "TOKENS", creditBalanceKes: 7 }],
      charges: [charge],
      settlements: [{ settlement, lines: [{ settlementId: 1, orderPublicId: "BG-1", kind: "COMMISSION", amountKes: 5, ledgerPublicId: "LP-1" }, { settlementId: 1, orderPublicId: null, kind: "TOKEN_TOPUP", amountKes: 4, ledgerPublicId: "ST-1" }] }],
      tokenLedgerBalances: new Map([[1, 3]]),
    });
    expect(drift.map(mismatch => mismatch.code)).toEqual(expect.arrayContaining(["SETTLEMENT_TOTAL_MISMATCH", "TOKEN_BALANCE_MISMATCH"]));
  });
});
