import { describe, expect, it } from "vitest";
import {
  getExecutorBuildInfo,
  getSellerExecutorStatusWithDb,
  reportDeviceAppVersionWithDb,
} from "./db";
import {
  deviceLinks,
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
      { id: 1, slug: "test-shop", name: "Test Shop", status: "open" },
      { id: 2, slug: "other-shop", name: "Other Shop", status: "open" },
    ]],
    [deviceLinks, [
      { id: 1, storefrontId: 1, label: "Shop phone", tokenHash: "hash-1", tokenPrefix: "bwd_aaa", status: "active", phoneNumber: "+254712345678", simLabel: null, lastSeenAt: null, permissionState: null, permissionStateUpdatedAt: null, appVersionName: "0.3.4", appVersionCode: 16, appVersionUpdatedAt: null },
      { id: 2, storefrontId: 1, label: "Spare phone", tokenHash: "hash-2", tokenPrefix: "bwd_bbb", status: "revoked", phoneNumber: null, simLabel: null, lastSeenAt: null, permissionState: null, permissionStateUpdatedAt: null, appVersionName: null, appVersionCode: null, appVersionUpdatedAt: null },
      { id: 3, storefrontId: 2, label: "Other shop phone", tokenHash: "hash-3", tokenPrefix: "bwd_ccc", status: "active", phoneNumber: null, simLabel: null, lastSeenAt: null, permissionState: null, permissionStateUpdatedAt: null, appVersionName: "0.4.1", appVersionCode: 18, appVersionUpdatedAt: null },
    ]],
  ];
}

describe("executor build info (Phase 22)", () => {
  it("reads the published build from the env, with the pre-port fallback", () => {
    const prevName = process.env.EXECUTOR_VERSION_NAME;
    const prevCode = process.env.EXECUTOR_VERSION_CODE;
    try {
      delete process.env.EXECUTOR_VERSION_NAME;
      delete process.env.EXECUTOR_VERSION_CODE;
      expect(getExecutorBuildInfo()).toEqual({ versionName: "0.2.9", versionCode: 11 });
      process.env.EXECUTOR_VERSION_NAME = "0.4.1";
      process.env.EXECUTOR_VERSION_CODE = "18";
      expect(getExecutorBuildInfo()).toEqual({ versionName: "0.4.1", versionCode: 18 });
      process.env.EXECUTOR_VERSION_CODE = "not-a-number";
      expect(getExecutorBuildInfo().versionCode).toBe(11);
    } finally {
      if (prevName === undefined) delete process.env.EXECUTOR_VERSION_NAME; else process.env.EXECUTOR_VERSION_NAME = prevName;
      if (prevCode === undefined) delete process.env.EXECUTOR_VERSION_CODE; else process.env.EXECUTOR_VERSION_CODE = prevCode;
    }
  });
});

describe("device app version reports (Phase 22)", () => {
  it("stores a valid version and reports the change", async () => {
    const db = createFakeDb(baseSeed());
    const result = await reportDeviceAppVersionWithDb(db, 2, { versionName: "0.4.1", versionCode: 18 });
    expect(result.changed).toBe(true);
    const rows = db._tables.get(deviceLinks) as Row[];
    expect(rows[1].appVersionName).toBe("0.4.1");
    expect(rows[1].appVersionCode).toBe(18);
    expect(rows[1].appVersionUpdatedAt).toBeInstanceOf(Date);
  });

  it("accepts the version code as a numeric string from the poll query", async () => {
    const db = createFakeDb(baseSeed());
    const result = await reportDeviceAppVersionWithDb(db, 2, { versionName: "0.4.1", versionCode: "18" });
    expect(result.changed).toBe(true);
  });

  it("does not rewrite the row when the reported version is unchanged", async () => {
    const db = createFakeDb(baseSeed());
    const before = (db._tables.get(deviceLinks) as Row[])[0].appVersionUpdatedAt;
    const result = await reportDeviceAppVersionWithDb(db, 1, { versionName: "0.3.4", versionCode: 16 });
    expect(result.changed).toBe(false);
    expect((db._tables.get(deviceLinks) as Row[])[0].appVersionUpdatedAt).toBe(before);
  });

  it("rejects a missing, empty, or over-long version name", async () => {
    const db = createFakeDb(baseSeed());
    await expect(reportDeviceAppVersionWithDb(db, 1, { versionName: "", versionCode: 18 })).rejects.toThrow();
    await expect(reportDeviceAppVersionWithDb(db, 1, { versionName: "x".repeat(33), versionCode: 18 })).rejects.toThrow();
    await expect(reportDeviceAppVersionWithDb(db, 1, { versionCode: 18 })).rejects.toThrow();
  });

  it("rejects a non-positive, non-integer, or huge version code", async () => {
    const db = createFakeDb(baseSeed());
    await expect(reportDeviceAppVersionWithDb(db, 1, { versionName: "0.4.1", versionCode: 0 })).rejects.toThrow();
    await expect(reportDeviceAppVersionWithDb(db, 1, { versionName: "0.4.1", versionCode: -3 })).rejects.toThrow();
    await expect(reportDeviceAppVersionWithDb(db, 1, { versionName: "0.4.1", versionCode: 1.5 })).rejects.toThrow();
    await expect(reportDeviceAppVersionWithDb(db, 1, { versionName: "0.4.1", versionCode: "abc" })).rejects.toThrow();
  });

  it("rejects an unknown device link", async () => {
    const db = createFakeDb(baseSeed());
    await expect(reportDeviceAppVersionWithDb(db, 999, { versionName: "0.4.1", versionCode: 18 })).rejects.toThrow("Device link was not found");
  });
});

describe("seller executor status (Phase 22)", () => {
  it("returns the latest build plus only this shop's phones, with nulls for unreported versions", async () => {
    const db = createFakeDb(baseSeed());
    const prevName = process.env.EXECUTOR_VERSION_NAME;
    const prevCode = process.env.EXECUTOR_VERSION_CODE;
    try {
      process.env.EXECUTOR_VERSION_NAME = "0.4.1";
      process.env.EXECUTOR_VERSION_CODE = "18";
      const status = await getSellerExecutorStatusWithDb(db, 1);
      expect(status.latest).toEqual({ versionName: "0.4.1", versionCode: 18 });
      expect(status.devices).toHaveLength(2);
      const shopPhone = status.devices.find(d => d.id === 1)!;
      expect(shopPhone.appVersionName).toBe("0.3.4");
      expect(shopPhone.appVersionCode).toBe(16);
      const spare = status.devices.find(d => d.id === 2)!;
      expect(spare.appVersionName).toBeNull();
      expect(spare.appVersionCode).toBeNull();
      // The other shop's phone (id 3) must never leak across tenants.
      expect(status.devices.some(d => d.id === 3)).toBe(false);
    } finally {
      if (prevName === undefined) delete process.env.EXECUTOR_VERSION_NAME; else process.env.EXECUTOR_VERSION_NAME = prevName;
      if (prevCode === undefined) delete process.env.EXECUTOR_VERSION_CODE; else process.env.EXECUTOR_VERSION_CODE = prevCode;
    }
  });

  it("returns an empty device list for a shop with no phones", async () => {
    const db = createFakeDb(baseSeed());
    const status = await getSellerExecutorStatusWithDb(db, 999);
    expect(status.devices).toEqual([]);
  });
});
