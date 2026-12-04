import { describe, expect, it } from "vitest";
import {
  DEFAULT_SELLER_SETTINGS,
  parseSenderFilter,
  pollIntervalForSpeedMode,
  resolveSellerSettings,
  validateDevicePermissions,
  validateSellerSettingsInput,
} from "./sellerSettings";

describe("seller settings validation (Phase 16)", () => {
  it("accepts a full valid update and normalises the sender filter", () => {
    const result = validateSellerSettingsInput({
      ussdSim: "SIM2",
      ussdTimeoutSeconds: 60,
      senderFilter: " mpesa , Paybill, mpesa ",
      processPaybillSales: false,
      delayAfterPaymentSeconds: 5,
      autoRetry: false,
      autoRetryMax: 2,
      speedMode: "FAST",
      keepScreenOn: true,
      welcomeSmsText: "Karibu!",
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.ussdSim).toBe("SIM2");
    expect(result.value.ussdTimeoutSeconds).toBe(60);
    expect(result.value.senderFilter).toBe("MPESA,PAYBILL");
    expect(result.value.processPaybillSales).toBe(false);
    expect(result.value.speedMode).toBe("FAST");
    expect(result.value.welcomeSmsText).toBe("Karibu!");
  });

  it("accepts an empty update (no-op)", () => {
    const result = validateSellerSettingsInput({});
    expect(result).toEqual({ ok: true, value: {} });
  });

  it("rejects out-of-range timeout, delay and retry limits", () => {
    expect(validateSellerSettingsInput({ ussdTimeoutSeconds: 9 }).ok).toBe(false);
    expect(validateSellerSettingsInput({ ussdTimeoutSeconds: 121 }).ok).toBe(false);
    expect(validateSellerSettingsInput({ ussdTimeoutSeconds: 40.5 }).ok).toBe(false);
    expect(validateSellerSettingsInput({ delayAfterPaymentSeconds: -1 }).ok).toBe(false);
    expect(validateSellerSettingsInput({ delayAfterPaymentSeconds: 301 }).ok).toBe(false);
    expect(validateSellerSettingsInput({ autoRetryMax: 6 }).ok).toBe(false);
    expect(validateSellerSettingsInput({ autoRetryMax: -1 }).ok).toBe(false);
  });

  it("rejects bad enums, bad types and unknown keys", () => {
    expect(validateSellerSettingsInput({ ussdSim: "SIM3" }).ok).toBe(false);
    expect(validateSellerSettingsInput({ speedMode: "TURBO" }).ok).toBe(false);
    expect(validateSellerSettingsInput({ autoRetry: "yes" }).ok).toBe(false);
    expect(validateSellerSettingsInput({ unknownSetting: true }).ok).toBe(false);
    expect(validateSellerSettingsInput(null).ok).toBe(false);
    expect(validateSellerSettingsInput("fast").ok).toBe(false);
  });

  it("rejects an empty or invalid sender filter", () => {
    expect(validateSellerSettingsInput({ senderFilter: "" }).ok).toBe(false);
    expect(validateSellerSettingsInput({ senderFilter: "   " }).ok).toBe(false);
    expect(validateSellerSettingsInput({ senderFilter: "MPESA!" }).ok).toBe(false);
    expect(validateSellerSettingsInput({ senderFilter: "A_VERY_LONG_SENDER" }).ok).toBe(false);
    const tooMany = Array.from({ length: 11 }, (_, i) => `S${i}`).join(",");
    expect(validateSellerSettingsInput({ senderFilter: tooMany }).ok).toBe(false);
  });

  it("rejects welcome text over 500 characters", () => {
    expect(validateSellerSettingsInput({ welcomeSmsText: "x".repeat(501) }).ok).toBe(false);
    expect(validateSellerSettingsInput({ welcomeSmsText: "x".repeat(500) }).ok).toBe(true);
  });

  it("parses sender filters (trims, upper-cases, drops empties)", () => {
    expect(parseSenderFilter("MPESA,Paybill")).toEqual(["MPESA", "PAYBILL"]);
    expect(parseSenderFilter(" mpesa ,, paybill ")).toEqual(["MPESA", "PAYBILL"]);
    expect(parseSenderFilter("")).toEqual([]);
  });

  it("maps speed modes to poll intervals, NORMAL stays 15s", () => {
    expect(pollIntervalForSpeedMode("SLOW")).toBe(30_000);
    expect(pollIntervalForSpeedMode("NORMAL")).toBe(15_000);
    expect(pollIntervalForSpeedMode("FAST")).toBe(8_000);
    expect(pollIntervalForSpeedMode("ULTRA")).toBe(5_000);
  });

  it("resolves defaults when no row exists, and merges a partial row", () => {
    const fresh = resolveSellerSettings(7, null);
    expect(fresh.storefrontId).toBe(7);
    expect(fresh.ussdTimeoutSeconds).toBe(DEFAULT_SELLER_SETTINGS.ussdTimeoutSeconds);
    expect(fresh.processPaybillSales).toBe(true);
    const merged = resolveSellerSettings(7, { ussdTimeoutSeconds: 90, speedMode: "ULTRA" });
    expect(merged.ussdTimeoutSeconds).toBe(90);
    expect(merged.speedMode).toBe("ULTRA");
    expect(merged.ussdSim).toBe("AUTO");
  });
});

describe("device permission reports (Phase 16)", () => {
  it("accepts a full report and fills missing keys with null (unknown)", () => {
    const result = validateDevicePermissions({ accessibility: true, callPhone: false, sendSms: true });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.accessibility).toBe(true);
    expect(result.value.callPhone).toBe(false);
    expect(result.value.readContacts).toBe(null);
    expect(result.value.notifications).toBe(null);
  });

  it("rejects non-boolean permission values", () => {
    expect(validateDevicePermissions({ accessibility: "yes" }).ok).toBe(false);
    expect(validateDevicePermissions(null).ok).toBe(false);
    expect(validateDevicePermissions([]).ok).toBe(false);
  });
});
