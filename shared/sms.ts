// Phase 14 — Bulk SMS (Bingwa Auto APK port).
//
// Pure SMS helpers, shared by the browser and the server. Nothing here
// touches a network or a database: part counting, template rendering and
// message validation only. Sending itself happens on the executor phone
// via Android SmsManager (see server/db.ts and android-executor), never
// from this module.

export const MAX_SMS_PARTS = 5;
export const MAX_BULK_SMS_RECIPIENTS = 2000;
export const BULK_SMS_BATCH_SIZE = 20;

export type SmsTemplateKey = "data" | "minutes" | "sms" | "follow_up" | "thank_you";

export type SmsTemplate = {
  key: SmsTemplateKey;
  label: string;
  text: string;
};

// The first three texts are the APK's templates, verbatim. Follow Up and
// Thank You are new texts written for this port in the same style — the
// APK showed the two template names but this port had no verbatim text
// for them, so they are labelled as new in docs/phases/PHASE-14-BULK-SMS.md.
export const SMS_TEMPLATES: SmsTemplate[] = [
  {
    key: "data",
    label: "Data Bundles Available",
    text: "Hi! We have affordable data bundles starting from KES 19 for 1 hour. Reply or call us to purchase.",
  },
  {
    key: "minutes",
    label: "Minutes Bundles Available",
    text: "Hi! Get affordable call minutes bundles from KES 22. Reply or call us to purchase.",
  },
  {
    key: "sms",
    label: "SMS Bundles Available",
    text: "Hi! SMS bundles available from KES 5 for 20sms. Reply or call us to purchase.",
  },
  {
    key: "follow_up",
    label: "Follow Up",
    text: "Hi! Just checking in — your favourite bundles are still available. Reply or call us to order.",
  },
  {
    key: "thank_you",
    label: "Thank You",
    text: "Thank you for buying from us! We appreciate your business and look forward to serving you again.",
  },
];

export function smsTemplateByKey(key: string | null | undefined): SmsTemplate | null {
  if (!key) return null;
  return SMS_TEMPLATES.find(template => template.key === key) ?? null;
}

/**
 * Render a template, substituting {shopName} and {bundle}. A placeholder
 * with no value supplied is removed rather than sent literally, so a
 * customer never receives a raw "{bundle}".
 */
export function renderSmsTemplate(
  template: string,
  variables: { shopName?: string | null; bundle?: string | null; amount?: string | number | null; phone?: string | null; date?: string | null },
): string {
  return template
    .replaceAll("{shopName}", variables.shopName?.trim() ?? "")
    .replaceAll("{bundle}", variables.bundle?.trim() ?? "")
    .replaceAll("{amount}", variables.amount == null ? "" : String(variables.amount))
    .replaceAll("{phone}", variables.phone?.trim() ?? "")
    .replaceAll("{date}", variables.date?.trim() ?? "");
}

// GSM 03.38 default alphabet, extension-table characters, and the Latin
// letters it also carries. Anything outside this set (emoji, CJK, most
// symbols beyond ASCII) forces UCS-2 encoding.
const GSM_7BIT_EXTENSION_CHARS = new Set(["^", "{", "}", "\\", "[", "~", "]", "|", "€"]);
const GSM_7BIT_LATIN_EXTRA =
  "ÀÁÂÃÄÅÆÇÈÉÊËÌÍÎÏÑÒÓÔÕÖØÙÚÛÜÝÞßàáâãäåæçèéêëìíîïñòóôõöøùúûüýþÿ¡¿§";

function gsmSeptetLength(text: string): number | null {
  let length = 0;
  for (const char of text) {
    if (GSM_7BIT_EXTENSION_CHARS.has(char)) {
      length += 2;
      continue;
    }
    const code = char.codePointAt(0) ?? 0;
    if (
      (code >= 0x20 && code <= 0x7e) ||
      code === 0x0a ||
      code === 0x0d ||
      GSM_7BIT_LATIN_EXTRA.includes(char)
    ) {
      length += 1;
      continue;
    }
    return null;
  }
  return length;
}

export type SmsEncoding = "GSM_7BIT" | "UCS2";

export type SmsPartCount = {
  encoding: SmsEncoding;
  /** Characters (GSM septets, or Unicode code points for UCS-2). */
  characters: number;
  /** How many SMS parts this message needs. 0 for an empty message. */
  parts: number;
  /** Characters allowed in each part at this part count (160/153, or 70/67). */
  charsPerPart: number;
};

/**
 * Count the SMS parts a message needs. GSM 7-bit: 160 chars in one part,
 * 153 per part once concatenated. UCS-2 (emoji, non-Latin text): 70 in
 * one part, 67 per part once concatenated.
 */
export function countSmsParts(text: string): SmsPartCount {
  const gsmLength = gsmSeptetLength(text);
  if (gsmLength !== null) {
    if (gsmLength === 0) return { encoding: "GSM_7BIT", characters: 0, parts: 0, charsPerPart: 160 };
    if (gsmLength <= 160) return { encoding: "GSM_7BIT", characters: gsmLength, parts: 1, charsPerPart: 160 };
    return { encoding: "GSM_7BIT", characters: gsmLength, parts: Math.ceil(gsmLength / 153), charsPerPart: 153 };
  }
  const length = [...text].length;
  if (length === 0) return { encoding: "UCS2", characters: 0, parts: 0, charsPerPart: 70 };
  if (length <= 70) return { encoding: "UCS2", characters: length, parts: 1, charsPerPart: 70 };
  return { encoding: "UCS2", characters: length, parts: Math.ceil(length / 67), charsPerPart: 67 };
}

/** The APK's "Write a message first" gate, plus the 5-part ceiling. */
export function validateBulkSmsMessage(text: unknown): { ok: true; message: string; parts: SmsPartCount } | { ok: false; error: string } {
  if (typeof text !== "string" || text.trim().length === 0) {
    return { ok: false, error: "Write a message first." };
  }
  const message = text.trim();
  const parts = countSmsParts(message);
  if (parts.parts > MAX_SMS_PARTS) {
    return { ok: false, error: `Message is too long: ${parts.parts} SMS parts (maximum ${MAX_SMS_PARTS}). Shorten it before sending.` };
  }
  return { ok: true, message, parts };
}
