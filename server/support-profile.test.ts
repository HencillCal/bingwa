import { describe, expect, it } from "vitest";
import {
  claimNextDeviceJobWithDb,
  getSellerProfileWithDb,
  getSetupGuideWithDb,
  isAutomationPausedWithDb,
  nextBulkSmsBatchWithDb,
  promoteDueScheduledSalesWithDb,
  setAutomationPausedWithDb,
} from "./db";
import {
  bulkSmsCampaigns,
  bulkSmsRecipients,
  catalogueProducts,
  customers,
  deviceLinks,
  sellerOffers,
  scheduledSales,
  storefronts,
  users,
  ussdSubscriptions,
  ussdTokenBalances,
} from "../drizzle/schema";


// ---------------------------------------------------------------------------
// Minimal in-memory Drizzle stand-in (test file only), copied from the Phase 16 test fake with one addition: Parser.parseComparison handles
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
    [sellerOffers, [{ id: 1, storefrontId: 1, productId: 1, priceKes: 50, available: true }]],
    [catalogueProducts, [{ id: 1, name: "1GB Daily", category: "Data", value: "1GB", validity: "24 hours", active: true }]],
    [ussdSubscriptions, []],
    [ussdTokenBalances, []],
    [customers, [{ id: 1, storefrontId: 1, phone: "+254712345678", name: "Test Customer", status: "ACTIVE" }]],
    [scheduledSales, []],
    [bulkSmsCampaigns, []],
    [bulkSmsRecipients, []],
  ];
}

function seedActiveSubscription(db: any): void {
  const now = new Date();
  (db._tables.get(ussdSubscriptions) as Row[]).push({
    id: 1, storefrontId: 1, planCode: "DAILY", status: "ACTIVE",
    startsAt: new Date(now.getTime() - 60_000), expiresAt: new Date(now.getTime() + 86_400_000),
  });
}

describe("automation pause flag (Phase 17)", () => {
  it("starts unpaused, pauses with a timestamp, and clears it on resume", async () => {
    const db = createFakeDb(baseSeed());
    expect(await isAutomationPausedWithDb(db, 1)).toBe(false);
    const pausedAt = new Date("2026-12-04T10:00:00Z");
    const paused = await setAutomationPausedWithDb(db, 1, true, pausedAt);
    expect(paused.automationPaused).toBe(true);
    expect(paused.automationPausedAt).toEqual(pausedAt);
    expect(await isAutomationPausedWithDb(db, 1)).toBe(true);
    const resumed = await setAutomationPausedWithDb(db, 1, false);
    expect(resumed.automationPaused).toBe(false);
    expect(resumed.automationPausedAt).toBe(null);
    expect(await isAutomationPausedWithDb(db, 1)).toBe(false);
  });

  it("is per-storefront: pausing shop 1 never pauses shop 2", async () => {
    const db = createFakeDb(baseSeed());
    (db._tables.get(storefronts) as Row[]).push({
      id: 2, slug: "other-shop", name: "Other Shop", status: "open",
      automationPaused: false, automationPausedAt: null,
    });
    await setAutomationPausedWithDb(db, 1, true);
    expect(await isAutomationPausedWithDb(db, 1)).toBe(true);
    expect(await isAutomationPausedWithDb(db, 2)).toBe(false);
  });
});

describe("seller profile (Phase 17)", () => {
  it("returns the user, the storefront and the active device count", async () => {
    const db = createFakeDb(baseSeed());
    const profile = await getSellerProfileWithDb(db, 1, 1);
    expect(profile.user).toEqual({ name: "Test Seller", email: "seller@test.co.ke" });
    expect(profile.storefront.name).toBe("Test Shop");
    expect(profile.storefront.slug).toBe("test-shop");
    expect(profile.storefront.tillNumber).toBe("123456");
    expect(profile.storefront.automationPaused).toBe(false);
    // One active link, one revoked.
    expect(profile.activeDeviceCount).toBe(1);
  });

  it("reflects a pause set through the mutation", async () => {
    const db = createFakeDb(baseSeed());
    await setAutomationPausedWithDb(db, 1, true, new Date("2026-12-04T10:00:00Z"));
    const profile = await getSellerProfileWithDb(db, 1, 1);
    expect(profile.storefront.automationPaused).toBe(true);
    expect(profile.storefront.automationPausedAt).toEqual(new Date("2026-12-04T10:00:00Z"));
  });
});

describe("pause blocks job claiming (Phase 17)", () => {
  it("returns AUTOMATION_PAUSED with no job while paused", async () => {
    const db = createFakeDb(baseSeed());
    await setAutomationPausedWithDb(db, 1, true);
    const result = await claimNextDeviceJobWithDb(db, 1);
    expect(result.job).toBe(null);
    expect(result.blockedReason).toBe("AUTOMATION_PAUSED");
  });

  it("pause wins over an active subscription — a paused shop stays paused", async () => {
    const db = createFakeDb(baseSeed());
    seedActiveSubscription(db);
    await setAutomationPausedWithDb(db, 1, true);
    const result = await claimNextDeviceJobWithDb(db, 1);
    expect(result.blockedReason).toBe("AUTOMATION_PAUSED");
  });

  it("resuming unblocks the pause gate (the subscription gate then applies)", async () => {
    const db = createFakeDb(baseSeed());
    await setAutomationPausedWithDb(db, 1, true);
    await setAutomationPausedWithDb(db, 1, false);
    const result = await claimNextDeviceJobWithDb(db, 1);
    expect(result.blockedReason).toBe("SUBSCRIPTION_REQUIRED");
  });
});

describe("pause blocks bulk SMS batches (Phase 17)", () => {
  function seedCampaign(db: any): void {
    (db._tables.get(bulkSmsCampaigns) as Row[]).push({
      id: 1, storefrontId: 1, message: "Hi!", templateKey: null, recipientFilter: "ALL",
      recipientCount: 1, simSlot: "AUTO", status: "QUEUED", sentCount: 0, failedCount: 0,
    });
    (db._tables.get(bulkSmsRecipients) as Row[]).push({
      id: 1, campaignId: 1, customerId: null, phone: "+254712345678",
      status: "PENDING", error: null, sentAt: null,
    });
  }

  it("returns no batch while paused and leaves the campaign QUEUED", async () => {
    const db = createFakeDb(baseSeed());
    seedCampaign(db);
    await setAutomationPausedWithDb(db, 1, true);
    const batch = await nextBulkSmsBatchWithDb(db, 1);
    expect(batch).toEqual({ campaign: null, recipients: [] });
    expect((db._tables.get(bulkSmsCampaigns) as Row[])[0].status).toBe("QUEUED");
  });

  it("hands out the batch again after resume", async () => {
    const db = createFakeDb(baseSeed());
    seedCampaign(db);
    await setAutomationPausedWithDb(db, 1, true);
    await setAutomationPausedWithDb(db, 1, false);
    const batch = await nextBulkSmsBatchWithDb(db, 1);
    expect(batch.campaign?.id).toBe(1);
    expect(batch.recipients).toHaveLength(1);
  });
});

describe("pause blocks scheduled-sale promotion (Phase 17)", () => {
  function seedDueSale(db: any): void {
    (db._tables.get(scheduledSales) as Row[]).push({
      id: 1, storefrontId: 1, customerPhone: "+254712345678", customerName: "Test Customer",
      sellerOfferId: 1, scheduledFor: new Date(Date.now() - 60_000), status: "PENDING",
    });
  }

  it("leaves a due sale PENDING with AUTOMATION_PAUSED while paused", async () => {
    const db = createFakeDb(baseSeed());
    seedDueSale(db);
    await setAutomationPausedWithDb(db, 1, true);
    const result = await promoteDueScheduledSalesWithDb(db, new Date(), { initiatePayment: async () => ({ status: "SUCCESS" }) });
    expect(result.blocked).toBe(1);
    expect(result.promoted).toBe(0);
    const sale = (db._tables.get(scheduledSales) as Row[])[0];
    expect(sale.status).toBe("PENDING");
    expect(sale.blockedReason).toBe("AUTOMATION_PAUSED");
  });

  it("promotes the same sale after resume when the shop can use USSD", async () => {
    const db = createFakeDb(baseSeed());
    seedDueSale(db);
    seedActiveSubscription(db);
    await setAutomationPausedWithDb(db, 1, true);
    await setAutomationPausedWithDb(db, 1, false);
    const result = await promoteDueScheduledSalesWithDb(db, new Date(), { initiatePayment: async () => ({ status: "SUCCESS" }) });
    expect(result.promoted).toBe(1);
    expect(result.blocked).toBe(0);
    const sale = (db._tables.get(scheduledSales) as Row[])[0];
    expect(sale.status).toBe("EXECUTED");
  });
});

describe("setup guide (Phase 17)", () => {
  function reportPermissions(db: any, accessibility: boolean): void {
    const links = db._tables.get(deviceLinks) as Row[];
    links[0].permissionState = JSON.stringify({ accessibility, callPhone: true, sendSms: true, readPhoneState: true, readPhoneNumbers: true, readContacts: true, batteryUnrestricted: true, notifications: true });
    links[0].permissionStateUpdatedAt = new Date();
  }

  it("reports all done for a fully set-up shop", async () => {
    const db = createFakeDb(baseSeed());
    seedActiveSubscription(db);
    reportPermissions(db, true);
    const guide = await getSetupGuideWithDb(db, 1);
    expect(guide.allDone).toBe(true);
    expect(guide.doneCount).toBe(guide.totalCount);
  });

  it("reports every step for a fresh shop — and never guesses accessibility", async () => {
    const db = createFakeDb(baseSeed());
    const links = db._tables.get(deviceLinks) as Row[];
    links.length = 0;
    (db._tables.get(sellerOffers) as Row[]).length = 0;
    const storefront = (db._tables.get(storefronts) as Row[])[0];
    storefront.tillNumber = "";
    storefront.c2bShortcode = "";
    const guide = await getSetupGuideWithDb(db, 1);
    expect(guide.allDone).toBe(false);
    expect(guide.doneCount).toBe(0);
    const byKey = new Map(guide.steps.map(step => [step.key, step]));
    expect(byKey.get("executor-paired")?.status).toBe("todo");
    expect(byKey.get("accessibility")?.status).toBe("manual");
    expect(byKey.get("permissions-reported")?.status).toBe("manual");
    expect(byKey.get("catalogue")?.status).toBe("todo");
    expect(byKey.get("subscription")?.status).toBe("todo");
    expect(byKey.get("till")?.status).toBe("todo");
    expect(byKey.get("c2b-shortcode")?.status).toBe("todo");
  });

  it("marks accessibility todo when the phone reported it off, done when on", async () => {
    const db = createFakeDb(baseSeed());
    reportPermissions(db, false);
    const off = await getSetupGuideWithDb(db, 1);
    expect(off.steps.find(step => step.key === "accessibility")!.status).toBe("todo");
    expect(off.steps.find(step => step.key === "permissions-reported")!.status).toBe("done");
    reportPermissions(db, true);
    const on = await getSetupGuideWithDb(db, 1);
    expect(on.steps.find(step => step.key === "accessibility")!.status).toBe("done");
  });
});
