// Phase 16 — Permissions + Advanced Setup (Bingwa Auto APK port).
//
// Per-shop executor settings. The APK's Advanced Setup screen has one
// settings screen for the whole phone; here settings live per storefront
// on the server so the website and the executor phone always agree.
//
// Honesty rule: a setting is only "honoured" when some code actually
// reads it. Which settings are honoured where is listed in
// docs/phases/PHASE-16-PERMISSIONS-ADVANCED-SETUP.md and
// docs/phases/PHASE-18-STORED-SETTINGS.md. Phase 18 gave machinery to
// every stored-only setting except the sender filter (see below), so only
// the sender filter is still "saved — not yet active".

export type UssdSimSetting = "AUTO" | "SIM1" | "SIM2";
export type SpeedMode = "SLOW" | "NORMAL" | "FAST" | "ULTRA";

export interface SellerSettings {
  storefrontId: number;
  /** Which SIM the executor dials USSD on when a plan does not pin one. */
  ussdSim: UssdSimSetting;
  /** Seconds the executor waits for a USSD dialog before giving up. */
  ussdTimeoutSeconds: number;
  /** Incoming-SMS sender IDs whose payments the shop listens for. Still stored only: payments arrive as Daraja C2B callbacks, which carry no sender ID, and the executor does not observe SMS — there is no sender to filter. See docs/phases/PHASE-18-STORED-SETTINGS.md. */
  senderFilter: string;
  /** When off, Daraja C2B (Paybill) payments for this shop are recorded as IGNORED and never mark an order PAID. */
  processPaybillSales: boolean;
  /** Seconds the executor waits after a job is claimed before dialling. */
  delayAfterPaymentSeconds: number;
  /** Master switch for automatic retries after a failed USSD execution. */
  autoRetry: boolean;
  /** Cap on automatic retries (0–5); the per-offer limit still applies below it. */
  autoRetryMax: number;
  /** How fast the executor polls for the next job (see POLL_INTERVAL_MS). */
  speedMode: SpeedMode;
  remoteControl: boolean;
  cloudSync: boolean;
  keepScreenOn: boolean;
  autoSaveContacts: boolean;
  resolveMaskedNumbers: boolean;
  welcomeSms: boolean;
  welcomeSmsText: string;
  globalAutoConfirmationSms: boolean;
  // Phase 47 — customer outcome messages. Each outcome has its own
  // switch + editable template; all default OFF, so nothing changes
  // until the seller turns one on. Placeholders: {bundle} {amount}
  // {phone} {date} {shopName}.
  failedSms: boolean;
  failedSmsText: string;
  unavailableSms: boolean;
  unavailableSmsText: string;
  disabledSms: boolean;
  disabledSmsText: string;
  alreadyRecommendedSms: boolean;
  alreadyRecommendedSmsText: string;
  autoScheduledSms: boolean;
  autoScheduledSmsText: string;
}

export type SellerSettingsInput = Partial<Omit<SellerSettings, "storefrontId">>;

export const DEFAULT_SELLER_SETTINGS: Omit<SellerSettings, "storefrontId"> = {
  ussdSim: "AUTO",
  // The APK default is 40s; the executor's previous hard-coded default was
  // 45s for a job and 30s for a manual dial. 40 matches the APK.
  ussdTimeoutSeconds: 40,
  senderFilter: "MPESA,Paybill",
  processPaybillSales: true,
  delayAfterPaymentSeconds: 0,
  autoRetry: true,
  // 5 is the per-offer maximum, so the default never lowers an offer's
  // own retry limit — existing retry behaviour is unchanged until the
  // seller turns this down.
  autoRetryMax: 5,
  speedMode: "NORMAL",
  // Phase 18 — these three were stored-only in Phase 16, so their stored
  // defaults (false) were arbitrary: no behaviour was ever attached to
  // them. Now that they gate real behaviour, the defaults must preserve
  // the behaviour sellers already have: the website already drives the
  // executor remotely (pause, settings), the executor already uploads
  // contacts and permission reports, and customers are already
  // auto-created on orders (Phase 13). A seller who wants them off can
  // still turn each one off — the toggles are real now, not decorative.
  remoteControl: true,
  cloudSync: true,
  keepScreenOn: false,
  autoSaveContacts: true,
  resolveMaskedNumbers: false,
  welcomeSms: false,
  welcomeSmsText: "",
  globalAutoConfirmationSms: false,
  failedSms: false,
  failedSmsText: "Sorry, we could not send {bundle} to {phone}. Please contact us and we will help you.",
  unavailableSms: false,
  unavailableSmsText: "We received KES {amount} but it does not match any package. Text us for the available offers.",
  disabledSms: false,
  disabledSmsText: "Sorry, {bundle} is temporarily unavailable. Please try again later or contact us.",
  alreadyRecommendedSms: false,
  alreadyRecommendedSmsText: "Your number already has {bundle} active today, so it was not sent again.",
  autoScheduledSms: false,
  autoScheduledSmsText: "Your {bundle} is scheduled for {date}. Thank you for choosing us.",
};

/** Executor poll interval per speed mode. NORMAL (15s) is the previous hard-coded interval. */
export const POLL_INTERVAL_MS: Record<SpeedMode, number> = {
  SLOW: 30_000,
  NORMAL: 15_000,
  FAST: 8_000,
  ULTRA: 5_000,
};

export function pollIntervalForSpeedMode(mode: SpeedMode): number {
  return POLL_INTERVAL_MS[mode] ?? POLL_INTERVAL_MS.NORMAL;
}

export const USSD_SIM_SETTINGS: UssdSimSetting[] = ["AUTO", "SIM1", "SIM2"];
export const SPEED_MODES: SpeedMode[] = ["SLOW", "NORMAL", "FAST", "ULTRA"];

/** Settings that are stored but have no machinery behind them yet. The UI must label them "saved — not yet active". Phase 18 left only the sender filter here: payments arrive as Daraja C2B callbacks, which carry no sender ID, and the executor does not observe SMS, so there is no sender to filter. */
export const STORED_ONLY_SETTING_KEYS = [
  "senderFilter",
] as const;

const MAX_SENDER_FILTER_ENTRIES = 10;
const SENDER_ID_PATTERN = /^[A-Z0-9]{1,11}$/;

/** Split a comma-separated sender filter into clean upper-case sender IDs. */
export function parseSenderFilter(raw: string): string[] {
  return raw
    .split(",")
    .map(part => part.trim().toUpperCase())
    .filter(part => part.length > 0);
}

function isIntInRange(value: unknown, min: number, max: number): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= min && value <= max;
}

export type ValidatedSettingsInput =
  | { ok: true; value: SellerSettingsInput }
  | { ok: false; error: string };

/**
 * Validate a partial settings update from the browser. Unknown keys are
 * rejected (the input is strict) and every field is range/enum checked
 * server-side — the browser is never trusted with the values.
 */
export function validateSellerSettingsInput(input: unknown): ValidatedSettingsInput {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return { ok: false, error: "Settings must be an object." };
  }
  const knownKeys = new Set(Object.keys(DEFAULT_SELLER_SETTINGS));
  const value: SellerSettingsInput = {};
  for (const [key, raw] of Object.entries(input as Record<string, unknown>)) {
    if (!knownKeys.has(key)) return { ok: false, error: `Unknown setting: ${key}.` };
    switch (key) {
      case "ussdSim":
        if (raw !== "AUTO" && raw !== "SIM1" && raw !== "SIM2") return { ok: false, error: "SIM must be Auto, SIM 1 or SIM 2." };
        value.ussdSim = raw;
        break;
      case "ussdTimeoutSeconds":
        if (!isIntInRange(raw, 10, 120)) return { ok: false, error: "USSD timeout must be between 10 and 120 seconds." };
        value.ussdTimeoutSeconds = raw;
        break;
      case "senderFilter": {
        if (typeof raw !== "string") return { ok: false, error: "Sender filter must be text." };
        const senders = parseSenderFilter(raw);
        if (senders.length === 0) return { ok: false, error: "Sender filter needs at least one sender, e.g. MPESA,Paybill." };
        if (senders.length > MAX_SENDER_FILTER_ENTRIES) return { ok: false, error: `Sender filter allows at most ${MAX_SENDER_FILTER_ENTRIES} senders.` };
        const bad = senders.find(sender => !SENDER_ID_PATTERN.test(sender));
        if (bad) return { ok: false, error: `Sender "${bad}" is invalid — use 1–11 letters or digits.` };
        value.senderFilter = [...new Set(senders)].join(",");
        break;
      }
      case "processPaybillSales":
      case "autoRetry":
      case "remoteControl":
      case "cloudSync":
      case "keepScreenOn":
      case "autoSaveContacts":
      case "resolveMaskedNumbers":
      case "welcomeSms":
      case "globalAutoConfirmationSms":
      case "failedSms":
      case "unavailableSms":
      case "disabledSms":
      case "alreadyRecommendedSms":
      case "autoScheduledSms":
        if (typeof raw !== "boolean") return { ok: false, error: `${key} must be true or false.` };
        (value as Record<string, boolean>)[key] = raw;
        break;
      case "delayAfterPaymentSeconds":
        if (!isIntInRange(raw, 0, 300)) return { ok: false, error: "Delay after payment must be between 0 and 300 seconds." };
        value.delayAfterPaymentSeconds = raw;
        break;
      case "autoRetryMax":
        if (!isIntInRange(raw, 0, 5)) return { ok: false, error: "Auto-retry limit must be between 0 and 5." };
        value.autoRetryMax = raw;
        break;
      case "speedMode":
        if (raw !== "SLOW" && raw !== "NORMAL" && raw !== "FAST" && raw !== "ULTRA") {
          return { ok: false, error: "Speed must be Slow, Normal, Fast or Ultra." };
        }
        value.speedMode = raw;
        break;
      case "welcomeSmsText":
      case "failedSmsText":
      case "unavailableSmsText":
      case "disabledSmsText":
      case "alreadyRecommendedSmsText":
      case "autoScheduledSmsText":
        if (typeof raw !== "string") return { ok: false, error: "Message text must be text." };
        if (raw.trim().length > 500) return { ok: false, error: "Message text must be at most 500 characters." };
        (value as Record<string, string>)[key] = raw.trim();
        break;
      default:
        return { ok: false, error: `Unknown setting: ${key}.` };
    }
  }
  return { ok: true, value };
}

/** Merge a stored row (possibly partial/null fields) over the defaults. */
export function resolveSellerSettings(
  storefrontId: number,
  row: Partial<Omit<SellerSettings, "storefrontId">> | null | undefined,
): SellerSettings {
  return { storefrontId, ...DEFAULT_SELLER_SETTINGS, ...(row ?? {}) };
}

/** Validate a device permission report. Keys are the permission ids the executor reports; values are true/false, or null when the phone could not tell. */
export const DEVICE_PERMISSION_KEYS = [
  "accessibility",
  "callPhone",
  "sendSms",
  "readPhoneState",
  "readPhoneNumbers",
  "readContacts",
  "batteryUnrestricted",
  "notifications",
] as const;

export type DevicePermissionKey = (typeof DEVICE_PERMISSION_KEYS)[number];
export type DevicePermissionState = Record<DevicePermissionKey, boolean | null>;

export type ValidatedPermissions =
  | { ok: true; value: DevicePermissionState }
  | { ok: false; error: string };

export function validateDevicePermissions(input: unknown): ValidatedPermissions {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return { ok: false, error: "Permissions must be an object." };
  }
  const value = {} as DevicePermissionState;
  for (const key of DEVICE_PERMISSION_KEYS) {
    const raw = (input as Record<string, unknown>)[key];
    if (raw === undefined || raw === null) {
      value[key] = null;
    } else if (typeof raw === "boolean") {
      value[key] = raw;
    } else {
      return { ok: false, error: `Permission ${key} must be true, false or omitted.` };
    }
  }
  return { ok: true, value };
}
