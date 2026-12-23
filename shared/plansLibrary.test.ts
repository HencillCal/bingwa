import { describe, expect, it } from "vitest";
import {
  aggregateDeliveryStats,
  categoryForAdminOffer,
  detectLibraryChanges,
  formatProfit,
  groupPlansByCategory,
  normalizePlanCategory,
  planLibraryAddSelection,
  planProfitKes,
  resolveGlobalSim,
  resolveGlobalSwitch,
  resolveRetryCap,
} from "./plansLibrary";
import { validateSellerSettingsInput } from "./sellerSettings";
import { convertApkUssdToRepo, parseOfferImport } from "./offers";

describe("category normalisation and grouping (Phase 52)", () => {
  it("merges case duplicates into one category", () => {
    expect(normalizePlanCategory("data")).toBe("Data");
    expect(normalizePlanCategory(" DATA ")).toBe("Data");
    expect(normalizePlanCategory("minutes")).toBe("Minutes");
    expect(normalizePlanCategory("Daily  Data")).toBe("Daily Data");
    expect(normalizePlanCategory("")).toBe("Uncategorized");
    expect(normalizePlanCategory(null)).toBe("Uncategorized");
  });

  it("groups into ONE group per category with correct totals, Uncategorized last", () => {
    const plans = [
      { name: "a", category: "DATA" },
      { name: "b", category: "data" },
      { name: "c", category: "Minutes" },
      { name: "d", category: "MINUTES" },
      { name: "e", category: "minutes" },
      { name: "f", category: "" },
      { name: "g", category: "Daily Data" },
    ];
    const groups = groupPlansByCategory(plans, plan => plan.category);
    expect(groups.map(group => [group.category, group.items.length])).toEqual([
      ["Daily Data", 1],
      ["Data", 2],
      ["Minutes", 3],
      ["Uncategorized", 1],
    ]);
  });

  it("derives library categories: daily data, minutes, sms, admin override", () => {
    expect(categoryForAdminOffer({ type: "data", name: "250MB - 24Hrs" })).toBe("Daily Data");
    expect(categoryForAdminOffer({ type: "data", name: "1GB - 1Hr" })).toBe("Data");
    expect(categoryForAdminOffer({ type: "minutes", name: "50mins - 24Hrs" })).toBe("Minutes");
    expect(categoryForAdminOffer({ type: "sms", name: "100 SMS" })).toBe("SMS");
    expect(categoryForAdminOffer({ type: "data", name: "1GB - 1Hr", category: "hourly data" })).toBe("Hourly Data");
  });
});

describe("profit (Phase 52)", () => {
  it("computes +N / -N / +0 and null when cost unknown", () => {
    expect(planProfitKes(25, 20)).toBe(5);
    expect(formatProfit(5)).toBe("+5");
    expect(planProfitKes(19, 20)).toBe(-1);
    expect(formatProfit(-1)).toBe("-1");
    expect(planProfitKes(20, 20)).toBe(0);
    expect(formatProfit(0)).toBe("+0");
    expect(planProfitKes(20, null)).toBeNull();
  });
});

describe("delivery success stats — real data only (Phase 52)", () => {
  it("aggregates terminal attempts, phones and shops; ignores in-flight", () => {
    const stats = aggregateDeliveryStats([
      { externalKey: "b1", status: "DELIVERED", deviceLinkId: 1, storefrontId: 10 },
      { externalKey: "b1", status: "DELIVERED", deviceLinkId: 2, storefrontId: 11 },
      { externalKey: "b1", status: "FAILED", deviceLinkId: 1, storefrontId: 10 },
      { externalKey: "b1", status: "PROCESSING", deviceLinkId: 3, storefrontId: 12 },
      { externalKey: "b1", status: "UNKNOWN", deviceLinkId: 3, storefrontId: 12 },
      { externalKey: null, status: "DELIVERED", deviceLinkId: 1, storefrontId: 10 },
    ]);
    expect(stats.get("b1")).toEqual({ attempts: 3, delivered: 2, successPercent: 67, phones: 2, shops: 2 });
  });

  it("no recorded sales means no stats entry — never an invented rate", () => {
    const stats = aggregateDeliveryStats([
      { externalKey: "b2", status: "PENDING", deviceLinkId: null, storefrontId: 10 },
    ]);
    expect(stats.has("b2")).toBe(false);
  });
});

describe("library new-detection, bulk add and change check (Phase 52)", () => {
  it("bulk add dedupes already-added and unknown keys", () => {
    const selection = planLibraryAddSelection(
      ["b1", "b2", "b3"],
      new Set(["b2"]),
      ["b1", "b2", "b1", "nope"],
    );
    expect(selection).toEqual({ toAdd: ["b1"], alreadyAdded: ["b2"], unknown: ["nope"] });
  });

  it("check-now reports price/code changes without touching seller copies", () => {
    const changes = detectLibraryChanges(
      [
        { externalKey: "b1", name: "1GB - 1Hr", priceKes: 22, safPriceKes: 20, ussdCode: "*180*5*2*pppp*1*1#" },
        { externalKey: "b2", name: "250MB - 24Hrs", priceKes: 20, safPriceKes: null, ussdCode: "*180*5*2*pppp*2*1#" },
        { externalKey: "b3", name: "New plan", priceKes: 50, safPriceKes: null, ussdCode: "*544*1*pppp#" },
      ],
      new Map([
        ["b1", { priceKes: 19, referencePriceKes: 20, ussdCode: "*180*5*2*pn*1*1#" }],
        ["b2", { priceKes: 20, referencePriceKes: null, ussdCode: "*180*5*2*pn*2*1#" }],
      ]),
      convertApkUssdToRepo,
    );
    expect(changes).toEqual([
      { externalKey: "b1", name: "1GB - 1Hr", changes: ["price KES 19 → KES 22"] },
    ]);
  });

  it("added library plans import switched off with their library category", () => {
    const parsed = parseOfferImport([{
      id: "b2", name: "250MB - 24Hrs", type: "data", category: "Daily Data",
      priceKes: 20, ussdCode: "*180*5*2*pppp*2*1#", active: false,
    }]);
    expect(parsed.errors).toEqual([]);
    expect(parsed.offers[0].available).toBe(false);
    expect(parsed.offers[0].category).toBe("Daily Data");
  });
});

describe("For-all-plans global overrides (Phase 52)", () => {
  it("SIM and switch resolution: PLAN keeps per-plan, others win", () => {
    expect(resolveGlobalSim("PLAN", "SIM2")).toBe("SIM2");
    expect(resolveGlobalSim("SIM1", "SIM2")).toBe("SIM1");
    expect(resolveGlobalSwitch("PLAN", true)).toBe(true);
    expect(resolveGlobalSwitch("ON", false)).toBe(true);
    expect(resolveGlobalSwitch("OFF", true)).toBe(false);
  });

  it("retry cap: global OFF never, global ON overrides plan off, shop master caps", () => {
    const base = { planAutoRetry: true, planAutoRetryMax: 2, shopAutoRetry: true, shopAutoRetryMax: 5 };
    expect(resolveRetryCap({ ...base, globalAutoRetry: "PLAN" })).toBe(2);
    expect(resolveRetryCap({ ...base, globalAutoRetry: "OFF" })).toBe(0);
    expect(resolveRetryCap({ ...base, globalAutoRetry: "ON", planAutoRetry: false })).toBe(2);
    expect(resolveRetryCap({ ...base, globalAutoRetry: "ON", planAutoRetry: false, planAutoRetryMax: 0 })).toBe(1);
    expect(resolveRetryCap({ ...base, globalAutoRetry: "PLAN", planAutoRetry: false })).toBe(0);
    expect(resolveRetryCap({ ...base, globalAutoRetry: "ON", shopAutoRetry: false })).toBe(0);
    expect(resolveRetryCap({ ...base, globalAutoRetry: "ON", shopAutoRetryMax: 1 })).toBe(1);
  });

  it("settings validation accepts globals and rejects bogus values", () => {
    const ok = validateSellerSettingsInput({
      globalExecuteSim: "SIM2", globalMessageSim: "PLAN", globalAutoRetry: "ON", globalPoints: "OFF",
    });
    expect(ok.ok).toBe(true);
    expect(validateSellerSettingsInput({ globalExecuteSim: "SIM3" }).ok).toBe(false);
    expect(validateSellerSettingsInput({ globalAutoRetry: "MAYBE" }).ok).toBe(false);
  });
});
