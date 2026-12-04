import { describe, expect, it } from "vitest";
import {
  cancelBulkSmsCampaignWithDb,
  createBulkSmsCampaignWithDb,
  ensureCustomerWithDb,
  getBulkSmsCampaignWithDb,
  listBulkSmsCampaignsWithDb,
  nextBulkSmsBatchWithDb,
  previewBulkSmsRecipientsWithDb,
  reportBulkSmsRecipientWithDb,
  updateCustomerWithDb,
} from "./db";
import {
  bulkSmsCampaigns,
  bulkSmsRecipients,
  customers,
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
    [storefronts, [{ id: 1, slug: "test-shop", name: "Test Shop", status: "open", contactsSyncRequestedAt: null, contactsLastSyncedAt: null }]],
    [customers, []],
    [bulkSmsCampaigns, []],
    [bulkSmsRecipients, []],
  ];
}

async function seedCustomers(db: any): Promise<{ wanjiru: Row; kamau: Row; blacklisted: Row; autoOff: Row }> {
  const wanjiru = await ensureCustomerWithDb(db, 1, "0712345678", "Wanjiru", "order");
  const kamau = await ensureCustomerWithDb(db, 1, "0722000000", "Kamau", "order");
  const blacklisted = await ensureCustomerWithDb(db, 1, "0733000000", null, "contacts");
  await updateCustomerWithDb(db, 1, { customerId: blacklisted.id, status: "BLACKLISTED" });
  const autoOff = await ensureCustomerWithDb(db, 1, "0744000000", "Achieng", "order");
  await updateCustomerWithDb(db, 1, { customerId: autoOff.id, status: "AUTO_OFF" });
  return { wanjiru, kamau, blacklisted, autoOff };
}

const MESSAGE = "Hi! We have affordable data bundles starting from KES 19 for 1 hour. Reply or call us to purchase.";

describe("bulk SMS recipient resolution (Phase 14)", () => {
  it("ALL resolves every customer except blacklisted ones", async () => {
    const db = createFakeDb(baseSeed());
    await seedCustomers(db);
    const preview = await previewBulkSmsRecipientsWithDb(db, 1, { recipientFilter: "ALL" });
    expect(preview.recipients.map(row => row.phone).sort()).toEqual(["+254712345678", "+254722000000", "+254744000000"]);
    expect(preview.blacklistedExcluded).toBe(1);
  });

  it("ACTIVE_ONLY resolves only ACTIVE customers", async () => {
    const db = createFakeDb(baseSeed());
    await seedCustomers(db);
    const preview = await previewBulkSmsRecipientsWithDb(db, 1, { recipientFilter: "ACTIVE_ONLY" });
    expect(preview.recipients.map(row => row.phone).sort()).toEqual(["+254712345678", "+254722000000"]);
    expect(preview.blacklistedExcluded).toBe(1);
  });

  it("FILTERED resolves customers matching a search and status", async () => {
    const db = createFakeDb(baseSeed());
    await seedCustomers(db);
    const byName = await previewBulkSmsRecipientsWithDb(db, 1, { recipientFilter: "FILTERED", search: "wanj" });
    expect(byName.recipients.map(row => row.phone)).toEqual(["+254712345678"]);
    const autoOff = await previewBulkSmsRecipientsWithDb(db, 1, { recipientFilter: "FILTERED", status: "AUTO_OFF" });
    expect(autoOff.recipients.map(row => row.phone)).toEqual(["+254744000000"]);
  });

  it("MANUAL resolves ids and typed phones, dedupes, and excludes blacklisted with a count", async () => {
    const db = createFakeDb(baseSeed());
    const { wanjiru, blacklisted } = await seedCustomers(db);
    const preview = await previewBulkSmsRecipientsWithDb(db, 1, {
      recipientFilter: "MANUAL",
      manualCustomerIds: [wanjiru.id, wanjiru.id, blacklisted.id],
      manualPhones: ["0712345678", "0755000000", "not-a-number"],
    });
    expect(preview.recipients.map(row => row.phone).sort()).toEqual(["+254712345678", "+254755000000"]);
    expect(preview.blacklistedExcluded).toBe(1);
  });

  it("MANUAL with no resolvable recipient reports zero recipients", async () => {
    const db = createFakeDb(baseSeed());
    const preview = await previewBulkSmsRecipientsWithDb(db, 1, { recipientFilter: "MANUAL", manualCustomerIds: [999] });
    expect(preview.recipients).toEqual([]);
  });

  it("rejects a campaign with more than 2,000 recipients", async () => {
    const db = createFakeDb(baseSeed());
    const phones = Array.from({ length: 2001 }, (_, index) => `07${String(10000000 + index)}`);
    await expect(createBulkSmsCampaignWithDb(db, 1, {
      message: MESSAGE,
      recipientFilter: "MANUAL",
      manualPhones: phones,
      simSlot: "AUTO",
    })).rejects.toThrow(/2,000/);
    expect(db._tables.get(bulkSmsCampaigns)).toHaveLength(0);
  });
});

describe("bulk SMS campaigns (Phase 14)", () => {
  it("creates a QUEUED campaign with one PENDING recipient per resolved customer", async () => {
    const db = createFakeDb(baseSeed());
    await seedCustomers(db);
    const campaign = await createBulkSmsCampaignWithDb(db, 1, {
      message: MESSAGE,
      templateKey: "data",
      recipientFilter: "ALL",
      simSlot: "SIM1",
    });
    expect(campaign.status).toBe("QUEUED");
    expect(campaign.templateKey).toBe("data");
    expect(campaign.simSlot).toBe("SIM1");
    expect(campaign.recipientCount).toBe(3);
    expect(campaign.sentCount).toBe(0);
    expect(campaign.failedCount).toBe(0);
    expect(campaign.pendingCount).toBe(3);
    expect(db._tables.get(bulkSmsRecipients)).toHaveLength(3);
    expect(db._tables.get(bulkSmsRecipients).every((row: Row) => row.status === "PENDING")).toBe(true);
  });

  it("rejects an empty message — the APK's 'Write a message first' gate", async () => {
    const db = createFakeDb(baseSeed());
    await seedCustomers(db);
    await expect(createBulkSmsCampaignWithDb(db, 1, { message: "   ", recipientFilter: "ALL", simSlot: "AUTO" }))
      .rejects.toThrow(/Write a message first/);
    await expect(createBulkSmsCampaignWithDb(db, 1, { message: "", recipientFilter: "ALL", simSlot: "AUTO" }))
      .rejects.toThrow(/Write a message first/);
    expect(db._tables.get(bulkSmsCampaigns)).toHaveLength(0);
  });

  it("rejects a message longer than 5 SMS parts", async () => {
    const db = createFakeDb(baseSeed());
    await seedCustomers(db);
    const tooLong = "x".repeat(766 + 1);
    await expect(createBulkSmsCampaignWithDb(db, 1, { message: tooLong, recipientFilter: "ALL", simSlot: "AUTO" }))
      .rejects.toThrow(/too long.*maximum 5/);
    expect(db._tables.get(bulkSmsCampaigns)).toHaveLength(0);
  });

  it("rejects a campaign with zero recipients", async () => {
    const db = createFakeDb(baseSeed());
    await expect(createBulkSmsCampaignWithDb(db, 1, { message: MESSAGE, recipientFilter: "ALL", simSlot: "AUTO" }))
      .rejects.toThrow(/No recipients/);
  });

  it("rejects an unknown template key", async () => {
    const db = createFakeDb(baseSeed());
    await seedCustomers(db);
    await expect(createBulkSmsCampaignWithDb(db, 1, { message: MESSAGE, templateKey: "nope" as never, recipientFilter: "ALL", simSlot: "AUTO" }))
      .rejects.toThrow(/Unknown SMS template/);
  });

  it("hands out batches of 20, marks the campaign RUNNING, and completes it when the last recipient is reported", async () => {
    const db = createFakeDb(baseSeed());
    const phones = Array.from({ length: 25 }, (_, index) => `07${String(10000000 + index)}`);
    const campaign = await createBulkSmsCampaignWithDb(db, 1, {
      message: MESSAGE,
      recipientFilter: "MANUAL",
      manualPhones: phones,
      simSlot: "AUTO",
    });
    expect(campaign.recipientCount).toBe(25);

    const first = await nextBulkSmsBatchWithDb(db, 1);
    expect(first.campaign?.id).toBe(campaign.id);
    expect(first.campaign?.message).toBe(MESSAGE);
    expect(first.campaign?.simSlot).toBe("AUTO");
    expect(first.recipients).toHaveLength(20);
    const afterFirst = await getBulkSmsCampaignWithDb(db, 1, campaign.id);
    expect(afterFirst.status).toBe("RUNNING");

    for (const recipient of first.recipients) {
      await reportBulkSmsRecipientWithDb(db, 1, { campaignId: campaign.id, phone: recipient.phone, status: "SENT" });
    }
    const second = await nextBulkSmsBatchWithDb(db, 1);
    expect(second.recipients).toHaveLength(5);

    for (const recipient of second.recipients) {
      await reportBulkSmsRecipientWithDb(db, 1, { campaignId: campaign.id, phone: recipient.phone, status: "SENT" });
    }
    const done = await getBulkSmsCampaignWithDb(db, 1, campaign.id);
    expect(done.status).toBe("COMPLETED");
    expect(done.sentCount).toBe(25);
    expect(done.pendingCount).toBe(0);

    // Nothing left to hand out.
    const empty = await nextBulkSmsBatchWithDb(db, 1);
    expect(empty.campaign).toBeNull();
    expect(empty.recipients).toEqual([]);
  });

  it("counts FAILED reports and still completes the campaign", async () => {
    const db = createFakeDb(baseSeed());
    await seedCustomers(db);
    const campaign = await createBulkSmsCampaignWithDb(db, 1, { message: MESSAGE, recipientFilter: "ACTIVE_ONLY", simSlot: "SIM2" });
    const batch = await nextBulkSmsBatchWithDb(db, 1);
    expect(batch.recipients).toHaveLength(2);
    await reportBulkSmsRecipientWithDb(db, 1, { campaignId: campaign.id, phone: batch.recipients[0].phone, status: "SENT" });
    await reportBulkSmsRecipientWithDb(db, 1, { campaignId: campaign.id, phone: batch.recipients[1].phone, status: "FAILED", error: "No service." });
    const done = await getBulkSmsCampaignWithDb(db, 1, campaign.id);
    expect(done.status).toBe("COMPLETED");
    expect(done.sentCount).toBe(1);
    expect(done.failedCount).toBe(1);
    expect(done.recipients.find(row => row.status === "FAILED")?.error).toBe("No service.");
  });

  it("ignores a duplicate report for the same campaign and phone", async () => {
    const db = createFakeDb(baseSeed());
    await seedCustomers(db);
    const campaign = await createBulkSmsCampaignWithDb(db, 1, { message: MESSAGE, recipientFilter: "ACTIVE_ONLY", simSlot: "AUTO" });
    const batch = await nextBulkSmsBatchWithDb(db, 1);
    const first = await reportBulkSmsRecipientWithDb(db, 1, { campaignId: campaign.id, phone: batch.recipients[0].phone, status: "SENT" });
    expect(first.duplicate).toBe(false);
    const second = await reportBulkSmsRecipientWithDb(db, 1, { campaignId: campaign.id, phone: batch.recipients[0].phone, status: "SENT" });
    expect(second.duplicate).toBe(true);
    const detail = await getBulkSmsCampaignWithDb(db, 1, campaign.id);
    expect(detail.sentCount).toBe(1);
    expect(detail.pendingCount).toBe(1);
    expect(detail.status).toBe("RUNNING");
  });

  it("rejects a report for an unknown recipient or a campaign from another storefront", async () => {
    const db = createFakeDb(baseSeed());
    await seedCustomers(db);
    const campaign = await createBulkSmsCampaignWithDb(db, 1, { message: MESSAGE, recipientFilter: "ACTIVE_ONLY", simSlot: "AUTO" });
    await expect(reportBulkSmsRecipientWithDb(db, 1, { campaignId: campaign.id, phone: "+254799999999", status: "SENT" }))
      .rejects.toThrow(/not found for this campaign/);
    await expect(reportBulkSmsRecipientWithDb(db, 999, { campaignId: campaign.id, phone: "+254712345678", status: "SENT" }))
      .rejects.toThrow(/not found/);
  });

  it("cancels a queued campaign, skipping pending recipients, and refuses to cancel a finished one", async () => {
    const db = createFakeDb(baseSeed());
    await seedCustomers(db);
    const campaign = await createBulkSmsCampaignWithDb(db, 1, { message: MESSAGE, recipientFilter: "ACTIVE_ONLY", simSlot: "AUTO" });
    const batch = await nextBulkSmsBatchWithDb(db, 1);
    await reportBulkSmsRecipientWithDb(db, 1, { campaignId: campaign.id, phone: batch.recipients[0].phone, status: "SENT" });
    const cancelled = await cancelBulkSmsCampaignWithDb(db, 1, campaign.id);
    expect(cancelled.status).toBe("CANCELLED");
    const detail = await getBulkSmsCampaignWithDb(db, 1, campaign.id);
    expect(detail.recipients.map(row => row.status).sort()).toEqual(["SENT", "SKIPPED"]);
    await expect(cancelBulkSmsCampaignWithDb(db, 1, campaign.id)).rejects.toThrow(/already cancelled/);
  });

  it("lists campaigns newest first with per-campaign counts", async () => {
    const db = createFakeDb(baseSeed());
    await seedCustomers(db);
    const first = await createBulkSmsCampaignWithDb(db, 1, { message: MESSAGE, recipientFilter: "ACTIVE_ONLY", simSlot: "AUTO" });
    const second = await createBulkSmsCampaignWithDb(db, 1, { message: "Second message", recipientFilter: "ALL", simSlot: "SIM1" });
    const list = await listBulkSmsCampaignsWithDb(db, 1);
    expect(list.map(row => row.id)).toEqual([second.id, first.id]);
    expect(list[0]).toMatchObject({ recipientCount: 3, sentCount: 0, failedCount: 0, pendingCount: 3 });
    expect(list[1]).toMatchObject({ recipientCount: 2, pendingCount: 2 });
  });

  it("serves the oldest queued campaign first when several are queued", async () => {
    const db = createFakeDb(baseSeed());
    await seedCustomers(db);
    const first = await createBulkSmsCampaignWithDb(db, 1, { message: MESSAGE, recipientFilter: "ACTIVE_ONLY", simSlot: "AUTO" });
    await createBulkSmsCampaignWithDb(db, 1, { message: "Second message", recipientFilter: "ALL", simSlot: "AUTO" });
    const batch = await nextBulkSmsBatchWithDb(db, 1);
    expect(batch.campaign?.id).toBe(first.id);
  });
});
