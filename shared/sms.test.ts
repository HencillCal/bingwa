import { describe, expect, it } from "vitest";
import {
  MAX_SMS_PARTS,
  SMS_TEMPLATES,
  countSmsParts,
  renderSmsTemplate,
  smsTemplateByKey,
  validateBulkSmsMessage,
} from "./sms";

describe("SMS part counting (shared/sms.ts)", () => {
  it("counts a short GSM message as one part of 160", () => {
    const counted = countSmsParts("Hello, your bundle is ready.");
    expect(counted).toEqual({ encoding: "GSM_7BIT", characters: 28, parts: 1, charsPerPart: 160 });
  });

  it("counts exactly 160 GSM characters as one part and 161 as two", () => {
    expect(countSmsParts("a".repeat(160)).parts).toBe(1);
    expect(countSmsParts("a".repeat(161)).parts).toBe(2);
    expect(countSmsParts("a".repeat(161)).charsPerPart).toBe(153);
  });

  it("counts concatenated GSM parts at 153 characters each", () => {
    expect(countSmsParts("a".repeat(306)).parts).toBe(2);
    expect(countSmsParts("a".repeat(307)).parts).toBe(3);
  });

  it("counts GSM extension characters as two septets each", () => {
    // 159 plain chars + "^" (2 septets) = 161 septets -> 2 parts.
    expect(countSmsParts("a".repeat(159) + "^").parts).toBe(2);
    expect(countSmsParts("a".repeat(158) + "^").parts).toBe(1);
  });

  it("counts emoji text as UCS-2: 70 in one part, 71 in two", () => {
    const emoji = "🎉".repeat(70);
    expect(countSmsParts(emoji)).toEqual({ encoding: "UCS2", characters: 70, parts: 1, charsPerPart: 70 });
    expect(countSmsParts("🎉".repeat(71)).parts).toBe(2);
    expect(countSmsParts("🎉".repeat(134)).parts).toBe(2);
    expect(countSmsParts("🎉".repeat(135)).parts).toBe(3);
  });

  it("counts an empty message as zero parts", () => {
    expect(countSmsParts("")).toEqual({ encoding: "GSM_7BIT", characters: 0, parts: 0, charsPerPart: 160 });
  });

  it("counts the APK data template as one part", () => {
    const template = smsTemplateByKey("data");
    expect(template).not.toBeNull();
    expect(countSmsParts(template!.text).parts).toBe(1);
  });
});

describe("SMS templates", () => {
  it("has all five APK template names", () => {
    expect(SMS_TEMPLATES.map(template => template.key)).toEqual(["data", "minutes", "sms", "follow_up", "thank_you"]);
  });

  it("keeps the three APK template texts verbatim", () => {
    expect(smsTemplateByKey("data")?.text).toBe(
      "Hi! We have affordable data bundles starting from KES 19 for 1 hour. Reply or call us to purchase.",
    );
    expect(smsTemplateByKey("minutes")?.text).toBe(
      "Hi! Get affordable call minutes bundles from KES 22. Reply or call us to purchase.",
    );
    expect(smsTemplateByKey("sms")?.text).toBe(
      "Hi! SMS bundles available from KES 5 for 20sms. Reply or call us to purchase.",
    );
  });

  it("returns null for an unknown template key", () => {
    expect(smsTemplateByKey("nope")).toBeNull();
    expect(smsTemplateByKey(null)).toBeNull();
  });

  it("renders {shopName} and {bundle} placeholders and drops unfilled ones", () => {
    expect(renderSmsTemplate("Hi from {shopName}: {bundle} is here.", { shopName: "Bingwa", bundle: "1GB" })).toBe(
      "Hi from Bingwa: 1GB is here.",
    );
    expect(renderSmsTemplate("Hi from {shopName}: {bundle} is here.", {})).toBe("Hi from :  is here.");
  });
});

describe("bulk SMS message validation", () => {
  it("rejects an empty message — the APK's 'Write a message first' gate", () => {
    expect(validateBulkSmsMessage("")).toEqual({ ok: false, error: "Write a message first." });
    expect(validateBulkSmsMessage("   ")).toEqual({ ok: false, error: "Write a message first." });
    expect(validateBulkSmsMessage(null)).toEqual({ ok: false, error: "Write a message first." });
  });

  it("rejects a message over the 5-part ceiling", () => {
    const result = validateBulkSmsMessage("a".repeat(160 * MAX_SMS_PARTS + 1));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/maximum 5/);
  });

  it("accepts a message at exactly the 5-part ceiling", () => {
    const result = validateBulkSmsMessage("a".repeat(153 * 5));
    expect(result.ok).toBe(true);
  });

  it("trims the message it accepts", () => {
    const result = validateBulkSmsMessage("  Hello  ");
    expect(result).toEqual({
      ok: true,
      message: "Hello",
      parts: { encoding: "GSM_7BIT", characters: 5, parts: 1, charsPerPart: 160 },
    });
  });
});
