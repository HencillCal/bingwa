import { and, asc, eq, gte, inArray, lt, ne } from "drizzle-orm";
import { accountingSettings, auditEvents, ledgerEntries, ledgerPostings, sellerBillingAccounts, settlementLines, settlements } from "../drizzle/schema";
import type {
  AccountingRules,
  BillingAccount,
  BillingStore,
  ChargeRecord,
  NewAuditEvent,
  NewSettlement,
  PostingRecord,
  SettlementLineRecord,
  SettlementRecord,
} from "./billing";
import { createLedgerPostingWithDb, isDuplicateKeyError, type LedgerDatabase } from "./ledger";

type SettlementRow = typeof settlements.$inferSelect;
type LineRow = typeof settlementLines.$inferSelect;

const toSettlement = (row: SettlementRow): SettlementRecord => ({
  publicId: row.publicId,
  storefrontId: row.storefrontId,
  periodStart: row.periodStart,
  periodEnd: row.periodEnd,
  status: row.status,
  commissionKes: row.commissionKes,
  tokenUsageKes: row.tokenUsageKes,
  tokenCreditKes: row.tokenCreditKes,
  amountDueKes: row.amountDueKes,
  orderCount: row.orderCount,
  issuedAt: row.issuedAt,
  paidAt: row.paidAt,
});

const toLine = (row: LineRow): SettlementLineRecord => ({
  settlementId: row.settlementId,
  orderPublicId: row.orderPublicId,
  kind: row.kind,
  amountKes: row.amountKes,
  ledgerPublicId: row.ledgerPublicId,
});

export function createBillingStore(db: LedgerDatabase): BillingStore {
  const loadLines = async (settlementIds: number[]) => {
    if (settlementIds.length === 0) return [] as LineRow[];
    return db.select().from(settlementLines).where(inArray(settlementLines.settlementId, settlementIds));
  };

  const chargesForPostings = async (postings: { posting: typeof ledgerPostings.$inferSelect }[]): Promise<ChargeRecord[]> => {
    if (postings.length === 0) return [];
    const entries = await db.select().from(ledgerEntries).where(inArray(ledgerEntries.postingId, postings.map(row => row.posting.id)));
    const byPosting = new Map<number, typeof entries>();
    for (const entry of entries) {
      const list = byPosting.get(entry.postingId) ?? [];
      list.push(entry);
      byPosting.set(entry.postingId, list);
    }
    const charges: ChargeRecord[] = [];
    for (const { posting } of postings) {
      const credit = (byPosting.get(posting.id) ?? []).find(entry => entry.direction === "CREDIT" && (entry.accountCode === "REVENUE.COMMISSION" || entry.accountCode === "REVENUE.TOKENS"));
      if (!credit) continue;
      charges.push({
        orderPublicId: posting.sourceReference,
        kind: credit.accountCode === "REVENUE.COMMISSION" ? "COMMISSION" : "TOKEN_USAGE",
        amountKes: credit.amountKes,
        ledgerPublicId: posting.publicId,
        createdAt: posting.createdAt,
      });
    }
    return charges;
  };

  const chargeQuery = () => db.select({ posting: ledgerPostings }).from(ledgerPostings).where(eq(ledgerPostings.sourceType, "order-charge"));

  return {
    async getRules(): Promise<AccountingRules> {
      let rows = await db.select().from(accountingSettings).where(eq(accountingSettings.id, 1)).limit(1);
      if (!rows[0]) {
        await db.insert(accountingSettings).ignore().values({ id: 1 });
        rows = await db.select().from(accountingSettings).where(eq(accountingSettings.id, 1)).limit(1);
      }
      const row = rows[0];
      if (!row) throw new Error("ACCOUNTING_SETTINGS_UNAVAILABLE");
      return { revenueShareBps: row.revenueShareBps, tokenPriceKes: row.tokenPriceKes, tokensPerOrder: row.tokensPerOrder };
    },

    async getAccount(storefrontId: number): Promise<BillingAccount> {
      const selectAccount = () => db.select().from(sellerBillingAccounts).where(eq(sellerBillingAccounts.storefrontId, storefrontId)).limit(1);
      let rows = await selectAccount();
      if (!rows[0]) {
        await db.insert(sellerBillingAccounts).ignore().values({ storefrontId });
        rows = await selectAccount();
      }
      const row = rows[0];
      if (!row) throw new Error("BILLING_ACCOUNT_UNAVAILABLE");
      return { storefrontId: row.storefrontId, mode: row.mode, creditBalanceKes: row.creditBalanceKes };
    },

    async saveAccount(account: BillingAccount) {
      await db.update(sellerBillingAccounts)
        .set({ mode: account.mode, creditBalanceKes: account.creditBalanceKes })
        .where(eq(sellerBillingAccounts.storefrontId, account.storefrontId));
    },

    async createPosting(input) {
      const result = await createLedgerPostingWithDb(db, input);
      return { publicId: result.posting.publicId, replayed: result.replayed, createdAt: result.posting.createdAt };
    },

    async findPosting(sourceType: string, sourceReference: string): Promise<PostingRecord | null> {
      const rows = await db.select().from(ledgerPostings).where(and(eq(ledgerPostings.sourceType, sourceType), eq(ledgerPostings.sourceReference, sourceReference))).limit(1);
      const posting = rows[0];
      if (!posting) return null;
      const entries = await db.select().from(ledgerEntries).where(eq(ledgerEntries.postingId, posting.id));
      return {
        publicId: posting.publicId,
        storefrontId: posting.storefrontId,
        createdAt: posting.createdAt,
        entries: entries.map(entry => ({ accountCode: entry.accountCode, direction: entry.direction, amountKes: entry.amountKes })),
      };
    },

    async listCharges(storefrontId: number, from: Date, to: Date) {
      const rows = await db.select({ posting: ledgerPostings }).from(ledgerPostings)
        .where(and(
          eq(ledgerPostings.sourceType, "order-charge"),
          eq(ledgerPostings.storefrontId, storefrontId),
          gte(ledgerPostings.createdAt, from),
          lt(ledgerPostings.createdAt, to),
        ))
        .orderBy(asc(ledgerPostings.createdAt));
      return chargesForPostings(rows);
    },

    async settledLedgerIds(storefrontId: number) {
      const rows = await db.select({ ledgerPublicId: settlementLines.ledgerPublicId })
        .from(settlementLines)
        .innerJoin(settlements, eq(settlementLines.settlementId, settlements.id))
        .where(and(eq(settlements.storefrontId, storefrontId), ne(settlements.status, "VOID")));
      return rows.map(row => row.ledgerPublicId).filter((value): value is string => Boolean(value));
    },

    async createSettlement(input: NewSettlement): Promise<SettlementRecord> {
      try {
        return await db.transaction(async tx => {
          const inserted = await tx.insert(settlements).values({
            publicId: input.settlement.publicId,
            storefrontId: input.settlement.storefrontId,
            periodStart: input.settlement.periodStart,
            periodEnd: input.settlement.periodEnd,
            status: input.settlement.status,
            commissionKes: input.settlement.commissionKes,
            tokenUsageKes: input.settlement.tokenUsageKes,
            tokenCreditKes: input.settlement.tokenCreditKes,
            amountDueKes: input.settlement.amountDueKes,
            orderCount: input.settlement.orderCount,
            issuedAt: new Date(),
          });
          const settlementId = Number(inserted[0].insertId);
          if (input.lines.length > 0) {
            await tx.insert(settlementLines).values(input.lines.map(line => ({ ...line, settlementId })));
          }
          const rows = await tx.select().from(settlements).where(eq(settlements.id, settlementId)).limit(1);
          if (!rows[0]) throw new Error("SETTLEMENT_NOT_PERSISTED");
          return toSettlement(rows[0]);
        });
      } catch (error) {
        if (!isDuplicateKeyError(error)) throw error;
        const existing = await this.findSettlementByPeriod(input.settlement.storefrontId, input.settlement.periodStart);
        if (!existing) throw error;
        return existing;
      }
    },

    async findSettlementByPeriod(storefrontId: number, periodStart: string) {
      const rows = await db.select().from(settlements)
        .where(and(eq(settlements.storefrontId, storefrontId), eq(settlements.periodStart, periodStart)))
        .limit(1);
      return rows[0] ? toSettlement(rows[0]) : null;
    },

    async getSettlement(publicId: string) {
      const rows = await db.select().from(settlements).where(eq(settlements.publicId, publicId)).limit(1);
      const settlement = rows[0];
      if (!settlement) return null;
      const lines = await db.select().from(settlementLines).where(eq(settlementLines.settlementId, settlement.id)).orderBy(asc(settlementLines.id));
      return { settlement: toSettlement(settlement), lines: lines.map(toLine) };
    },

    async listSettlements(storefrontId: number) {
      const rows = await db.select().from(settlements).where(eq(settlements.storefrontId, storefrontId)).orderBy(asc(settlements.periodStart));
      return rows.map(toSettlement);
    },

    async markSettlementPaid(publicId: string, paidByUserId: number, paidAt: Date) {
      await db.update(settlements)
        .set({ status: "PAID", paidAt, paidByUserId })
        .where(and(eq(settlements.publicId, publicId), ne(settlements.status, "PAID")));
      const rows = await db.select().from(settlements).where(eq(settlements.publicId, publicId)).limit(1);
      if (!rows[0]) throw new Error("SETTLEMENT_NOT_FOUND");
      return toSettlement(rows[0]);
    },

    async recordAudit(event: NewAuditEvent) {
      await db.insert(auditEvents).values(event);
    },

    async listAllAccounts() {
      const rows = await db.select().from(sellerBillingAccounts);
      return rows.map(row => ({ storefrontId: row.storefrontId, mode: row.mode, creditBalanceKes: row.creditBalanceKes }));
    },

    async listAllCharges() {
      const rows = await chargeQuery().orderBy(asc(ledgerPostings.createdAt));
      return chargesForPostings(rows);
    },

    async listAllSettlements() {
      const rows = await db.select().from(settlements).orderBy(asc(settlements.periodStart));
      const lines = await loadLines(rows.map(row => row.id));
      return rows.map(row => ({ settlement: toSettlement(row), lines: lines.filter(line => line.settlementId === row.id).map(toLine) }));
    },

    async ledgerBalance(accountCode: string) {
      const rows = await db.select({ direction: ledgerEntries.direction, amountKes: ledgerEntries.amountKes }).from(ledgerEntries).where(eq(ledgerEntries.accountCode, accountCode));
      let balance = 0;
      for (const row of rows) balance += row.direction === "CREDIT" ? row.amountKes : -row.amountKes;
      return balance;
    },
  };
}
