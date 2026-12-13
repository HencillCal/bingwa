import { describe, expect, it } from "vitest";
import {
  getSellerSettingsForStorefrontWithDb,
  listDevicePermissionStatesWithDb,
  parseDevicePermissionState,
  reportDevicePermissionsWithDb,
  sellerSettingsFromRow,
  updateSellerSettingsWithDb,
} from "./db";
import {
  deviceLinks,
  sellerSettings,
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
    [sellerSettings, []],
    [deviceLinks, [
      { id: 1, storefrontId: 1, label: "Shop phone", tokenHash: "hash-1", tokenPrefix: "bwd_aaa", status: "active", phoneNumber: "+254712345678", simLabel: null, lastSeenAt: null, permissionState: null, permissionStateUpdatedAt: null },
      { id: 2, storefrontId: 1, label: "Spare phone", tokenHash: "hash-2", tokenPrefix: "bwd_bbb", status: "revoked", phoneNumber: null, simLabel: null, lastSeenAt: null, permissionState: null, permissionStateUpdatedAt: null },
    ]],
  ];
}

describe("seller settings defaults (Phase 16)", () => {
  it("returns the APK-matching defaults when no row exists", async () => {
    const db = createFakeDb(baseSeed());
    const settings = await getSellerSettingsForStorefrontWithDb(db, 1);
    expect(settings.storefrontId).toBe(1);
    expect(settings.ussdSim).toBe("AUTO");
    expect(settings.ussdTimeoutSeconds).toBe(40);
    expect(settings.senderFilter).toBe("MPESA,SAFARICOM,BINGWA-PAY,334");
    expect(settings.processPaybillSales).toBe(true);
    expect(settings.delayAfterPaymentSeconds).toBe(0);
    expect(settings.autoRetry).toBe(true);
    // The default cap (5) never lowers an offer's own retry limit.
    expect(settings.autoRetryMax).toBe(5);
    expect(settings.speedMode).toBe("NORMAL");
    // Phase 18 — these three were stored-only in Phase 16, so their
    // stored defaults (false) were arbitrary. Now that they gate real
    // behaviour, the defaults preserve what sellers already have: the
    // website already drives the executor remotely, the executor already
    // uploads contacts and permission reports, and customers are already
    // auto-created on orders (Phase 13).
    expect(settings.remoteControl).toBe(true);
    expect(settings.cloudSync).toBe(true);
    expect(settings.autoSaveContacts).toBe(true);
    expect(settings.globalAutoConfirmationSms).toBe(false);
  });

  it("coerces a partial row over the defaults", () => {
    const settings = sellerSettingsFromRow(1, { ussdTimeoutSeconds: 90, speedMode: "ULTRA", processPaybillSales: 0 });
    expect(settings.ussdTimeoutSeconds).toBe(90);
    expect(settings.speedMode).toBe("ULTRA");
    expect(settings.processPaybillSales).toBe(false);
    expect(settings.ussdSim).toBe("AUTO");
  });
});

describe("seller settings updates (Phase 16)", () => {
  it("inserts a row on first save and reads it back", async () => {
    const db = createFakeDb(baseSeed());
    const saved = await updateSellerSettingsWithDb(db, 1, { ussdSim: "SIM2", ussdTimeoutSeconds: 60, speedMode: "FAST" });
    expect(saved.ussdSim).toBe("SIM2");
    expect(saved.ussdTimeoutSeconds).toBe(60);
    expect(saved.speedMode).toBe("FAST");
    expect(saved.processPaybillSales).toBe(true);
    const again = await getSellerSettingsForStorefrontWithDb(db, 1);
    expect(again.ussdSim).toBe("SIM2");
    expect(again.ussdTimeoutSeconds).toBe(60);
  });

  it("updates the existing row instead of inserting a second one", async () => {
    const db = createFakeDb(baseSeed());
    await updateSellerSettingsWithDb(db, 1, { ussdTimeoutSeconds: 60 });
    const saved = await updateSellerSettingsWithDb(db, 1, { ussdTimeoutSeconds: 25, keepScreenOn: true });
    expect(saved.ussdTimeoutSeconds).toBe(25);
    expect(saved.keepScreenOn).toBe(true);
    const rows = (db._tables.get(sellerSettings) as Row[]);
    expect(rows).toHaveLength(1);
  });

  it("is tenant-scoped: settings for shop 1 never leak into shop 2", async () => {
    const db = createFakeDb(baseSeed());
    await updateSellerSettingsWithDb(db, 1, { ussdTimeoutSeconds: 100 });
    const other = await getSellerSettingsForStorefrontWithDb(db, 2);
    expect(other.storefrontId).toBe(2);
    expect(other.ussdTimeoutSeconds).toBe(40);
  });

  it("rejects out-of-range timeout, bad speed and bad SIM", async () => {
    const db = createFakeDb(baseSeed());
    await expect(updateSellerSettingsWithDb(db, 1, { ussdTimeoutSeconds: 9 })).rejects.toThrow(/10 and 120/);
    await expect(updateSellerSettingsWithDb(db, 1, { ussdTimeoutSeconds: 121 })).rejects.toThrow(/10 and 120/);
    await expect(updateSellerSettingsWithDb(db, 1, { speedMode: "TURBO" })).rejects.toThrow(/Slow, Normal, Fast or Ultra/);
    await expect(updateSellerSettingsWithDb(db, 1, { ussdSim: "SIM3" })).rejects.toThrow(/Auto, SIM 1 or SIM 2/);
    await expect(updateSellerSettingsWithDb(db, 1, { autoRetryMax: 6 })).rejects.toThrow(/0 and 5/);
    await expect(updateSellerSettingsWithDb(db, 1, { delayAfterPaymentSeconds: 301 })).rejects.toThrow(/0 and 300/);
    await expect(updateSellerSettingsWithDb(db, 1, { senderFilter: "MPESA!" })).rejects.toThrow(/invalid/);
    await expect(updateSellerSettingsWithDb(db, 1, { unknownSetting: true })).rejects.toThrow(/Unknown setting/);
    // Nothing was stored by the rejected updates.
    expect(await getSellerSettingsForStorefrontWithDb(db, 1)).toMatchObject({ ussdTimeoutSeconds: 40 });
  });

  it("normalises the sender filter on save", async () => {
    const db = createFakeDb(baseSeed());
    const saved = await updateSellerSettingsWithDb(db, 1, { senderFilter: " mpesa , Paybill, mpesa " });
    expect(saved.senderFilter).toBe("MPESA,PAYBILL");
  });
});

describe("device permission reports (Phase 16)", () => {
  it("stores a report and lists it per device, Unknown until reported", async () => {
    const db = createFakeDb(baseSeed());
    const before = await listDevicePermissionStatesWithDb(db, 1);
    expect(before).toHaveLength(2);
    expect(before[0].permissionState).toBe(null);
    await reportDevicePermissionsWithDb(db, 1, {
      accessibility: true, callPhone: true, sendSms: false,
      readPhoneState: true, readPhoneNumbers: null, readContacts: true,
      batteryUnrestricted: false, notifications: true,
    });
    const after = await listDevicePermissionStatesWithDb(db, 1);
    const phone = after.find(row => row.id === 1)!;
    expect(phone.permissionState?.accessibility).toBe(true);
    expect(phone.permissionState?.sendSms).toBe(false);
    expect(phone.permissionState?.readPhoneNumbers).toBe(null);
    expect(phone.permissionState?.batteryUnrestricted).toBe(false);
    expect(phone.permissionStateUpdatedAt).not.toBe(null);
    // The other phone still has no report.
    expect(after.find(row => row.id === 2)!.permissionState).toBe(null);
  });

  it("a second report overwrites the first (latest state wins)", async () => {
    const db = createFakeDb(baseSeed());
    await reportDevicePermissionsWithDb(db, 1, { accessibility: false });
    await reportDevicePermissionsWithDb(db, 1, { accessibility: true, sendSms: true });
    const [phone] = await listDevicePermissionStatesWithDb(db, 1);
    expect(phone.permissionState?.accessibility).toBe(true);
    expect(phone.permissionState?.sendSms).toBe(true);
  });

  it("rejects a report for an unknown device link and a bad value", async () => {
    const db = createFakeDb(baseSeed());
    await expect(reportDevicePermissionsWithDb(db, 99, { accessibility: true })).rejects.toThrow(/not found/);
    await expect(reportDevicePermissionsWithDb(db, 1, { accessibility: "yes" })).rejects.toThrow(/true, false or omitted/);
  });

  it("parses stored permission JSON, and treats corrupt blobs as Unknown", () => {
    expect(parseDevicePermissionState(null)).toBe(null);
    expect(parseDevicePermissionState("")).toBe(null);
    expect(parseDevicePermissionState("{not json")).toBe(null);
    expect(parseDevicePermissionState(JSON.stringify({ accessibility: true, callPhone: false }))).toMatchObject({
      accessibility: true,
      callPhone: false,
      sendSms: null,
    });
  });
});
