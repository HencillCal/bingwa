import { describe, expect, it } from "vitest";
import {
  applyDarajaCallbackWithDb,
  applyDarajaC2bCallbackWithDb,
  claimNextDeviceJobWithDb,
  createCustomerOrderWithDb,
  getDeviceStatusWithDb,
  getSellerOrderForResolutionWithDb,
  getSellerSettingsForStorefrontWithDb,
  isAutomationPausedEffectiveWithDb,
  listCustomersWithDb,
  listSellerTransactionsWithDb,
  markOrderDeliveredWithDb,
  queueAutoSmsWithDb,
  queueOrderConfirmationSmsWithDb,
  queueOutcomeSmsWithDb,
  queueWelcomeSmsWithDb,
  recordCustomerPurchaseWithDb,
  reportDeviceJobWithDb,
  reportDevicePermissionsWithDb,
  retryManualReviewOrderWithDb,
  setAutomationPausedWithDb,
  syncDeviceContactsWithDb,
  updateSellerSettingsWithDb,
} from "./db";
import {
  bulkSmsCampaigns,
  bulkSmsRecipients,
  c2bCallbacks,
  catalogueProducts,
  customers,
  deviceLinks,
  fulfillmentAttempts,
  orderItems,
  orders,
  paymentTransactions,
  scheduledSales,
  sellerAutoSms,
  sellerOffers,
  sellerSettings,
  storefronts,
  tokenReservations,
  users,
  ussdPurchases,
  ussdSubscriptions,
  ussdTokenBalances,
  ussdTokenDebits,
} from "../drizzle/schema";
import { STORED_ONLY_SETTING_KEYS } from "../shared/sellerSettings";


// ---------------------------------------------------------------------------
// Minimal in-memory Drizzle stand-in (test file only), copied from the Phase 17 test fake: Parser.parseComparison handles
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
    [users, [{ id: 1, name: "Test Seller", email: "seller@test.co.ke" }]],
    [storefronts, [{
      id: 1, slug: "test-shop", name: "Test Shop", status: "open",
      contactEmail: "orders@test.co.ke", supportPhone: "0712345678",
      tillNumber: "123456", c2bShortcode: "654321",
      contactsSyncRequestedAt: null, contactsLastSyncedAt: null,
      automationPaused: false, automationPausedAt: null,
    }]],
    [deviceLinks, [
      { id: 1, storefrontId: 1, label: "Shop phone", tokenHash: "hash-1", tokenPrefix: "bwd_aaa", status: "active", phoneNumber: "+254712345678", simLabel: null, lastSeenAt: null, permissionState: null, permissionStateUpdatedAt: null },
      { id: 2, storefrontId: 1, label: "Spare phone", tokenHash: "hash-2", tokenPrefix: "bwd_bbb", status: "revoked", phoneNumber: null, simLabel: null, lastSeenAt: null, permissionState: null, permissionStateUpdatedAt: null },
    ]],
    [sellerOffers, [
      { id: 1, storefrontId: 1, productId: 1, priceKes: 50, available: true, confirmationSmsEnabled: false, confirmationSmsTemplate: null, confirmationSmsSimSlot: null },
      { id: 2, storefrontId: 1, productId: 2, priceKes: 22, available: true, confirmationSmsEnabled: true, confirmationSmsTemplate: "Confirmed! You have received {bundle}. Thank you for choosing us.", confirmationSmsSimSlot: null },
    ]],
    [catalogueProducts, [
      { id: 1, name: "1GB Daily", category: "Data", value: "1GB", validity: "24 hours", active: true, ownerStorefrontId: 1 },
      { id: 2, name: "1GB Daily Tunukiwa", category: "Data", value: "1GB", validity: "24 hours", active: true, ownerStorefrontId: 1 },
    ]],
    [ussdSubscriptions, []],
    [ussdTokenBalances, []],
    [ussdPurchases, []],
    [customers, [
      { id: 1, storefrontId: 1, phone: "+254712345678", name: "Test Customer", status: "ACTIVE" },
      { id: 2, storefrontId: 1, phone: "+254712345999", name: "Second Customer", status: "ACTIVE" },
      { id: 3, storefrontId: 1, phone: "+254799995678", name: "Shared Suffix", status: "ACTIVE" },
    ]],
    [scheduledSales, []],
    [bulkSmsCampaigns, []],
    [bulkSmsRecipients, []],
    [sellerSettings, []],
    [orders, []],
    [orderItems, []],
    [paymentTransactions, []],
    [c2bCallbacks, []],
    [sellerAutoSms, []],
    [fulfillmentAttempts, []],
  ];
}

function seedActiveSubscription(db: any): void {
  const now = new Date();
  (db._tables.get(ussdSubscriptions) as Row[]).push({
    id: 1, storefrontId: 1, planCode: "DAILY", status: "ACTIVE",
    startsAt: new Date(now.getTime() - 60_000), expiresAt: new Date(now.getTime() + 86_400_000),
  });
}


describe("stored-only list (Phase 18)", () => {
  it("sender filter is real since Phase 49; week start, signature learning and Eddy Pay stay stored-only", () => {
    expect(STORED_ONLY_SETTING_KEYS).toEqual(["weekStart", "signatureLearningNumber", "eddyPayApiToken"]);
  });

  it("a partial save still resolves the new on-by-default toggles", async () => {
    const db = createFakeDb(baseSeed());
    const saved = await updateSellerSettingsWithDb(db, 1, { ussdTimeoutSeconds: 60 });
    expect(saved.ussdTimeoutSeconds).toBe(60);
    expect(saved.remoteControl).toBe(true);
    expect(saved.cloudSync).toBe(true);
    expect(saved.autoSaveContacts).toBe(true);
  });
});

describe("automatic customer saving", () => {
  const purchaseOpts = { autoSave: true, welcomeSms: false, welcomeSmsText: "" };

  it("creates the customer and records totals when a purchase completes", async () => {
    const db = createFakeDb(baseSeed());
    const customer = await recordCustomerPurchaseWithDb(db, 1, "+254733333333", 100, new Date(), purchaseOpts);
    expect(customer).not.toBeNull();
    expect(customer!.phone).toBe("+254733333333");
    expect(customer!.totalPurchases).toBe(1);
    expect(customer!.totalSpentKes).toBe(100);
    const rows = db._tables.get(customers) as Row[];
    expect(rows.some(row => row.phone === "+254733333333")).toBe(true);
  });

  it("still creates a new customer even if an old caller passes autoSave false", async () => {
    const db = createFakeDb(baseSeed());
    const customer = await recordCustomerPurchaseWithDb(db, 1, "+254733333333", 100, new Date(), { ...purchaseOpts, autoSave: false });
    expect(customer).not.toBeNull();
    const rows = db._tables.get(customers) as Row[];
    expect(rows.some(row => row.phone === "+254733333333")).toBe(true);
  });

  it("updates totals for an existing customer", async () => {
    const db = createFakeDb(baseSeed());
    const customer = await recordCustomerPurchaseWithDb(db, 1, "+254712345678", 50, new Date(), { ...purchaseOpts, autoSave: false });
    expect(customer).not.toBeNull();
    expect(customer!.id).toBe(1);
    expect(customer!.totalPurchases).toBe(1);
    expect(customer!.totalSpentKes).toBe(50);
  });

  it("creates paying and receiving customers at order creation even if the old setting was off", async () => {
    const db = createFakeDb(baseSeed());
    await updateSellerSettingsWithDb(db, 1, { autoSaveContacts: false });
    const created = await createCustomerOrderWithDb(db, {
      storefrontSlug: "test-shop", offerId: 1, quantity: 1,
      payingPhone: "0711111111", receivingPhone: "0722222222", idempotencyKey: "key-auto-off",
    });
    expect(created.reference).toMatch(/^MB-/);
    const rows = db._tables.get(customers) as Row[];
    expect(rows.some(row => row.phone === "+254711111111")).toBe(true);
    expect(rows.some(row => row.phone === "+254722222222")).toBe(true);
  });

  it("creates the customer at order creation by default", async () => {
    const db = createFakeDb(baseSeed());
    const created = await createCustomerOrderWithDb(db, {
      storefrontSlug: "test-shop", offerId: 1, quantity: 1,
      payingPhone: "0711111111", receivingPhone: "0722222222", idempotencyKey: "key-auto-on",
    });
    expect(created.reference).toMatch(/^MB-/);
    const rows = db._tables.get(customers) as Row[];
    expect(rows.some(row => row.phone === "+254722222222")).toBe(true);
  });
});

describe("welcome SMS (Phase 18)", () => {
  it("queues one welcome SMS for a newly created customer, never a second", async () => {
    const db = createFakeDb(baseSeed());
    const opts = { autoSave: true, welcomeSms: true, welcomeSmsText: "Karibu to Test Shop!" };
    await recordCustomerPurchaseWithDb(db, 1, "+254733333333", 100, new Date(), opts);
    await recordCustomerPurchaseWithDb(db, 1, "+254733333333", 50, new Date(), opts);
    const autoSms = db._tables.get(sellerAutoSms) as Row[];
    expect(autoSms).toHaveLength(1);
    expect(autoSms[0].kind).toBe("WELCOME");
    expect(autoSms[0].targetKey).toBe("+254733333333");
    const campaigns = db._tables.get(bulkSmsCampaigns) as Row[];
    expect(campaigns).toHaveLength(1);
    expect(campaigns[0].message).toBe("Karibu to Test Shop!");
    expect(campaigns[0].status).toBe("QUEUED");
    const recipients = db._tables.get(bulkSmsRecipients) as Row[];
    expect(recipients).toHaveLength(1);
    expect(recipients[0].phone).toBe("+254733333333");
    expect(recipients[0].status).toBe("PENDING");
  });

  it("sends nothing when the switch is off or the text is empty", async () => {
    const offDb = createFakeDb(baseSeed());
    await recordCustomerPurchaseWithDb(offDb, 1, "+254733333333", 100, new Date(), { autoSave: true, welcomeSms: false, welcomeSmsText: "Karibu!" });
    expect((offDb._tables.get(sellerAutoSms) as Row[])).toHaveLength(0);
    const emptyDb = createFakeDb(baseSeed());
    await recordCustomerPurchaseWithDb(emptyDb, 1, "+254733333333", 100, new Date(), { autoSave: true, welcomeSms: true, welcomeSmsText: "   " });
    expect((emptyDb._tables.get(sellerAutoSms) as Row[])).toHaveLength(0);
  });

  it("Phase 29 — a contacts sync never creates a customer or a welcome SMS; it only fills a missing name", async () => {
    const db = createFakeDb(baseSeed());
    await updateSellerSettingsWithDb(db, 1, { welcomeSms: true, welcomeSmsText: "Karibu!" });
    const first = await syncDeviceContactsWithDb(db, 1, [{ phone: "0733333333", name: "Synced Person" }]);
    expect(first.created).toBe(0);
    expect(first.skippedUnknown).toBe(1);
    expect((db._tables.get(customers) as Row[]).some(row => row.phone === "+254733333333")).toBe(false);
    expect((db._tables.get(sellerAutoSms) as Row[])).toHaveLength(0);
    const second = await syncDeviceContactsWithDb(db, 1, [{ phone: "0733333333", name: "Synced Person" }]);
    expect(second.created).toBe(0);
    expect((db._tables.get(sellerAutoSms) as Row[])).toHaveLength(0);
  });

  it("queueAutoSms is idempotent per target and never queues for a blacklisted phone", async () => {
    const db = createFakeDb(baseSeed());
    const first = await queueAutoSmsWithDb(db, 1, "WELCOME", "+254712345678", "+254712345678", "Karibu!");
    expect(first.queued).toBe(true);
    const second = await queueAutoSmsWithDb(db, 1, "WELCOME", "+254712345678", "+254712345678", "Karibu!");
    expect(second.queued).toBe(false);
    expect(second.campaignId).toBe(first.campaignId);
    expect((db._tables.get(bulkSmsCampaigns) as Row[])).toHaveLength(1);
    (db._tables.get(customers) as Row[]).push({ id: 9, storefrontId: 1, phone: "+254711111111", name: null, status: "BLACKLISTED" });
    const blocked = await queueAutoSmsWithDb(db, 1, "WELCOME", "+254711111111", "+254711111111", "Karibu!");
    expect(blocked.queued).toBe(false);
    expect((db._tables.get(bulkSmsCampaigns) as Row[])).toHaveLength(1);
  });
});

describe("global auto-confirmation SMS (Phase 18)", () => {
  function seedPaidOrder(db: any, orderId: number, offerId: number, productName: string): void {
    const now = new Date();
    (db._tables.get(orders) as Row[]).push({
      id: orderId, storefrontId: 1, publicId: `MB-ORDER-${orderId}`, userId: null,
      payingPhone: "+254711111111", receivingPhone: "+254722222222", totalKes: 50,
      status: "AWAITING_PAYMENT", fulfillmentStatus: "NOT_STARTED", createdAt: now, idempotencyKey: `key-${orderId}`,
    });
    (db._tables.get(orderItems) as Row[]).push({
      id: orderId, orderId, offerId, productNameSnapshot: productName,
      categorySnapshot: "Data", valueSnapshot: "1GB", validitySnapshot: "24 hours",
      unitPriceKes: 50, quantity: 1,
    });
    (db._tables.get(paymentTransactions) as Row[]).push({
      id: orderId, orderId, provider: "daraja", state: "PENDING", amountKes: 50,
      checkoutRequestId: `ws_CO_${orderId}`, merchantRequestId: null,
    });
  }

  it("Phase 29 — a verified STK payment sends NO confirmation SMS; delivery does, once per order", async () => {
    const db = createFakeDb(baseSeed());
    await updateSellerSettingsWithDb(db, 1, { globalAutoConfirmationSms: true });
    // The offer needs a USSD code so fulfilment queues instead of
    // failing with NO_USSD_CODE.
    (db._tables.get(sellerOffers) as Row[])[0].ussdCode = "*544*1#";
    seedPaidOrder(db, 1, 1, "1GB Daily");
    const callback = {
      checkoutRequestId: "ws_CO_1", merchantRequestId: "m1", resultCode: 0,
      resultDescription: "The service request is processed successfully.",
      receipt: "ABC1234567", amountKes: 50, phone: "+254711111111",
    };
    const first = await applyDarajaCallbackWithDb(db, callback);
    expect(first.status).toBe("SUCCESS");
    const second = await applyDarajaCallbackWithDb(db, callback);
    expect(second.status).toBe("DUPLICATE");
    // Payment is verified, the bundle is not delivered yet: nothing.
    expect((db._tables.get(sellerAutoSms) as Row[])).toHaveLength(0);
    expect((db._tables.get(bulkSmsCampaigns) as Row[])).toHaveLength(0);
    // The executor claimed the queued attempt and reports DELIVERED.
    const attempt = (db._tables.get(fulfillmentAttempts) as Row[])[0];
    expect(attempt.attemptKey).toBe("device-1-1");
    attempt.status = "PROCESSING";
    attempt.deviceLinkId = 1;
    const delivered = await reportDeviceJobWithDb(db, 1, "device-1-1", { status: "DELIVERED", message: null, receipt: null });
    expect(delivered).toMatchObject({ status: "DELIVERED", reused: false });
    expect((db._tables.get(orders) as Row[])[0].status).toBe("FULFILLED");
    const autoSms = db._tables.get(sellerAutoSms) as Row[];
    expect(autoSms).toHaveLength(1);
    expect(autoSms[0].kind).toBe("CONFIRMATION");
    expect(autoSms[0].targetKey).toBe("order:1");
    const campaigns = db._tables.get(bulkSmsCampaigns) as Row[];
    expect(campaigns).toHaveLength(1);
    expect(campaigns[0].message).toBe("Confirmed! You have received 1GB Daily. Thank you for choosing us.");
    // A duplicate delivery report never resends.
    const duplicate = await reportDeviceJobWithDb(db, 1, "device-1-1", { status: "DELIVERED", message: null, receipt: null });
    expect(duplicate.reused).toBe(true);
    expect((db._tables.get(sellerAutoSms) as Row[])).toHaveLength(1);
    expect((db._tables.get(bulkSmsCampaigns) as Row[])).toHaveLength(1);
  });

  it("uses the offer's own confirmation template when the offer has one, sent on delivery", async () => {
    const db = createFakeDb(baseSeed());
    await updateSellerSettingsWithDb(db, 1, { globalAutoConfirmationSms: true });
    (db._tables.get(sellerOffers) as Row[]).find(row => row.id === 2).ussdCode = "*544*2#";
    seedPaidOrder(db, 2, 2, "1GB Daily Tunukiwa");
    const result = await applyDarajaCallbackWithDb(db, {
      checkoutRequestId: "ws_CO_2", merchantRequestId: "m2", resultCode: 0,
      resultDescription: "The service request is processed successfully.",
      receipt: "ABC1234568", amountKes: 50, phone: "+254711111111",
    });
    expect(result.status).toBe("SUCCESS");
    expect((db._tables.get(bulkSmsCampaigns) as Row[])).toHaveLength(0);
    const attempt = (db._tables.get(fulfillmentAttempts) as Row[])[0];
    attempt.status = "PROCESSING";
    attempt.deviceLinkId = 1;
    await reportDeviceJobWithDb(db, 1, attempt.attemptKey, { status: "DELIVERED", message: null, receipt: null });
    const campaigns = db._tables.get(bulkSmsCampaigns) as Row[];
    expect(campaigns).toHaveLength(1);
    expect(campaigns[0].message).toBe("Confirmed! You have received 1GB Daily Tunukiwa. Thank you for choosing us.");
  });

  it("queues nothing for a failed payment or when the switch is off", async () => {
    const failedDb = createFakeDb(baseSeed());
    await updateSellerSettingsWithDb(failedDb, 1, { globalAutoConfirmationSms: true });
    seedPaidOrder(failedDb, 1, 1, "1GB Daily");
    const failed = await applyDarajaCallbackWithDb(failedDb, {
      checkoutRequestId: "ws_CO_1", merchantRequestId: "m1", resultCode: 1,
      resultDescription: "The balance is insufficient.", receipt: null, amountKes: 50, phone: "+254711111111",
    });
    expect(failed.status).toBe("FAILED");
    expect((failedDb._tables.get(sellerAutoSms) as Row[])).toHaveLength(0);
    const offDb = createFakeDb(baseSeed());
    seedPaidOrder(offDb, 1, 1, "1GB Daily");
    const off = await applyDarajaCallbackWithDb(offDb, {
      checkoutRequestId: "ws_CO_1", merchantRequestId: "m1", resultCode: 0,
      resultDescription: "The service request is processed successfully.",
      receipt: "ABC1234567", amountKes: 50, phone: "+254711111111",
    });
    expect(off.status).toBe("SUCCESS");
    expect((offDb._tables.get(sellerAutoSms) as Row[])).toHaveLength(0);
  });

  it("queues a confirmation after a matched C2B till payment is DELIVERED, and none when unmatched", async () => {
    const db = createFakeDb(baseSeed());
    await updateSellerSettingsWithDb(db, 1, { globalAutoConfirmationSms: true });
    (db._tables.get(sellerOffers) as Row[])[0].ussdCode = "*544*1#";
    seedPaidOrder(db, 1, 1, "1GB Daily");
    const matched = await applyDarajaC2bCallbackWithDb(db, {
      transactionType: "Pay Bill", transId: "C2B-1", transTime: "20261204120000",
      transAmount: 50, businessShortCode: "654321", billRefNumber: null,
      invoiceNumber: null, msisdn: "+254711111111", raw: "{}",
    });
    expect(matched.status).toBe("MATCHED");
    // Matched payment, bundle not delivered yet: still nothing.
    expect((db._tables.get(sellerAutoSms) as Row[])).toHaveLength(0);
    const duplicate = await applyDarajaC2bCallbackWithDb(db, {
      transactionType: "Pay Bill", transId: "C2B-1", transTime: "20261204120000",
      transAmount: 50, businessShortCode: "654321", billRefNumber: null,
      invoiceNumber: null, msisdn: "+254711111111", raw: "{}",
    });
    expect(duplicate.status).toBe("DUPLICATE");
    expect((db._tables.get(sellerAutoSms) as Row[])).toHaveLength(0);
    const attempt = (db._tables.get(fulfillmentAttempts) as Row[])[0];
    attempt.status = "PROCESSING";
    attempt.deviceLinkId = 1;
    await reportDeviceJobWithDb(db, 1, attempt.attemptKey, { status: "DELIVERED", message: null, receipt: null });
    expect((db._tables.get(sellerAutoSms) as Row[])).toHaveLength(1);

    const unmatchedDb = createFakeDb(baseSeed());
    await updateSellerSettingsWithDb(unmatchedDb, 1, { globalAutoConfirmationSms: true });
    const unmatched = await applyDarajaC2bCallbackWithDb(unmatchedDb, {
      transactionType: "Pay Bill", transId: "C2B-9", transTime: "20261204120000",
      transAmount: 999, businessShortCode: "654321", billRefNumber: null,
      invoiceNumber: null, msisdn: "+254799999999", raw: "{}",
    });
    expect(unmatched.status).toBe("UNMATCHED");
    expect((unmatchedDb._tables.get(sellerAutoSms) as Row[])).toHaveLength(0);
  });

  it("queues nothing when Process Paybill Sales is off (payment is IGNORED)", async () => {
    const db = createFakeDb(baseSeed());
    await updateSellerSettingsWithDb(db, 1, { globalAutoConfirmationSms: true, processPaybillSales: false });
    seedPaidOrder(db, 1, 1, "1GB Daily");
    const result = await applyDarajaC2bCallbackWithDb(db, {
      transactionType: "Pay Bill", transId: "C2B-2", transTime: "20261204120000",
      transAmount: 50, businessShortCode: "654321", billRefNumber: null,
      invoiceNumber: null, msisdn: "+254711111111", raw: "{}",
    });
    expect(result.status).toBe("IGNORED");
    expect((db._tables.get(sellerAutoSms) as Row[])).toHaveLength(0);
  });

  it("sends nothing on delivery when the switch is off", async () => {
    const db = createFakeDb(baseSeed());
    (db._tables.get(sellerOffers) as Row[])[0].ussdCode = "*544*1#";
    seedPaidOrder(db, 1, 1, "1GB Daily");
    await applyDarajaCallbackWithDb(db, {
      checkoutRequestId: "ws_CO_1", merchantRequestId: "m1", resultCode: 0,
      resultDescription: "The service request is processed successfully.",
      receipt: "ABC1234567", amountKes: 50, phone: "+254711111111",
    });
    const attempt = (db._tables.get(fulfillmentAttempts) as Row[])[0];
    attempt.status = "PROCESSING";
    attempt.deviceLinkId = 1;
    await reportDeviceJobWithDb(db, 1, "device-1-1", { status: "DELIVERED", message: null, receipt: null });
    expect((db._tables.get(orders) as Row[])[0].status).toBe("FULFILLED");
    expect((db._tables.get(sellerAutoSms) as Row[])).toHaveLength(0);
  });
});

describe("unknown outcome and manual-review resolution (Phase 29)", () => {
  function seedManualReviewOrder(db: any, orderId: number): void {
    const now = new Date();
    (db._tables.get(orders) as Row[]).push({
      id: orderId, storefrontId: 1, publicId: `MB-ORDER-${orderId}`, userId: null,
      payingPhone: "+254711111111", receivingPhone: "+254722222222", totalKes: 50,
      status: "MANUAL_REVIEW", fulfillmentStatus: "UNKNOWN", createdAt: now, idempotencyKey: `key-${orderId}`,
    });
    (db._tables.get(orderItems) as Row[]).push({
      id: orderId, orderId, offerId: 1, productNameSnapshot: "1GB Daily",
      categorySnapshot: "Data", valueSnapshot: "1GB", validitySnapshot: "24 hours",
      unitPriceKes: 50, quantity: 1,
    });
    (db._tables.get(paymentTransactions) as Row[]).push({
      id: orderId, orderId, provider: "daraja", state: "SUCCESS", amountKes: 50,
      checkoutRequestId: `ws_CO_${orderId}`, merchantRequestId: null, providerReference: "ABC1234567",
    });
    (db._tables.get(fulfillmentAttempts) as Row[]).push({
      id: orderId, orderId, storefrontId: 1, attemptKey: `device-${orderId}-1`,
      provider: "device-ussd", status: "UNKNOWN", deviceLinkId: 1,
      errorMessage: "USSD outcome could not be confirmed.",
    });
  }

  function seedPaidOrderWithAttempt(db: any, orderId: number): void {
    (db._tables.get(sellerOffers) as Row[])[0].ussdCode = "*544*1#";
    (db._tables.get(orders) as Row[]).push({
      id: orderId, storefrontId: 1, publicId: `MB-ORDER-${orderId}`, userId: null,
      payingPhone: "+254711111111", receivingPhone: "+254722222222", totalKes: 50,
      status: "AWAITING_PAYMENT", fulfillmentStatus: "NOT_STARTED", createdAt: new Date(), idempotencyKey: `key-${orderId}`,
    });
    (db._tables.get(orderItems) as Row[]).push({
      id: orderId, orderId, offerId: 1, productNameSnapshot: "1GB Daily",
      categorySnapshot: "Data", valueSnapshot: "1GB", validitySnapshot: "24 hours",
      unitPriceKes: 50, quantity: 1,
    });
    (db._tables.get(paymentTransactions) as Row[]).push({
      id: orderId, orderId, provider: "daraja", state: "PENDING", amountKes: 50,
      checkoutRequestId: `ws_CO_${orderId}`, merchantRequestId: null,
    });
  }

  async function payOrder(db: any, orderId: number): Promise<void> {
    const result = await applyDarajaCallbackWithDb(db, {
      checkoutRequestId: `ws_CO_${orderId}`, merchantRequestId: "m1", resultCode: 0,
      resultDescription: "The service request is processed successfully.",
      receipt: "ABC1234567", amountKes: 50, phone: "+254711111111",
    });
    expect(result.status).toBe("SUCCESS");
  }

  it("UNKNOWN sends the honest checking SMS, never a delivery confirmation", async () => {
    const db = createFakeDb(baseSeed());
    await updateSellerSettingsWithDb(db, 1, { globalAutoConfirmationSms: true });
    seedPaidOrderWithAttempt(db, 1);
    await payOrder(db, 1);
    expect((db._tables.get(sellerAutoSms) as Row[])).toHaveLength(0);
    const attempt = (db._tables.get(fulfillmentAttempts) as Row[])[0];
    attempt.status = "PROCESSING";
    attempt.deviceLinkId = 1;
    const reported = await reportDeviceJobWithDb(db, 1, "device-1-1", { status: "UNKNOWN", message: "USSD outcome could not be confirmed.", receipt: null });
    expect(reported).toMatchObject({ status: "UNKNOWN", reused: false });
    const order = (db._tables.get(orders) as Row[])[0];
    expect(order.status).toBe("MANUAL_REVIEW");
    expect(order.fulfillmentStatus).toBe("UNKNOWN");
    const autoSms = db._tables.get(sellerAutoSms) as Row[];
    expect(autoSms).toHaveLength(1);
    expect(autoSms[0].kind).toBe("CHECKING");
    expect(autoSms[0].targetKey).toBe("order:1");
    const campaigns = db._tables.get(bulkSmsCampaigns) as Row[];
    expect(campaigns).toHaveLength(1);
    expect(campaigns[0].message).toBe("We have received your payment for 1GB Daily. We are checking your order and will confirm once your bundle is sent. Thank you for choosing us.");
    expect(campaigns[0].message).not.toContain("You have received");
    // A repeated UNKNOWN report never queues a second checking SMS.
    await reportDeviceJobWithDb(db, 1, "device-1-1", { status: "UNKNOWN", message: "USSD outcome could not be confirmed.", receipt: null });
    expect((db._tables.get(sellerAutoSms) as Row[])).toHaveLength(1);
  });

  it("UNKNOWN sends nothing when the switch is off", async () => {
    const db = createFakeDb(baseSeed());
    seedPaidOrderWithAttempt(db, 1);
    await payOrder(db, 1);
    const attempt = (db._tables.get(fulfillmentAttempts) as Row[])[0];
    attempt.status = "PROCESSING";
    attempt.deviceLinkId = 1;
    await reportDeviceJobWithDb(db, 1, "device-1-1", { status: "UNKNOWN", message: null, receipt: null });
    expect((db._tables.get(sellerAutoSms) as Row[])).toHaveLength(0);
  });

  it("UNKNOWN then retry then DELIVERED sends both messages, each once, on a fresh attempt", async () => {
    const db = createFakeDb(baseSeed());
    await updateSellerSettingsWithDb(db, 1, { globalAutoConfirmationSms: true });
    seedPaidOrderWithAttempt(db, 1);
    await payOrder(db, 1);
    const firstAttempt = (db._tables.get(fulfillmentAttempts) as Row[])[0];
    firstAttempt.status = "PROCESSING";
    firstAttempt.deviceLinkId = 1;
    await reportDeviceJobWithDb(db, 1, "device-1-1", { status: "UNKNOWN", message: null, receipt: null });
    expect((db._tables.get(sellerAutoSms) as Row[])).toHaveLength(1);
    const retried = await retryManualReviewOrderWithDb(db, 1, 1);
    expect(retried).toMatchObject({ orderId: 1, publicId: "MB-ORDER-1", queued: true, reused: false, attemptKey: "device-1-2" });
    const attempts = db._tables.get(fulfillmentAttempts) as Row[];
    expect(attempts).toHaveLength(2);
    const secondAttempt = attempts.find(row => row.attemptKey === "device-1-2")!;
    secondAttempt.status = "PROCESSING";
    secondAttempt.deviceLinkId = 1;
    await reportDeviceJobWithDb(db, 1, "device-1-2", { status: "DELIVERED", message: null, receipt: null });
    expect((db._tables.get(orders) as Row[])[0].status).toBe("FULFILLED");
    const autoSms = db._tables.get(sellerAutoSms) as Row[];
    expect(autoSms.map(row => row.kind).sort()).toEqual(["CHECKING", "CONFIRMATION"]);
    const campaigns = db._tables.get(bulkSmsCampaigns) as Row[];
    expect(campaigns).toHaveLength(2);
  });

  it("retry refuses orders that are not in manual review or have no verified payment", async () => {
    const db = createFakeDb(baseSeed());
    seedPaidOrderWithAttempt(db, 1);
    await payOrder(db, 1);
    await expect(retryManualReviewOrderWithDb(db, 1, 1)).rejects.toThrow(/Only an order in manual review or failed/);
    await expect(retryManualReviewOrderWithDb(db, 1, 999)).rejects.toThrow(/Order not found/);
    const unpaidDb = createFakeDb(baseSeed());
    seedManualReviewOrder(unpaidDb, 1);
    (unpaidDb._tables.get(paymentTransactions) as Row[])[0].state = "FAILED";
    await expect(retryManualReviewOrderWithDb(unpaidDb, 1, 1)).rejects.toThrow(/no verified payment/);
    await expect(markOrderDeliveredWithDb(unpaidDb, 1, 1, 1)).rejects.toThrow(/no verified payment/);
  });

  it("mark as delivered records who and when, closes the attempt, and sends the confirmation once", async () => {
    const db = createFakeDb(baseSeed());
    await updateSellerSettingsWithDb(db, 1, { globalAutoConfirmationSms: true });
    seedManualReviewOrder(db, 1);
    const result = await markOrderDeliveredWithDb(db, 1, 7, 1);
    expect(result).toMatchObject({ orderId: 1, publicId: "MB-ORDER-1", status: "FULFILLED", fulfillmentStatus: "SUCCESS" });
    expect(result.manualDeliveredAt).toBeInstanceOf(Date);
    const order = (db._tables.get(orders) as Row[])[0];
    expect(order.manualDeliveredByUserId).toBe(7);
    expect(order.manualDeliveredAt).toEqual(result.manualDeliveredAt);
    const attempt = (db._tables.get(fulfillmentAttempts) as Row[])[0];
    expect(attempt.status).toBe("MANUAL_REVIEW");
    const autoSms = db._tables.get(sellerAutoSms) as Row[];
    expect(autoSms).toHaveLength(1);
    expect(autoSms[0].kind).toBe("CONFIRMATION");
    // A second mark is refused: the order is already resolved.
    await expect(markOrderDeliveredWithDb(db, 1, 7, 1)).rejects.toThrow(/Only an order in manual review or failed/);
    expect((db._tables.get(sellerAutoSms) as Row[])).toHaveLength(1);
  });

  it("mark as delivered sends nothing when the switch is off and charges no token", async () => {
    const db = createFakeDb(baseSeed());
    seedManualReviewOrder(db, 1);
    await markOrderDeliveredWithDb(db, 1, 7, 1);
    expect((db._tables.get(orders) as Row[])[0].status).toBe("FULFILLED");
    expect((db._tables.get(sellerAutoSms) as Row[])).toHaveLength(0);
    expect((db._tables.get(ussdTokenDebits) as Row[] | undefined) ?? []).toHaveLength(0);
    expect((db._tables.get(tokenReservations) as Row[] | undefined) ?? []).toHaveLength(0);
  });

  it("the seller's own order resolves, and another shop's order is not found", async () => {
    const db = createFakeDb(baseSeed());
    seedManualReviewOrder(db, 1);
    const own = await getSellerOrderForResolutionWithDb(db, 1, "MB-ORDER-1");
    expect(own).toMatchObject({ id: 1, publicId: "MB-ORDER-1", status: "MANUAL_REVIEW", fulfillmentStatus: "UNKNOWN", paymentState: "SUCCESS" });
    await expect(getSellerOrderForResolutionWithDb(db, 2, "MB-ORDER-1")).rejects.toThrow(/Order not found/);
    await expect(getSellerOrderForResolutionWithDb(db, 1, "MB-NOPE-1234")).rejects.toThrow(/Order not found/);
  });

  it("the orders list and the resolution view show the exact screen the phone last saw", async () => {
    const db = createFakeDb(baseSeed());
    seedManualReviewOrder(db, 1);
    const listed = await listSellerTransactionsWithDb(db, 1, {});
    expect(listed.orders).toHaveLength(1);
    expect(listed.orders[0].latestAttemptError).toBe("USSD outcome could not be confirmed.");
    const resolution = await getSellerOrderForResolutionWithDb(db, 1, "MB-ORDER-1");
    expect(resolution.latestAttempt).toMatchObject({ attemptKey: "device-1-1", status: "UNKNOWN", errorMessage: "USSD outcome could not be confirmed." });
    // A newer attempt replaces the screen shown: the seller always sees the latest one.
    (db._tables.get(fulfillmentAttempts) as Row[]).push({
      id: 2, orderId: 1, storefrontId: 1, attemptKey: "device-1-2",
      provider: "device-ussd", status: "FAILED", deviceLinkId: 1,
      errorMessage: "Invalid choice. Try again.",
      createdAt: new Date(Date.now() + 60_000),
    });
    const listedAgain = await listSellerTransactionsWithDb(db, 1, {});
    expect(listedAgain.orders[0].latestAttemptError).toBe("Invalid choice. Try again.");
    const resolutionAgain = await getSellerOrderForResolutionWithDb(db, 1, "MB-ORDER-1");
    expect(resolutionAgain.latestAttempt).toMatchObject({ attemptKey: "device-1-2", status: "FAILED", errorMessage: "Invalid choice. Try again." });
  });

  it("the device status reports available vs held tokens", async () => {
    const db = createFakeDb(baseSeed());
    (db._tables.get(ussdTokenBalances) as Row[]).push({ id: 1, storefrontId: 1, balance: 150 });
    db._tables.set(tokenReservations, [
      { id: 1, storefrontId: 1, attemptKey: "device-1-1", tokens: 1, status: "HELD" },
      { id: 2, storefrontId: 1, attemptKey: "device-1-2", tokens: 1, status: "RELEASED" },
    ]);
    const status = await getDeviceStatusWithDb(db, 1);
    expect(status.ussdAccess).toMatchObject({ tokenBalance: 150, reservedTokens: 1, availableTokens: 149 });
  });
});

describe("masked number resolution in search (Phase 18)", () => {
  it("resolves a masked customer query only when the setting is on", async () => {
    const db = createFakeDb(baseSeed());
    const off = await listCustomersWithDb(db, 1, { search: "07123***678" }, { resolveMasked: false });
    expect(off.customers).toHaveLength(0);
    const on = await listCustomersWithDb(db, 1, { search: "07123***678" }, { resolveMasked: true });
    expect(on.customers.map(customer => customer.id)).toEqual([1]);
  });

  it("never resolves an ambiguous mask, even with the setting on", async () => {
    const db = createFakeDb(baseSeed());
    // Both 0712345678 and 0799995678 start with 07 and end with 678.
    const result = await listCustomersWithDb(db, 1, { search: "07***678" }, { resolveMasked: true });
    expect(result.customers).toHaveLength(0);
    // A plain (unmasked) search still works exactly as before.
    const plain = await listCustomersWithDb(db, 1, { search: "0712" }, { resolveMasked: false });
    expect(plain.customers.length).toBeGreaterThan(0);
  });

  it("resolves a masked transaction query against either phone", async () => {
    const db = createFakeDb(baseSeed());
    const now = new Date();
    (db._tables.get(orders) as Row[]).push(
      { id: 1, storefrontId: 1, publicId: "MB-1", payingPhone: "+254711111111", receivingPhone: "+254712345678", totalKes: 50, status: "PAID", fulfillmentStatus: "DELIVERED", createdAt: now },
      { id: 2, storefrontId: 1, publicId: "MB-2", payingPhone: "+254711111111", receivingPhone: "+254712345999", totalKes: 22, status: "PAID", fulfillmentStatus: "DELIVERED", createdAt: now },
    );
    (db._tables.get(orderItems) as Row[]).push(
      { id: 1, orderId: 1, offerId: 1, productNameSnapshot: "1GB Daily", categorySnapshot: "Data", valueSnapshot: "1GB", validitySnapshot: "24 hours", unitPriceKes: 50, quantity: 1 },
      { id: 2, orderId: 2, offerId: 1, productNameSnapshot: "1GB Daily", categorySnapshot: "Data", valueSnapshot: "1GB", validitySnapshot: "24 hours", unitPriceKes: 22, quantity: 1 },
    );
    const on = await listSellerTransactionsWithDb(db, 1, { search: "07123***678" }, now, { resolveMasked: true });
    expect(on.orders.map(order => order.id)).toEqual([1]);
    const off = await listSellerTransactionsWithDb(db, 1, { search: "07123***678" }, now, { resolveMasked: false });
    expect(off.orders).toHaveLength(0);
  });
});

describe("remote control gate (Phase 18)", () => {
  it("a pause still blocks job claiming while Remote Control is on (the default)", async () => {
    const db = createFakeDb(baseSeed());
    await setAutomationPausedWithDb(db, 1, true);
    const result = await claimNextDeviceJobWithDb(db, 1);
    expect(result.blockedReason).toBe("AUTOMATION_PAUSED");
    expect(result.job).toBeNull();
  });

  it("a pause is ignored while Remote Control is off — the website cannot pause the phone", async () => {
    const db = createFakeDb(baseSeed());
    await updateSellerSettingsWithDb(db, 1, { remoteControl: false });
    await setAutomationPausedWithDb(db, 1, true);
    const result = await claimNextDeviceJobWithDb(db, 1);
    // No subscription is seeded, so the subscription gate is what
    // answers — the point is the pause gate no longer does.
    expect(result.blockedReason).toBe("SUBSCRIPTION_REQUIRED");
    expect(await isAutomationPausedEffectiveWithDb(db, 1)).toBe(false);
  });

  it("device status reports the effective pause, not the raw flag", async () => {
    const db = createFakeDb(baseSeed());
    await setAutomationPausedWithDb(db, 1, true);
    const paused = await getDeviceStatusWithDb(db, 1);
    expect(paused.automationPaused).toBe(true);
    expect(paused.settings.remoteControl).toBe(true);
    await updateSellerSettingsWithDb(db, 1, { remoteControl: false });
    const unpaused = await getDeviceStatusWithDb(db, 1);
    expect(unpaused.automationPaused).toBe(false);
    expect(unpaused.settings.remoteControl).toBe(false);
  });
});

describe("cloud sync gate (Phase 18)", () => {
  it("rejects contacts uploads and permission reports while Cloud Sync is off", async () => {
    const db = createFakeDb(baseSeed());
    await updateSellerSettingsWithDb(db, 1, { cloudSync: false });
    await expect(syncDeviceContactsWithDb(db, 1, [{ phone: "0733333333", name: "No Sync" }]))
      .rejects.toThrow(/Cloud sync is off/);
    await expect(reportDevicePermissionsWithDb(db, 1, { accessibility: true }))
      .rejects.toThrow(/Cloud sync is off/);
    expect((db._tables.get(customers) as Row[]).some(row => row.phone === "+254733333333")).toBe(false);
  });

  it("accepts both uploads while Cloud Sync is on (the default)", async () => {
    const db = createFakeDb(baseSeed());
    const synced = await syncDeviceContactsWithDb(db, 1, [{ phone: "0733333333", name: "Synced Person" }]);
    // Phase 29 — the upload is accepted, but the unknown phone is
    // skipped, never imported as a customer.
    expect(synced.created).toBe(0);
    expect(synced.skippedUnknown).toBe(1);
    expect((db._tables.get(customers) as Row[]).some(row => row.phone === "+254733333333")).toBe(false);
    const reported = await reportDevicePermissionsWithDb(db, 1, { accessibility: true, callPhone: true });
    expect(reported).toEqual({ success: true });
    const link = (db._tables.get(deviceLinks) as Row[])[0];
    expect(JSON.parse(link.permissionState).accessibility).toBe(true);
  });
});


describe("customer outcome messages (Phase 47)", () => {
  it("defaults off: nothing queued until the seller enables an outcome", async () => {
    const db = createFakeDb(baseSeed());
    const result = await queueOutcomeSmsWithDb(db, 1, "FAILED", "order:9", "+254712345678", { bundle: "1GB Daily", amount: 50 });
    expect(result.queued).toBe(false);
    expect(db._tables.get(sellerAutoSms) as Row[]).toHaveLength(0);
  });

  it("queues once per target with placeholders filled when enabled", async () => {
    const db = createFakeDb(baseSeed());
    await updateSellerSettingsWithDb(db, 1, {
      failedSms: true,
      failedSmsText: "Sorry, {bundle} for KES {amount} could not be sent to {phone}.",
    });
    const first = await queueOutcomeSmsWithDb(db, 1, "FAILED", "order:9", "+254712345678", { bundle: "1GB Daily", amount: 50 });
    const second = await queueOutcomeSmsWithDb(db, 1, "FAILED", "order:9", "+254712345678", { bundle: "1GB Daily", amount: 50 });
    expect(first.queued).toBe(true);
    expect(second.queued).toBe(false);
    const campaigns = db._tables.get(bulkSmsCampaigns) as Row[];
    expect(campaigns).toHaveLength(1);
    expect(campaigns[0].message).toBe("Sorry, 1GB Daily for KES 50 could not be sent to +254712345678.");
    expect((db._tables.get(sellerAutoSms) as Row[])[0].kind).toBe("FAILED");
  });

  it("rejects over-long outcome templates", async () => {
    const db = createFakeDb(baseSeed());
    await expect(updateSellerSettingsWithDb(db, 1, { failedSmsText: "x".repeat(501) })).rejects.toThrow(/500/);
  });
});
