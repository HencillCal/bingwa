// Phase 52 — Browse plans library (ready-made plans from the admin
// catalog). Pure helpers shared by server and client: category
// normalisation/grouping, profit, delivery-success aggregation from real
// fulfilment rows, library change detection, bulk-add selection, and the
// "For all plans" global-setting overrides. Nothing here invents data:
// success stats come only from recorded attempts, and a plan with no
// recorded sales reports null stats ("No sales data yet" in the UI).

export type PlanSim = "SIM1" | "SIM2";
/** "PLAN" = each plan's own setting; SIM1/SIM2 override every plan. */
export type GlobalSimSetting = "PLAN" | PlanSim;
/** "PLAN" = each plan's own setting; ON/OFF override every plan. */
export type GlobalSwitchSetting = "PLAN" | "ON" | "OFF";

export const GLOBAL_SIM_SETTINGS: GlobalSimSetting[] = ["PLAN", "SIM1", "SIM2"];
export const GLOBAL_SWITCH_SETTINGS: GlobalSwitchSetting[] = ["PLAN", "ON", "OFF"];

/**
 * Normalise a free-text plan category so case/whitespace duplicates
 * ("data", "Data", " DATA ") merge into ONE group/chip. Known families
 * get canonical labels; anything else keeps a title-cased form. Empty
 * becomes "Uncategorized" so no plan disappears from the list.
 */
export function normalizePlanCategory(raw: string | null | undefined): string {
  const cleaned = (raw ?? "").trim().replace(/\s+/g, " ");
  if (!cleaned) return "Uncategorized";
  const lower = cleaned.toLowerCase();
  if (lower === "data") return "Data";
  if (lower === "daily data" || lower === "daily") return "Daily Data";
  if (lower === "hourly data" || lower === "hourly") return "Hourly Data";
  if (lower === "minutes" || lower === "minute" || lower === "mins") return "Minutes";
  if (lower === "sms") return "SMS";
  if (lower === "uncategorized" || lower === "uncategorised") return "Uncategorized";
  return cleaned
    .split(" ")
    .map(word => (word.length <= 3 && word === word.toUpperCase()
      ? word
      : word.charAt(0).toUpperCase() + word.slice(1).toLowerCase()))
    .join(" ");
}

/**
 * Category for an admin-catalog offer: the admin-set category when
 * present, otherwise derived from type, with 24-hour/daily data plans
 * grouped as "Daily Data" (the reference library's grouping).
 */
export function categoryForAdminOffer(offer: {
  category?: string | null;
  type: "data" | "minutes" | "sms";
  name: string;
}): string {
  if (offer.category?.trim()) return normalizePlanCategory(offer.category);
  if (offer.type === "minutes") return "Minutes";
  if (offer.type === "sms") return "SMS";
  if (/\b24\s*(hrs?|hours?)\b|\bdaily\b|\b1\s*day\b|till midnight|midnight/i.test(offer.name)) {
    return "Daily Data";
  }
  return "Data";
}

export interface PlanGroup<T> {
  category: string;
  items: T[];
}

const CATEGORY_ORDER = ["Daily Data", "Hourly Data", "Data", "Minutes", "SMS"];

/** Group items into ONE group per normalised category, stable order. */
export function groupPlansByCategory<T>(
  items: T[],
  categoryOf: (item: T) => string | null | undefined,
): PlanGroup<T>[] {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const category = normalizePlanCategory(categoryOf(item));
    const list = groups.get(category) ?? [];
    list.push(item);
    groups.set(category, list);
  }
  return [...groups.entries()]
    .map(([category, grouped]) => ({ category, items: grouped }))
    .sort((a, b) => {
      const rank = (name: string) => {
        if (name === "Uncategorized") return 100;
        const index = CATEGORY_ORDER.indexOf(name);
        return index >= 0 ? index : 50;
      };
      return rank(a.category) - rank(b.category) || a.category.localeCompare(b.category);
    });
}

/** Profit per sale in KES: selling price minus Safaricom cost. Null when cost unknown. */
export function planProfitKes(priceKes: number, costKes: number | null | undefined): number | null {
  if (costKes === null || costKes === undefined) return null;
  return priceKes - costKes;
}

/** "+5" / "-3" / "+0" exactly as the reference cards show it. */
export function formatProfit(profit: number): string {
  return profit >= 0 ? `+${profit}` : `${profit}`;
}

export interface DeliveryStats {
  /** Terminal attempts (delivered + failed) recorded for this plan. */
  attempts: number;
  delivered: number;
  /** Whole-percent success, or null when there is no recorded data. */
  successPercent: number | null;
  /** Distinct executor phones that ran this plan (0 when unknown). */
  phones: number;
  /** Distinct shops that sold this plan. */
  shops: number;
}

export interface AttemptStatRow {
  externalKey: string | null;
  status: string;
  deviceLinkId: number | null;
  storefrontId: number;
}

/**
 * Aggregate anonymised delivery success per catalog externalKey from real
 * fulfilment attempts across all shops. Only terminal outcomes count
 * (DELIVERED / FAILED); in-flight or unknown attempts never inflate or
 * deflate the percentage. Keys with no terminal attempts are absent from
 * the map — callers must show "No sales data yet", never a made-up rate.
 */
export function aggregateDeliveryStats(rows: AttemptStatRow[]): Map<string, DeliveryStats> {
  const byKey = new Map<string, { delivered: number; failed: number; phones: Set<number>; shops: Set<number> }>();
  for (const row of rows) {
    if (!row.externalKey) continue;
    if (row.status !== "DELIVERED" && row.status !== "FAILED") continue;
    const entry = byKey.get(row.externalKey) ?? { delivered: 0, failed: 0, phones: new Set(), shops: new Set() };
    if (row.status === "DELIVERED") entry.delivered += 1;
    else entry.failed += 1;
    if (row.deviceLinkId !== null) entry.phones.add(row.deviceLinkId);
    entry.shops.add(row.storefrontId);
    byKey.set(row.externalKey, entry);
  }
  const stats = new Map<string, DeliveryStats>();
  for (const [key, entry] of byKey) {
    const attempts = entry.delivered + entry.failed;
    stats.set(key, {
      attempts,
      delivered: entry.delivered,
      successPercent: attempts > 0 ? Math.round((entry.delivered / attempts) * 100) : null,
      phones: entry.phones.size,
      shops: entry.shops.size,
    });
  }
  return stats;
}

export interface LibraryChange {
  externalKey: string;
  name: string;
  /** Human-readable differences, e.g. "price KES 20 → KES 22". */
  changes: string[];
}

/**
 * Compare the published library against the seller's inserted copies.
 * Reports price / Safaricom-price / USSD-code differences honestly;
 * never mutates the seller's plans (Check now is read-only).
 */
export function detectLibraryChanges(
  library: { externalKey: string; name: string; priceKes: number; safPriceKes: number | null; ussdCode: string }[],
  sellerCopies: Map<string, { priceKes: number; referencePriceKes: number | null; ussdCode: string | null }>,
  normalizeUssd: (code: string) => string,
): LibraryChange[] {
  const changes: LibraryChange[] = [];
  for (const plan of library) {
    const copy = sellerCopies.get(plan.externalKey);
    if (!copy) continue;
    const diffs: string[] = [];
    if (copy.priceKes !== plan.priceKes) diffs.push(`price KES ${copy.priceKes} → KES ${plan.priceKes}`);
    if ((copy.referencePriceKes ?? null) !== (plan.safPriceKes ?? null)) {
      diffs.push(`Safaricom price ${copy.referencePriceKes ? `KES ${copy.referencePriceKes}` : "not set"} → ${plan.safPriceKes ? `KES ${plan.safPriceKes}` : "not set"}`);
    }
    if (normalizeUssd(copy.ussdCode ?? "") !== normalizeUssd(plan.ussdCode)) {
      diffs.push(`USSD code ${copy.ussdCode ?? "not set"} → ${plan.ussdCode}`);
    }
    if (diffs.length > 0) changes.push({ externalKey: plan.externalKey, name: plan.name, changes: diffs });
  }
  return changes;
}

/**
 * Bulk-add selection: requested library keys the seller does not already
 * have (dedupe by externalKey, unknown keys ignored, duplicates in the
 * request collapsed). Already-added plans are reported, never re-added
 * or overwritten.
 */
export function planLibraryAddSelection(
  libraryKeys: string[],
  existingKeys: Set<string>,
  requestedKeys: string[],
): { toAdd: string[]; alreadyAdded: string[]; unknown: string[] } {
  const library = new Set(libraryKeys);
  const toAdd: string[] = [];
  const alreadyAdded: string[] = [];
  const unknown: string[] = [];
  for (const key of [...new Set(requestedKeys)]) {
    if (!library.has(key)) unknown.push(key);
    else if (existingKeys.has(key)) alreadyAdded.push(key);
    else toAdd.push(key);
  }
  return { toAdd, alreadyAdded, unknown };
}

// ---------------------------------------------------------------------------
// "For all plans" global overrides. PLAN keeps the per-plan value; any
// other value wins over the plan. The shop-wide Advanced Setup master
// switches (autoRetry/autoRetryMax) still cap retries on top.
// ---------------------------------------------------------------------------

export function resolveGlobalSim(global: GlobalSimSetting, planSim: PlanSim): PlanSim {
  return global === "PLAN" ? planSim : global;
}

export function resolveGlobalSwitch(global: GlobalSwitchSetting, planValue: boolean): boolean {
  if (global === "ON") return true;
  if (global === "OFF") return false;
  return planValue;
}

/**
 * Effective retry cap for a failed execution. Global OFF → no retries.
 * Global ON → retries even when the plan's own switch is off (cap from
 * the plan, at least 1). PLAN → the plan's own switch/cap. The shop
 * master switch + cap always apply on top.
 */
export function resolveRetryCap(input: {
  globalAutoRetry: GlobalSwitchSetting;
  planAutoRetry: boolean;
  planAutoRetryMax: number;
  shopAutoRetry: boolean;
  shopAutoRetryMax: number;
}): number {
  if (!input.shopAutoRetry) return 0;
  let cap: number;
  if (input.globalAutoRetry === "OFF") cap = 0;
  else if (input.globalAutoRetry === "ON") cap = Math.max(1, input.planAutoRetryMax);
  else cap = input.planAutoRetry ? input.planAutoRetryMax : 0;
  return Math.max(0, Math.min(cap, input.shopAutoRetryMax));
}
