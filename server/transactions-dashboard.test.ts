import { describe, expect, it } from "vitest";
import {
  getSellerDashboardOverviewWithDb,
  listSellerTransactionsWithDb,
} from "./db";
import {
  c2bCallbacks,
  customers,
  ledgerEntries,
  ledgerPostings,
  orderItems,
  orders,
  storefronts,
} from "../drizzle/schema";

// ---------------------------------------------------------------------------
// Minimal in-memory Drizzle stand-in (test file only), copied from the
// Phase 13 test fake with one addition: Parser.parseComparison handles
// Drizzle inArray, which renders as `col in (val, val, ...)`.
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
  // inArray renders its values as a bare array chunk (["QUEUED", "RUNNING"]
  // or [1, 2]), not as Param chunks — expand it into a parenthesised
  // value list so Parser.parseComparison can evaluate `col in (...)`.
  if (Array.isArray(node)) {
    tokens.push({ t: "lparen" });
    for (const item of node) {
      if (item && typeof item === "object" && "value" in item) tokens.push({ t: "val", value: (item as any).value });
      else if (item && typeof item === "object" && Array.isArray((item as any).queryChunks)) chunkTokens(item, tokens);
      else tokens.push({ t: "val", value: item });
    }
    tokens.push({ t: "rparen" });
    return;
  }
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
    if (!right || right.t !== "val") {
      // inArray renders as `col in (val, val, ...)` — collect every value
      // up to the closing paren. (Phase 14 addition: the Phase 13 fake
      // only ever saw a single value here.)
      if (op.op === "in" && right?.t === "lparen") {
        const list: unknown[] = [];
        let token = this.next();
        while (token && token.t !== "rparen") {
          if (token.t === "val") list.push(token.value);
          token = this.next();
        }
        return list.some(item => compareValues(leftValue, item) === 0);
      }
      return false;
    }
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


function baseSeed(): [unknown, Row[]][] {
  return [
    [storefronts, [
      { id: 1, slug: "test-shop", name: "Test Shop", status: "open", c2bShortcode: "400200", tillNumber: "123456" },
      { id: 2, slug: "other-shop", name: "Other Shop", status: "open", c2bShortcode: null, tillNumber: null },
    ]],
    [customers, []],
    [orders, []],
    [orderItems, []],
    [c2bCallbacks, []],
    [ledgerPostings, []],
    [ledgerEntries, []],
  ];
}

// Friday 2026-12-04 10:00 EAT = 07:00 UTC. Nairobi day boundaries:
// today starts 2026-12-03T21:00Z, yesterday 2026-12-02T21:00Z.
const NOW = new Date("2026-12-04T07:00:00.000Z");
const HOUR = 3_600_000;

async function seedOrders(db: any) {
  const table = db._tables.get(orders) as Row[];
  const items = db._tables.get(orderItems) as Row[];
  const customersTable = db._tables.get(customers) as Row[];
  customersTable.push(
    { id: 1, storefrontId: 1, phone: "+254712345678", name: "Wanjiru Mwangi", status: "ACTIVE", totalPurchases: 0, totalSpentKes: 0 },
    { id: 2, storefrontId: 1, phone: "+254722000000", name: "Kamau", status: "ACTIVE", totalPurchases: 0, totalSpentKes: 0 },
  );
  let nextId = 1;
  const add = (overrides: Row) => {
    const row: Row = { id: nextId, publicId: `ORD-${nextId}`, storefrontId: 1, payingPhone: "+254712345678", receivingPhone: "+254712345678", totalKes: 100, status: "FULFILLED", fulfillmentStatus: "SUCCESS", createdAt: new Date(NOW.getTime() - HOUR), updatedAt: new Date(NOW.getTime() - HOUR), ...overrides };
    nextId += 1;
    table.push(row);
    items.push({ id: row.id, orderId: row.id, offerId: 1, productNameSnapshot: "1GB Daily Bundle", categorySnapshot: "Data", valueSnapshot: "1GB", validitySnapshot: "24 hours", unitPriceKes: row.totalKes, quantity: 1, createdAt: row.createdAt });
    return row;
  };
  return {
    // Today (4 Dec EAT): two successful, one processing, one failed.
    paidToday: add({ status: "PAID", fulfillmentStatus: "QUEUED", totalKes: 120, createdAt: new Date("2026-12-04T06:00:00.000Z") }),
    fulfilledToday: add({ status: "FULFILLED", fulfillmentStatus: "SUCCESS", totalKes: 50, createdAt: new Date("2026-12-04T05:00:00.000Z") }),
    awaitingToday: add({ status: "AWAITING_PAYMENT", fulfillmentStatus: "NOT_STARTED", totalKes: 200, createdAt: new Date("2026-12-04T04:00:00.000Z") }),
    failedToday: add({ status: "FAILED", fulfillmentStatus: "FAILED", totalKes: 99, createdAt: new Date("2026-12-04T03:00:00.000Z") }),
    // Yesterday (3 Dec EAT): one successful, one refunded (failed group).
    paidYesterday: add({ status: "PAID", fulfillmentStatus: "SUCCESS", totalKes: 500, receivingPhone: "+254722000000", payingPhone: "+254722000000", createdAt: new Date("2026-12-03T10:00:00.000Z") }),
    refundedYesterday: add({ status: "REFUNDED", fulfillmentStatus: "FAILED", totalKes: 300, createdAt: new Date("2026-12-03T09:00:00.000Z") }),
    // 6 days ago (28 Nov EAT, still inside Last 7 days): one successful.
    paidLastWeek: add({ status: "FULFILLMENT_PROCESSING", fulfillmentStatus: "PROCESSING", totalKes: 1000, createdAt: new Date("2026-11-28T12:00:00.000Z") }),
    // 8 days ago (26 Nov EAT, outside Last 7 days): one successful.
    paidOld: add({ status: "FULFILLED", fulfillmentStatus: "SUCCESS", totalKes: 700, createdAt: new Date("2026-11-26T12:00:00.000Z") }),
    // Another storefront's order — must never leak into storefront 1.
    otherShop: add({ id: 99, publicId: "ORD-99", storefrontId: 2, status: "FULFILLED", totalKes: 9999, createdAt: new Date("2026-12-04T06:30:00.000Z") }),
    // 23:30 EAT on 3 Dec (20:30 UTC) — belongs to yesterday, not today.
    lateNight: add({ status: "PAID", fulfillmentStatus: "SUCCESS", totalKes: 20, createdAt: new Date("2026-12-03T20:30:00.000Z") }),
  };
}

async function seedCallbacks(db: any) {
  const table = db._tables.get(c2bCallbacks) as Row[];
  table.push(
    { id: 1, transId: "T1", transAmount: 120, businessShortCode: "400200", msisdn: "+254712345678", matchState: "UNMATCHED", rawPayload: "{}", createdAt: new Date("2026-12-04T05:30:00.000Z") },
    { id: 2, transId: "T2", transAmount: 50, businessShortCode: "400200", msisdn: "+254712345678", matchState: "UNMATCHED", rawPayload: "{}", createdAt: new Date("2026-12-03T08:00:00.000Z") },
    { id: 3, transId: "T3", transAmount: 500, businessShortCode: "400200", msisdn: "+254722000000", matchState: "MATCHED", matchedOrderId: 5, rawPayload: "{}", createdAt: new Date("2026-12-03T10:00:00.000Z") },
    { id: 4, transId: "T4", transAmount: 75, businessShortCode: "400200", msisdn: "+254733000000", matchState: "AMBIGUOUS", rawPayload: "{}", createdAt: new Date("2026-12-04T02:00:00.000Z") },
    // A different shortcode's unmatched payment is not this shop's.
    { id: 5, transId: "T5", transAmount: 10, businessShortCode: "999999", msisdn: "+254700000000", matchState: "UNMATCHED", rawPayload: "{}", createdAt: new Date("2026-12-04T05:00:00.000Z") },
    // Old unmatched payment, outside Last 7 days.
    { id: 6, transId: "T6", transAmount: 10, businessShortCode: "400200", msisdn: "+254700000000", matchState: "UNMATCHED", rawPayload: "{}", createdAt: new Date("2026-11-20T05:00:00.000Z") },
  );
}

async function seedLedger(db: any) {
  const postings = db._tables.get(ledgerPostings) as Row[];
  const entries = db._tables.get(ledgerEntries) as Row[];
  // Commission charges: 5% of 120 = 6 (today), 5% of 500 = 25 (yesterday),
  // token usage 5 (today). A reversal of the yesterday commission.
  postings.push(
    { id: 1, publicId: "LP-1", sourceType: "order-charge", sourceReference: "ORD-1", storefrontId: 1, memo: "Commission", createdAt: new Date("2026-12-04T06:00:00.000Z") },
    { id: 2, publicId: "LP-2", sourceType: "order-charge", sourceReference: "ORD-5", storefrontId: 1, memo: "Commission", createdAt: new Date("2026-12-03T10:00:00.000Z") },
    { id: 3, publicId: "LP-3", sourceType: "order-charge", sourceReference: "ORD-2", storefrontId: 1, memo: "Token usage", createdAt: new Date("2026-12-04T05:00:00.000Z") },
    { id: 4, publicId: "LP-4", sourceType: "order-charge-reversal", sourceReference: "ORD-5", storefrontId: 1, memo: "Reversal", createdAt: new Date("2026-12-03T11:00:00.000Z") },
    { id: 5, publicId: "LP-5", sourceType: "order-charge", sourceReference: "ORD-99", storefrontId: 2, memo: "Commission", createdAt: new Date("2026-12-04T06:30:00.000Z") },
  );
  entries.push(
    { id: 1, postingId: 1, accountCode: "AR.SELLER.1", direction: "DEBIT", amountKes: 6, createdAt: new Date() },
    { id: 2, postingId: 1, accountCode: "REVENUE.COMMISSION", direction: "CREDIT", amountKes: 6, createdAt: new Date() },
    { id: 3, postingId: 2, accountCode: "AR.SELLER.1", direction: "DEBIT", amountKes: 25, createdAt: new Date() },
    { id: 4, postingId: 2, accountCode: "REVENUE.COMMISSION", direction: "CREDIT", amountKes: 25, createdAt: new Date() },
    { id: 5, postingId: 3, accountCode: "LIABILITY.TOKENS.1", direction: "DEBIT", amountKes: 5, createdAt: new Date() },
    { id: 6, postingId: 3, accountCode: "REVENUE.TOKENS", direction: "CREDIT", amountKes: 5, createdAt: new Date() },
    { id: 7, postingId: 4, accountCode: "AR.SELLER.1", direction: "CREDIT", amountKes: 25, createdAt: new Date() },
    { id: 8, postingId: 4, accountCode: "REVENUE.COMMISSION", direction: "DEBIT", amountKes: 25, createdAt: new Date() },
    { id: 9, postingId: 5, accountCode: "AR.SELLER.2", direction: "DEBIT", amountKes: 499, createdAt: new Date() },
    { id: 10, postingId: 5, accountCode: "REVENUE.COMMISSION", direction: "CREDIT", amountKes: 499, createdAt: new Date() },
  );
}

describe("transactions list (Phase 15)", () => {
  it("returns newest first with items and customer name, tenant-scoped", async () => {
    const db = createFakeDb(baseSeed());
    await seedOrders(db);
    const result = await listSellerTransactionsWithDb(db, 1, {}, NOW);
    expect(result.total).toBe(9);
    expect(result.orders[0]?.publicId).toBe("ORD-1");
    expect(result.orders[0]?.customerName).toBe("Wanjiru Mwangi");
    expect(result.orders[0]?.items[0]?.productNameSnapshot).toBe("1GB Daily Bundle");
    expect(result.orders.map(order => order.publicId)).not.toContain("ORD-99");
    expect(result.counts).toEqual({ ALL: 9, PROCESSING: 1, SUCCESSFUL: 6, FAILED: 2 });
  });

  it("searches by customer name, phone in local form, offer name and amount", async () => {
    const db = createFakeDb(baseSeed());
    await seedOrders(db);
    const byName = await listSellerTransactionsWithDb(db, 1, { search: "wanjiru" }, NOW);
    expect(byName.total).toBe(8);
    const byLocalPhone = await listSellerTransactionsWithDb(db, 1, { search: "0722" }, NOW);
    expect(byLocalPhone.orders.map(order => order.publicId)).toEqual(["ORD-5"]);
    const byOffer = await listSellerTransactionsWithDb(db, 1, { search: "daily bundle" }, NOW);
    expect(byOffer.total).toBe(9);
    const byAmount = await listSellerTransactionsWithDb(db, 1, { search: "500" }, NOW);
    expect(byAmount.orders.map(order => order.publicId)).toEqual(["ORD-5"]);
    const noMatch = await listSellerTransactionsWithDb(db, 1, { search: "zzzz" }, NOW);
    expect(noMatch.total).toBe(0);
    expect(noMatch.counts).toEqual({ ALL: 0, PROCESSING: 0, SUCCESSFUL: 0, FAILED: 0 });
  });

  it("status filter maps order statuses to the APK groups and counts ignore it", async () => {
    const db = createFakeDb(baseSeed());
    await seedOrders(db);
    const successful = await listSellerTransactionsWithDb(db, 1, { status: "SUCCESSFUL" }, NOW);
    expect(successful.total).toBe(6);
    expect(successful.orders.every(order => ["PAID", "FULFILLED", "FULFILLMENT_PROCESSING"].includes(order.status))).toBe(true);
    // Counts are computed before the status filter, so the chips still
    // show the whole window.
    expect(successful.counts).toEqual({ ALL: 9, PROCESSING: 1, SUCCESSFUL: 6, FAILED: 2 });
    const failed = await listSellerTransactionsWithDb(db, 1, { status: "FAILED" }, NOW);
    expect(failed.orders.map(order => order.status).sort()).toEqual(["FAILED", "REFUNDED"]);
    const processing = await listSellerTransactionsWithDb(db, 1, { status: "PROCESSING" }, NOW);
    expect(processing.orders.map(order => order.status)).toEqual(["AWAITING_PAYMENT"]);
  });

  it("time filters use Nairobi day boundaries", async () => {
    const db = createFakeDb(baseSeed());
    await seedOrders(db);
    const today = await listSellerTransactionsWithDb(db, 1, { timeFilter: "TODAY" }, NOW);
    expect(today.orders.map(order => order.publicId).sort()).toEqual(["ORD-1", "ORD-2", "ORD-3", "ORD-4"]);
    const yesterday = await listSellerTransactionsWithDb(db, 1, { timeFilter: "YESTERDAY" }, NOW);
    // Includes the 23:30 EAT order (ORD-10), which is 20:30 UTC.
    expect(yesterday.orders.map(order => order.publicId).sort()).toEqual(["ORD-10", "ORD-5", "ORD-6"]);
    const last7 = await listSellerTransactionsWithDb(db, 1, { timeFilter: "LAST_7_DAYS" }, NOW);
    expect(last7.total).toBe(8);
    expect(last7.orders.map(order => order.publicId)).not.toContain("ORD-8");
    const all = await listSellerTransactionsWithDb(db, 1, { timeFilter: "ALL_TIME" }, NOW);
    expect(all.total).toBe(9);
  });

  it("paginates newest first and clamps page and pageSize", async () => {
    const db = createFakeDb(baseSeed());
    await seedOrders(db);
    const page1 = await listSellerTransactionsWithDb(db, 1, { page: 1, pageSize: 4 }, NOW);
    expect(page1.orders.map(order => order.publicId)).toEqual(["ORD-1", "ORD-2", "ORD-3", "ORD-4"]);
    expect(page1.totalPages).toBe(3);
    const page3 = await listSellerTransactionsWithDb(db, 1, { page: 3, pageSize: 4 }, NOW);
    expect(page3.orders.map(order => order.publicId)).toEqual(["ORD-8"]);
    const beyond = await listSellerTransactionsWithDb(db, 1, { page: 99, pageSize: 4 }, NOW);
    expect(beyond.page).toBe(3);
    expect(beyond.orders).toHaveLength(1);
    const huge = await listSellerTransactionsWithDb(db, 1, { pageSize: 500 }, NOW);
    expect(huge.pageSize).toBe(50);
    expect(huge.orders).toHaveLength(9);
  });
});

describe("dashboard overview (Phase 15)", () => {
  it("counts Success/Failed/Processing/Unmatched for Last 7 days by default", async () => {
    const db = createFakeDb(baseSeed());
    await seedOrders(db);
    await seedCallbacks(db);
    await seedLedger(db);
    const overview = await getSellerDashboardOverviewWithDb(db, 1, {}, NOW);
    expect(overview.timeFilter).toBe("LAST_7_DAYS");
    // Successful: ORD-1, ORD-2, ORD-5, ORD-7, ORD-10 (ORD-8 is 8 days old).
    expect(overview.counts).toEqual({ successful: 5, failed: 2, processing: 1, unmatched: 2, ambiguous: 1, total: 8 });
    expect(overview.hasC2bShortcode).toBe(true);
    // Airtime used = successful order values: 120 + 50 + 500 + 1000 + 20.
    expect(overview.airtimeUsedKes).toBe(1690);
  });

  it("counts Unmatched only from this shop's shortcode and window", async () => {
    const db = createFakeDb(baseSeed());
    await seedOrders(db);
    await seedCallbacks(db);
    const today = await getSellerDashboardOverviewWithDb(db, 1, { timeFilter: "TODAY" }, NOW);
    expect(today.counts.unmatched).toBe(1);
    expect(today.counts.ambiguous).toBe(1);
    const all = await getSellerDashboardOverviewWithDb(db, 1, { timeFilter: "ALL_TIME" }, NOW);
    expect(all.counts.unmatched).toBe(3);
  });

  it("reports zero unmatched and hasC2bShortcode false without a shortcode", async () => {
    const db = createFakeDb(baseSeed());
    await seedOrders(db);
    await seedCallbacks(db);
    const overview = await getSellerDashboardOverviewWithDb(db, 2, { timeFilter: "ALL_TIME" }, NOW);
    expect(overview.counts.unmatched).toBe(0);
    expect(overview.hasC2bShortcode).toBe(false);
  });

  it("nets platform fees from the ledger, removing reversed charges", async () => {
    const db = createFakeDb(baseSeed());
    await seedOrders(db);
    await seedLedger(db);
    const overview = await getSellerDashboardOverviewWithDb(db, 1, {}, NOW);
    // Commission: 6 (today) + 25 (yesterday) − 25 (reversal) = 6.
    // Token usage: 5. The other shop's 499 is never counted.
    expect(overview.platformFees).toEqual({ commissionKes: 6, tokenUsageKes: 5, totalKes: 11 });
    const today = await getSellerDashboardOverviewWithDb(db, 1, { timeFilter: "TODAY" }, NOW);
    expect(today.platformFees).toEqual({ commissionKes: 6, tokenUsageKes: 5, totalKes: 11 });
  });

  it("builds the 7-day weekly chart with zero-filled days", async () => {
    const db = createFakeDb(baseSeed());
    await seedOrders(db);
    const overview = await getSellerDashboardOverviewWithDb(db, 1, {}, NOW);
    expect(overview.weekly).toHaveLength(7);
    expect(overview.weekly[0]?.date).toBe("2026-11-28");
    expect(overview.weekly[6]?.date).toBe("2026-12-04");
    const byDate = new Map(overview.weekly.map(day => [day.date, day]));
    expect(byDate.get("2026-12-04")).toEqual({ date: "2026-12-04", label: "Fri 4 Dec", successfulCount: 2, successfulAmountKes: 170, totalCount: 4 });
    expect(byDate.get("2026-12-03")).toEqual({ date: "2026-12-03", label: "Thu 3 Dec", successfulCount: 2, successfulAmountKes: 520, totalCount: 3 });
    expect(byDate.get("2026-11-28")).toEqual({ date: "2026-11-28", label: "Sat 28 Nov", successfulCount: 1, successfulAmountKes: 1000, totalCount: 1 });
    expect(byDate.get("2026-11-29")).toEqual({ date: "2026-11-29", label: "Sun 29 Nov", successfulCount: 0, successfulAmountKes: 0, totalCount: 0 });
  });

  it("returns the 10 most recent transactions with customer and offer", async () => {
    const db = createFakeDb(baseSeed());
    await seedOrders(db);
    const overview = await getSellerDashboardOverviewWithDb(db, 1, { timeFilter: "ALL_TIME" }, NOW);
    expect(overview.recentTransactions).toHaveLength(9);
    expect(overview.recentTransactions[0]).toMatchObject({
      publicId: "ORD-1",
      customerName: "Wanjiru Mwangi",
      phone: "+254712345678",
      offerName: "1GB Daily Bundle",
      totalKes: 120,
      status: "PAID",
    });
    const kamau = overview.recentTransactions.find(row => row.publicId === "ORD-5");
    expect(kamau?.customerName).toBe("Kamau");
    expect(overview.recentTransactions.map(row => row.publicId)).not.toContain("ORD-99");
  });

  it("TODAY overview matches the TODAY transaction list", async () => {
    const db = createFakeDb(baseSeed());
    await seedOrders(db);
    const overview = await getSellerDashboardOverviewWithDb(db, 1, { timeFilter: "TODAY" }, NOW);
    expect(overview.counts).toEqual({ successful: 2, failed: 1, processing: 1, unmatched: 0, ambiguous: 0, total: 4 });
    expect(overview.airtimeUsedKes).toBe(170);
  });
});
