import { describe, expect, it } from "vitest";
import {
  applyDarajaCallbackWithDb,
  backfillCustomersWithDb,
  cancelScheduledSaleWithDb,
  createCustomerOrderWithDb,
  createScheduledSaleWithDb,
  ensureCustomerWithDb,
  listCustomersWithDb,
  listScheduledSalesWithDb,
  promoteDueScheduledSalesWithDb,
  recordCustomerPurchaseWithDb,
  syncDeviceContactsWithDb,
  updateCustomerWithDb,
} from "./db";
import {
  catalogueProducts,
  customers,
  fulfillmentAttempts,
  orderItems,
  orders,
  paymentTransactions,
  scheduledSales,
  sellerOffers,
  storefronts,
  ussdSubscriptions,
  ussdTokenBalances,
} from "../drizzle/schema";

// ---------------------------------------------------------------------------
// Minimal in-memory Drizzle stand-in (test file only).
//
// The production code under test only uses select/from/where/orderBy/limit,
// one innerJoin shape, insert/values, update/set/where and transaction, so
// the fake implements exactly that. Where clauses are evaluated by walking
// Drizzle's SQL queryChunks (Column / operator / Param) and parsing them
// into a small expression evaluator. This keeps the tests honest: the real
// eq/and/gte/inArray calls from server/db.ts run against this fake.
// ---------------------------------------------------------------------------

type Row = Record<string, any>;

type Token =
  | { t: "col"; name: string }
  | { t: "val"; value: unknown }
  | { t: "op"; op: string }
  | { t: "lparen" }
  | { t: "rparen" };

function chunkTokens(node: any, tokens: Token[]): void {
  if (!node || typeof node !== "object") return;
  if (Array.isArray(node.queryChunks)) {
    for (const chunk of node.queryChunks) chunkTokens(chunk, tokens);
    return;
  }
  // A column chunk carries its name and no value; a string chunk carries a
  // string[] value; a param chunk carries any other value (a scalar, a
  // Date, or an array for inArray).
  if (typeof node.name === "string") {
    tokens.push({ t: "col", name: node.name });
    return;
  }
  if (Array.isArray(node.value) && node.value.every((part: unknown) => typeof part === "string")) {
    tokens.push(...lexText((node.value as string[]).join("")));
    return;
  }
  if ("value" in node) {
    tokens.push({ t: "val", value: node.value });
  }
}

function lexText(text: string): Token[] {
  const tokens: Token[] = [];
  const re = /\s+|\(|\)|,|>=|<=|<>|!=|=|<|>|\bis\s+not\s+null\b|\bis\s+null\b|\bin\b|\band\b|\bor\b|\bnot\b/gi;
  let match: RegExpExecArray | null;
  while ((match = re.exec(text)) !== null) {
    const raw = match[0];
    if (/^\s+$/.test(raw)) continue;
    const lower = raw.toLowerCase();
    if (raw === "(") tokens.push({ t: "lparen" });
    else if (raw === ")") tokens.push({ t: "rparen" });
    else if (raw === ",") continue;
    else if (lower === "and" || lower === "or" || lower === "not") tokens.push({ t: "op", op: lower });
    else if (lower === "is null") tokens.push({ t: "op", op: "is null" });
    else if (lower === "is not null") tokens.push({ t: "op", op: "is not null" });
    else if (lower === "in") tokens.push({ t: "op", op: "in" });
    else tokens.push({ t: "op", op: raw });
  }
  return tokens;
}

function timeOf(value: unknown): number | null {
  if (value instanceof Date) return value.getTime();
  if (typeof value === "string" || typeof value === "number") {
    const parsed = new Date(value).getTime();
    return Number.isNaN(parsed) ? null : parsed;
  }
  return null;
}

function compareValues(a: unknown, b: unknown): number {
  const aTime = timeOf(a);
  const bTime = timeOf(b);
  if (aTime !== null && bTime !== null) return aTime - bTime;
  if (typeof a === "number" && typeof b === "number") return a - b;
  if (typeof a === "number" && typeof b === "string" && b.trim() !== "" && !Number.isNaN(Number(b))) return a - Number(b);
  if (typeof a === "string" && typeof b === "number" && a.trim() !== "" && !Number.isNaN(Number(a))) return Number(a) - b;
  if (typeof a === "string" && typeof b === "string") return a < b ? -1 : a > b ? 1 : 0;
  if (typeof a === "boolean" && typeof b === "boolean") return a === b ? 0 : a ? 1 : -1;
  return a === b ? 0 : -1;
}

class Parser {
  private pos = 0;
  constructor(private tokens: Token[], private row: Row) {}

  parse(): boolean {
    const value = this.parseOr();
    return value;
  }

  private peek(): Token | undefined {
    return this.tokens[this.pos];
  }

  private next(): Token | undefined {
    return this.tokens[this.pos++];
  }

  private parseOr(): boolean {
    let left = this.parseAnd();
    while (this.peek()?.t === "op" && (this.peek() as any).op === "or") {
      this.next();
      left = left || this.parseAnd();
    }
    return left;
  }

  private parseAnd(): boolean {
    let left = this.parseUnary();
    while (this.peek()?.t === "op" && (this.peek() as any).op === "and") {
      this.next();
      left = left && this.parseUnary();
    }
    return left;
  }

  private parseUnary(): boolean {
    if (this.peek()?.t === "op" && (this.peek() as any).op === "not") {
      this.next();
      return !this.parseUnary();
    }
    if (this.peek()?.t === "lparen") {
      this.next();
      const value = this.parseOr();
      if (this.peek()?.t === "rparen") this.next();
      return value;
    }
    return this.parseComparison();
  }

  private parseComparison(): boolean {
    const left = this.next();
    if (!left || left.t !== "col") return false;
    const leftValue = this.row[left.name];
    const op = this.next();
    if (!op || op.t !== "op") return false;
    if (op.op === "is null") return leftValue === null || leftValue === undefined;
    if (op.op === "is not null") return leftValue !== null && leftValue !== undefined;
    const right = this.next();
    if (!right || right.t !== "val") return false;
    const rightValue = right.value;
    if (op.op === "in") {
      const list = Array.isArray(rightValue) ? rightValue : [rightValue];
      return list.some(item => compareValues(leftValue, item) === 0);
    }
    const cmp = compareValues(leftValue, rightValue);
    switch (op.op) {
      case "=": return cmp === 0;
      case "<>":
      case "!=": return cmp !== 0;
      case ">=": return cmp >= 0;
      case "<=": return cmp <= 0;
      case ">": return cmp > 0;
      case "<": return cmp < 0;
      default: return false;
    }
  }
}

function evalWhere(condition: unknown, row: Row): boolean {
  const tokens: Token[] = [];
  chunkTokens(condition, tokens);
  if (tokens.length === 0) return true;
  return new Parser(tokens, row).parse();
}

function joinColumns(on: unknown): [string, string] {
  const tokens: Token[] = [];
  chunkTokens(on, tokens);
  const cols = tokens.filter((t): t is { t: "col"; name: string } => t.t === "col").map(t => t.name);
  return [cols[0] ?? "", cols[1] ?? ""];
}

function createFakeDb(seed: [unknown, Row[]][] = []): any {
  const tables = new Map<unknown, Row[]>();
  for (const [table, rows] of seed) tables.set(table, rows.map(row => ({ ...row })));

  function rowsOf(table: unknown): Row[] {
    let rows = tables.get(table);
    if (!rows) {
      rows = [];
      tables.set(table, rows);
    }
    return rows;
  }

  const db: any = {
    _tables: tables,
    select(fields?: Record<string, unknown>) {
      let fromTable: unknown;
      let joinTable: unknown;
      let joinOn: unknown;
      let whereCond: unknown;
      let limitN: number | undefined;
      const builder: any = {
        from(table: unknown) { fromTable = table; return builder; },
        innerJoin(table: unknown, on: unknown) { joinTable = table; joinOn = on; return builder; },
        where(cond: unknown) { whereCond = cond; return builder; },
        orderBy(..._args: unknown[]) { return builder; },
        limit(n: number) { limitN = n; return builder; },
        then(resolve: (rows: Row[]) => void, reject?: (error: unknown) => void) {
          try {
            resolve(run());
          } catch (error) {
            reject?.(error);
          }
        },
      };
      function run(): Row[] {
        let rows: Row[] = [...rowsOf(fromTable)];
        if (joinTable) {
          const [leftCol, rightCol] = joinColumns(joinOn);
          const rightRows = rowsOf(joinTable);
          const joined: Row[] = [];
          for (const left of rows) {
            for (const right of rightRows) {
              if (compareValues(left[leftCol], right[rightCol]) === 0) {
                joined.push({ __left: left, __right: right });
              }
            }
          }
          rows = joined;
        }
        if (whereCond) {
          rows = rows.filter(row => {
            const evalRow = row.__left ? { ...row.__right, ...row.__left } : row;
            return evalWhere(whereCond, evalRow);
          });
        }
        if (limitN !== undefined) rows = rows.slice(0, limitN);
        if (fields && typeof fields === "object") {
          return rows.map(row => {
            const out: Row = {};
            for (const [alias, table] of Object.entries(fields)) {
              out[alias] = table === fromTable ? (row.__left ?? row) : (row.__right ?? row);
            }
            return out;
          });
        }
        return rows.map(row => row.__left ?? row);
      }
      return builder;
    },
    insert(table: unknown) {
      return {
        values(input: Row | Row[]) {
          const list = Array.isArray(input) ? input : [input];
          const rows = rowsOf(table);
          const inserted: Row[] = [];
          for (const value of list) {
            const id = rows.reduce((max, row) => Math.max(max, Number(row.id ?? 0)), 0) + 1;
            const row: Row = { ...value };
            if (row.id === undefined) row.id = id;
            const now = new Date();
            if (row.createdAt === undefined) row.createdAt = now;
            if (row.updatedAt === undefined) row.updatedAt = now;
            rows.push(row);
            inserted.push(row);
          }
          return Promise.resolve([{ insertId: inserted[inserted.length - 1]?.id ?? 0 }]);
        },
      };
    },
    update(table: unknown) {
      let patch: Row = {};
      let cond: unknown;
      const builder: any = {
        set(next: Row) { patch = next; return builder; },
        where(next: unknown) { cond = next; return builder; },
        then(resolve: (result: Row[]) => void, reject?: (error: unknown) => void) {
          try {
            const rows = rowsOf(table);
            let affected = 0;
            for (const row of rows) {
              if (!cond || evalWhere(cond, row)) {
                Object.assign(row, patch);
                affected += 1;
              }
            }
            resolve([{ affectedRows: affected }]);
          } catch (error) {
            reject?.(error);
          }
        },
      };
      return builder;
    },
    async transaction<T>(callback: (tx: unknown) => Promise<T>): Promise<T> {
      return callback(db);
    },
  };
  return db;
}

const NOW = new Date("2026-12-04T10:00:00.000Z");
const FUTURE = new Date("2026-12-05T09:00:00.000Z");
const PAST = new Date("2026-12-04T08:00:00.000Z");

function baseSeed(): [unknown, Row[]][] {
  return [
    [storefronts, [{ id: 1, slug: "test-shop", name: "Test Shop", status: "open", contactsSyncRequestedAt: null, contactsLastSyncedAt: null }]],
    [catalogueProducts, [{ id: 10, ownerStorefrontId: 1, category: "Data", name: "1GB Daily", value: "1GB", validity: "1 day", active: true, description: null }]],
    [sellerOffers, [{ id: 20, storefrontId: 1, productId: 10, priceKes: 50, available: true, ussdCode: "*544*1#", executeSim: "SIM1" }]],
    [customers, []],
    [scheduledSales, []],
    [orders, []],
    [orderItems, []],
    [paymentTransactions, []],
    [fulfillmentAttempts, []],
    [ussdSubscriptions, []],
    [ussdTokenBalances, []],
  ];
}

function activeSubscriptionSeed(): [unknown, Row[]][] {
  const seed = baseSeed();
  seed.push([ussdSubscriptions, [{ id: 1, storefrontId: 1, planCode: "DAILY", status: "ACTIVE", startsAt: new Date("2026-12-04T00:00:00.000Z"), expiresAt: new Date("2026-12-05T10:00:00.000Z"), purchaseId: 1 }]]);
  return seed;
}

describe("customers (Phase 13)", () => {
  it("creates a customer keyed by normalised phone and fills a missing name later", async () => {
    const db = createFakeDb(baseSeed());
    const created = await ensureCustomerWithDb(db, 1, "0712345678", null, "order");
    expect(created.phone).toBe("+254712345678");
    expect(created.status).toBe("ACTIVE");
    expect(created.totalPurchases).toBe(0);

    const again = await ensureCustomerWithDb(db, 1, "+254712345678", "Wanjiru", "contacts");
    expect(again.id).toBe(created.id);
    expect(again.name).toBe("Wanjiru");
    expect(db._tables.get(customers)).toHaveLength(1);

    const named = await ensureCustomerWithDb(db, 1, "254712345678", "Someone Else", "contacts");
    expect(named.name).toBe("Wanjiru");
  });

  it("rejects phone numbers that are not Kenyan mobiles", async () => {
    const db = createFakeDb(baseSeed());
    await expect(ensureCustomerWithDb(db, 1, "12345", null, "order")).rejects.toThrow(/valid Kenyan mobile/);
    await expect(ensureCustomerWithDb(db, 1, "+15551234567", null, "order")).rejects.toThrow(/valid Kenyan mobile/);
  });

  it("records a purchase only when told to, incrementing totals and last purchase date", async () => {
    const db = createFakeDb(baseSeed());
    await recordCustomerPurchaseWithDb(db, 1, "0712345678", 50, NOW);
    await recordCustomerPurchaseWithDb(db, 1, "+254712345678", 150, new Date("2026-12-04T11:00:00.000Z"));
    const rows = db._tables.get(customers);
    expect(rows).toHaveLength(1);
    expect(rows[0].totalPurchases).toBe(2);
    expect(rows[0].totalSpentKes).toBe(200);
    expect(rows[0].lastPurchaseAt).toEqual(new Date("2026-12-04T11:00:00.000Z"));
  });

  it("creates a customer row when an order is created, with zero totals until payment", async () => {
    const db = createFakeDb(baseSeed());
    const result = await createCustomerOrderWithDb(db, {
      storefrontSlug: "test-shop",
      offerId: 20,
      quantity: 1,
      payingPhone: "0712345678",
      receivingPhone: "0712345678",
      idempotencyKey: "checkout-1",
    });
    expect(result.status).toBe("AWAITING_PAYMENT");
    const rows = db._tables.get(customers);
    expect(rows).toHaveLength(1);
    expect(rows[0].phone).toBe("+254712345678");
    expect(rows[0].totalPurchases).toBe(0);
  });

  it("counts a verified Daraja payment as a purchase for the customer", async () => {
    const db = createFakeDb(baseSeed());
    const created = await createCustomerOrderWithDb(db, {
      storefrontSlug: "test-shop",
      offerId: 20,
      quantity: 1,
      payingPhone: "0712345678",
      receivingPhone: "0712345678",
      idempotencyKey: "checkout-2",
    });
    const paymentRows = db._tables.get(paymentTransactions);
    paymentRows[0].checkoutRequestId = "checkout-1";

    const result = await applyDarajaCallbackWithDb(db, {
      checkoutRequestId: "checkout-1",
      merchantRequestId: "m-1",
      resultCode: 0,
      resultDescription: "The service request is processed successfully.",
      receipt: "RCPT1",
      amountKes: 50,
      phone: "+254712345678",
    });
    expect(result.status).toBe("SUCCESS");
    expect(created.status).toBe("AWAITING_PAYMENT");
    const rows = db._tables.get(customers);
    expect(rows[0].totalPurchases).toBe(1);
    expect(rows[0].totalSpentKes).toBe(50);
    expect(db._tables.get(fulfillmentAttempts)).toHaveLength(1);
  });

  it("backfills customers from orders, counting only paid orders, and is idempotent", async () => {
    const db = createFakeDb(baseSeed());
    db._tables.get(orders).push(
      { id: 1, storefrontId: 1, publicId: "MB-1", payingPhone: "+254712345678", receivingPhone: "+254712345678", totalKes: 100, status: "PAID", fulfillmentStatus: "SUCCESS", createdAt: new Date("2026-12-01T09:00:00.000Z") },
      { id: 2, storefrontId: 1, publicId: "MB-2", payingPhone: "+254712345678", receivingPhone: "+254712345678", totalKes: 150, status: "FULFILLED", fulfillmentStatus: "SUCCESS", createdAt: new Date("2026-12-02T09:00:00.000Z") },
      { id: 3, storefrontId: 1, publicId: "MB-3", payingPhone: "+254712345678", receivingPhone: "+254712345678", totalKes: 999, status: "AWAITING_PAYMENT", fulfillmentStatus: "NOT_STARTED", createdAt: new Date("2026-12-03T09:00:00.000Z") },
      { id: 4, storefrontId: 1, publicId: "MB-4", payingPhone: "+254711111111", receivingPhone: "+254711111111", totalKes: 50, status: "PAID", fulfillmentStatus: "SUCCESS", createdAt: new Date("2026-12-02T10:00:00.000Z") },
    );
    const first = await backfillCustomersWithDb(db, 1);
    expect(first).toEqual({ customers: 2, purchases: 3, totalSpentKes: 300 });
    const rows = db._tables.get(customers);
    const main = rows.find((row: Row) => row.phone === "+254712345678");
    expect(main.totalPurchases).toBe(2);
    expect(main.totalSpentKes).toBe(250);
    expect(main.lastPurchaseAt).toEqual(new Date("2026-12-02T09:00:00.000Z"));

    const second = await backfillCustomersWithDb(db, 1);
    expect(second).toEqual(first);
    expect(db._tables.get(customers)).toHaveLength(2);
  });

  it("backfill counts a MANUAL_REVIEW order as a purchase only when its payment verified SUCCESS", async () => {
    const db = createFakeDb(baseSeed());
    db._tables.get(orders).push(
      { id: 1, storefrontId: 1, publicId: "MB-1", payingPhone: "+254712345678", receivingPhone: "+254712345678", totalKes: 20, status: "MANUAL_REVIEW", fulfillmentStatus: "UNKNOWN", createdAt: new Date("2026-12-01T09:00:00.000Z") },
      { id: 2, storefrontId: 1, publicId: "MB-2", payingPhone: "+254711111111", receivingPhone: "+254711111111", totalKes: 99, status: "MANUAL_REVIEW", fulfillmentStatus: "UNKNOWN", createdAt: new Date("2026-12-02T09:00:00.000Z") },
    );
    db._tables.get(paymentTransactions).push(
      { id: 1, orderId: 1, state: "SUCCESS", amountKes: 20 },
      { id: 2, orderId: 2, state: "FAILED", amountKes: 99 },
    );
    const first = await backfillCustomersWithDb(db, 1);
    expect(first).toEqual({ customers: 2, purchases: 1, totalSpentKes: 20 });
    const rows = db._tables.get(customers);
    const paid = rows.find((row: Row) => row.phone === "+254712345678");
    expect(paid.totalPurchases).toBe(1);
    expect(paid.totalSpentKes).toBe(20);
    expect(paid.lastPurchaseAt).toEqual(new Date("2026-12-01T09:00:00.000Z"));
    const unpaid = rows.find((row: Row) => row.phone === "+254711111111");
    expect(unpaid.totalPurchases).toBe(0);
    expect(unpaid.totalSpentKes).toBe(0);

    const second = await backfillCustomersWithDb(db, 1);
    expect(second).toEqual(first);
  });

  it("lists customers with name/phone search and status filter plus per-status counts", async () => {
    const db = createFakeDb(baseSeed());
    await ensureCustomerWithDb(db, 1, "0712345678", "Wanjiru", "order");
    await ensureCustomerWithDb(db, 1, "0722000000", "Kamau", "order");
    await ensureCustomerWithDb(db, 1, "0733000000", null, "contacts");
    await updateCustomerWithDb(db, 1, { customerId: 3, status: "BLACKLISTED" });

    const all = await listCustomersWithDb(db, 1, {});
    expect(all.counts).toEqual({ ALL: 3, ACTIVE: 2, AUTO_OFF: 0, BLACKLISTED: 1 });
    expect(all.customers).toHaveLength(3);

    const byName = await listCustomersWithDb(db, 1, { search: "wanj" });
    expect(byName.customers.map(row => row.name)).toEqual(["Wanjiru"]);

    const byPhone = await listCustomersWithDb(db, 1, { search: "722" });
    expect(byPhone.customers.map(row => row.phone)).toEqual(["+254722000000"]);

    const blacklisted = await listCustomersWithDb(db, 1, { status: "BLACKLISTED" });
    expect(blacklisted.customers.map(row => row.phone)).toEqual(["+254733000000"]);
  });

  it("updates a customer name and status", async () => {
    const db = createFakeDb(baseSeed());
    const created = await ensureCustomerWithDb(db, 1, "0712345678", null, "order");
    const updated = await updateCustomerWithDb(db, 1, { customerId: created.id, name: "Wanjiru", status: "AUTO_OFF" });
    expect(updated.name).toBe("Wanjiru");
    expect(updated.status).toBe("AUTO_OFF");
    await expect(updateCustomerWithDb(db, 1, { customerId: 999, status: "ACTIVE" })).rejects.toThrow(/not found/);
  });

  it("syncs device contacts: fills missing names only, never creates customers", async () => {
    const db = createFakeDb(baseSeed());
    await ensureCustomerWithDb(db, 1, "0712345678", null, "order");
    const result = await syncDeviceContactsWithDb(db, 1, [
      { phone: "0712345678", name: "Wanjiru" },
      { phone: "0722000000", name: "Kamau" },
      { phone: "not-a-number", name: "Nobody" },
      { phone: "0722000000", name: "Kamau Again" },
    ], NOW);
    // Phase 29 — the phone-book entry for Kamau is skipped, never
    // imported: only buyers are customers now.
    expect(result).toMatchObject({ created: 0, updatedNames: 1, skippedInvalid: 1, skippedUnknown: 1, totalReceived: 4 });
    const rows = db._tables.get(customers);
    expect(rows).toHaveLength(1);
    expect(rows.find((row: Row) => row.phone === "+254712345678").name).toBe("Wanjiru");
    expect(rows.some((row: Row) => row.phone === "+254722000000")).toBe(false);
    const storefront = db._tables.get(storefronts)[0];
    expect(storefront.contactsLastSyncedAt).toEqual(NOW);
    expect(storefront.contactsSyncRequestedAt).toBeNull();
  });

  it("filters customers by purchased, with purchase counts", async () => {
    const db = createFakeDb(baseSeed());
    await ensureCustomerWithDb(db, 1, "0712345678", "Wanjiru", "order");
    await recordCustomerPurchaseWithDb(db, 1, "0712345678", 50, NOW);
    await ensureCustomerWithDb(db, 1, "0722000000", "Kamau", "order");
    const all = await listCustomersWithDb(db, 1, {});
    expect(all.purchaseCounts).toEqual({ purchased: 1, neverPurchased: 1 });
    const buyers = await listCustomersWithDb(db, 1, { purchased: true });
    expect(buyers.customers.map(row => row.phone)).toEqual(["+254712345678"]);
    const never = await listCustomersWithDb(db, 1, { purchased: false });
    expect(never.customers.map(row => row.phone)).toEqual(["+254722000000"]);
  });
});

describe("scheduled sales (Phase 13)", () => {
  it("creates a pending sale for a future time and creates the customer", async () => {
    const db = createFakeDb(baseSeed());
    const sale = await createScheduledSaleWithDb(db, 1, {
      customerPhone: "0712345678",
      customerName: "Wanjiru",
      sellerOfferId: 20,
      scheduledFor: FUTURE,
      notes: "Birthday bundle",
    }, NOW);
    expect(sale.status).toBe("PENDING");
    expect(sale.customerPhone).toBe("+254712345678");
    expect(sale.offerName).toBe("1GB Daily");
    expect(sale.offerPriceKes).toBe(50);
    expect(db._tables.get(customers)).toHaveLength(1);
  });

  it("rejects a sale in the past, for a blacklisted customer, or for an unavailable offer", async () => {
    const db = createFakeDb(baseSeed());
    await expect(createScheduledSaleWithDb(db, 1, { customerPhone: "0712345678", sellerOfferId: 20, scheduledFor: PAST }, NOW))
      .rejects.toThrow(/future/);
    await expect(createScheduledSaleWithDb(db, 1, { customerPhone: "0712345678", sellerOfferId: 999, scheduledFor: FUTURE }, NOW))
      .rejects.toThrow(/not available/);

    const blacklisted = await ensureCustomerWithDb(db, 1, "0733000000", null, "order");
    await updateCustomerWithDb(db, 1, { customerId: blacklisted.id, status: "BLACKLISTED" });
    await expect(createScheduledSaleWithDb(db, 1, { customerPhone: "0733000000", sellerOfferId: 20, scheduledFor: FUTURE }, NOW))
      .rejects.toThrow(/blacklisted/);
  });

  it("rejects a duplicate pending sale for the same phone, offer and time", async () => {
    const db = createFakeDb(baseSeed());
    const input = { customerPhone: "0712345678", sellerOfferId: 20, scheduledFor: FUTURE };
    await createScheduledSaleWithDb(db, 1, input, NOW);
    await expect(createScheduledSaleWithDb(db, 1, input, NOW)).rejects.toThrow(/already scheduled/);
    // A different time is fine.
    await createScheduledSaleWithDb(db, 1, { ...input, scheduledFor: new Date("2026-12-06T09:00:00.000Z") }, NOW);
    expect(db._tables.get(scheduledSales)).toHaveLength(2);
  });

  it("cancels a pending sale, and refuses to cancel anything else", async () => {
    const db = createFakeDb(baseSeed());
    const sale = await createScheduledSaleWithDb(db, 1, { customerPhone: "0712345678", sellerOfferId: 20, scheduledFor: FUTURE }, NOW);
    const cancelled = await cancelScheduledSaleWithDb(db, 1, sale.id);
    expect(cancelled.status).toBe("CANCELLED");
    await expect(cancelScheduledSaleWithDb(db, 1, sale.id)).rejects.toThrow(/Only a pending sale/);
    await expect(cancelScheduledSaleWithDb(db, 1, 999)).rejects.toThrow(/not found/);
  });

  it("lists pending and history sales in the right tabs", async () => {
    const db = createFakeDb(baseSeed());
    const sale = await createScheduledSaleWithDb(db, 1, { customerPhone: "0712345678", sellerOfferId: 20, scheduledFor: FUTURE }, NOW);
    await cancelScheduledSaleWithDb(db, 1, sale.id);
    await createScheduledSaleWithDb(db, 1, { customerPhone: "0722000000", sellerOfferId: 20, scheduledFor: FUTURE }, NOW);
    const pending = await listScheduledSalesWithDb(db, 1, "pending");
    const history = await listScheduledSalesWithDb(db, 1, "history");
    expect(pending.map(row => row.customerPhone)).toEqual(["+254722000000"]);
    expect(history.map(row => row.status)).toEqual(["CANCELLED"]);
  });

  it("promotes a due sale: creates an AWAITING_PAYMENT order and asks Daraja to STK Push", async () => {
    const db = createFakeDb(activeSubscriptionSeed());
    const sale = await createScheduledSaleWithDb(db, 1, { customerPhone: "0712345678", sellerOfferId: 20, scheduledFor: FUTURE }, NOW);
    // Make it due by moving its scheduled time into the past (creation
    // validation would reject a past time, so this simulates time passing).
    db._tables.get(scheduledSales)[0].scheduledFor = PAST;

    const initiated: string[] = [];
    const result = await promoteDueScheduledSalesWithDb(db, NOW, {
      initiatePayment: async publicId => { initiated.push(publicId); return { status: "PENDING" }; },
    });
    expect(result).toEqual({ checked: 1, promoted: 1, blocked: 0, failed: 0, at: NOW });
    expect(initiated).toHaveLength(1);

    const orderRows = db._tables.get(orders);
    expect(orderRows).toHaveLength(1);
    expect(orderRows[0].status).toBe("AWAITING_PAYMENT");
    expect(orderRows[0].idempotencyKey).toBe(`scheduled-sale-${sale.id}`);
    expect(orderRows[0].payingPhone).toBe("+254712345678");
    expect(orderRows[0].totalKes).toBe(50);
    const paymentRows = db._tables.get(paymentTransactions);
    expect(paymentRows[0].state).toBe("INITIATED");
    expect(paymentRows[0].provider).toBe("daraja");

    const sales = db._tables.get(scheduledSales);
    expect(sales[0].status).toBe("EXECUTED");
    expect(sales[0].executedOrderId).toBe(orderRows[0].id);
    // No bundle was queued: fulfilment only follows a verified payment.
    expect(db._tables.get(fulfillmentAttempts)).toHaveLength(0);

    // Promoting again is a no-op: the sale is no longer pending and due.
    const second = await promoteDueScheduledSalesWithDb(db, NOW, {
      initiatePayment: async () => ({ status: "PENDING" }),
    });
    expect(second.checked).toBe(0);
    expect(db._tables.get(orders)).toHaveLength(1);
  });

  it("leaves a due sale PENDING with SUBSCRIPTION_REQUIRED when the seller has no USSD access", async () => {
    const db = createFakeDb(baseSeed());
    await createScheduledSaleWithDb(db, 1, { customerPhone: "0712345678", sellerOfferId: 20, scheduledFor: FUTURE }, NOW);
    db._tables.get(scheduledSales)[0].scheduledFor = PAST;

    const result = await promoteDueScheduledSalesWithDb(db, NOW, {
      initiatePayment: async () => { throw new Error("must not be called without USSD access"); },
    });
    expect(result).toEqual({ checked: 1, promoted: 0, blocked: 1, failed: 0, at: NOW });
    const sales = db._tables.get(scheduledSales);
    expect(sales[0].status).toBe("PENDING");
    expect(sales[0].blockedReason).toBe("SUBSCRIPTION_REQUIRED");
    expect(db._tables.get(orders)).toHaveLength(0);
  });

  it("fails a due sale when the customer was blacklisted after scheduling", async () => {
    const db = createFakeDb(activeSubscriptionSeed());
    const sale = await createScheduledSaleWithDb(db, 1, { customerPhone: "0712345678", sellerOfferId: 20, scheduledFor: FUTURE }, NOW);
    const customer = db._tables.get(customers)[0];
    await updateCustomerWithDb(db, 1, { customerId: customer.id, status: "BLACKLISTED" });
    db._tables.get(scheduledSales)[0].scheduledFor = PAST;

    const result = await promoteDueScheduledSalesWithDb(db, NOW, {
      initiatePayment: async () => ({ status: "PENDING" }),
    });
    expect(result.failed).toBe(1);
    const sales = db._tables.get(scheduledSales);
    expect(sales[0].status).toBe("FAILED");
    expect(sales[0].failureReason).toMatch(/blacklisted/);
    expect(db._tables.get(orders)).toHaveLength(0);
    expect(sale.id).toBeGreaterThan(0);
  });

  it("fails a due sale when the payment request cannot be sent, without marking anything paid", async () => {
    const db = createFakeDb(activeSubscriptionSeed());
    await createScheduledSaleWithDb(db, 1, { customerPhone: "0712345678", sellerOfferId: 20, scheduledFor: FUTURE }, NOW);
    db._tables.get(scheduledSales)[0].scheduledFor = PAST;

    const result = await promoteDueScheduledSalesWithDb(db, NOW, {
      initiatePayment: async () => ({ status: "NOT_CONFIGURED", message: "Daraja sandbox credentials are not configured." }),
    });
    expect(result).toEqual({ checked: 1, promoted: 0, blocked: 0, failed: 1, at: NOW });
    const sales = db._tables.get(scheduledSales);
    expect(sales[0].status).toBe("FAILED");
    expect(sales[0].failureReason).toMatch(/Daraja/);
    expect(db._tables.get(orders)[0].status).toBe("AWAITING_PAYMENT");
  });

  it("ignores sales that are not due yet", async () => {
    const db = createFakeDb(activeSubscriptionSeed());
    await createScheduledSaleWithDb(db, 1, { customerPhone: "0712345678", sellerOfferId: 20, scheduledFor: FUTURE }, NOW);
    const result = await promoteDueScheduledSalesWithDb(db, NOW, {
      initiatePayment: async () => ({ status: "PENDING" }),
    });
    expect(result.checked).toBe(0);
    expect(db._tables.get(orders)).toHaveLength(0);
  });
});
