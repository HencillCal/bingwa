// Phase 16 — Permissions + Advanced Setup (Bingwa Auto APK port).
//
// Per-shop executor settings. The APK's Advanced Setup screen has one
// settings screen for the whole phone; here settings live per storefront
// on the server so the website and the executor phone always agree.
//
// Honesty rule: a setting is only "honoured" when some code actually
// reads it. Phase 49 gave the sender filter real machinery (the executor
// only syncs SMS from verified senders) and added USSD/app settings; the
// few still stored-only are listed in STORED_ONLY_SETTING_KEYS below and
// labelled "saved — not yet active" in the UI. See
// docs/phases/PHASE-49-MPESA-INBOX-EXECUTOR-SETTINGS.md.

export type UssdSimSetting = "AUTO" | "SIM1" | "SIM2";
export type SpeedMode = "SLOW" | "NORMAL" | "FAST" | "ULTRA";
export type ThemeSetting = "LIGHT" | "DARK" | "SYSTEM";
export type WeekStartSetting = "MONDAY" | "SUNDAY";
export type HomeDataRange = "TODAY" | "LAST_7_DAYS" | "LAST_30_DAYS" | "ALL_TIME";
// Phase 52 — "For all plans" global plan settings (Data plans page).
// PLAN keeps each plan's own setting; SIM1/SIM2 or ON/OFF override every
// plan. Honoured server-side in job claim (execute/notification SIM),
// retry resolution, customer-message SIM and the effective points flag.
export type { GlobalSimSetting, GlobalSwitchSetting } from "./plansLibrary";
import type { GlobalSimSetting, GlobalSwitchSetting } from "./plansLibrary";

export interface SellerSettings {
  storefrontId: number;
  /** Which SIM the executor dials USSD on when a plan does not pin one. */
  ussdSim: UssdSimSetting;
  /** Seconds the executor waits for a USSD dialog before giving up. */
  ussdTimeoutSeconds: number;
  /** Verified Senders (Phase 49): incoming-SMS sender IDs the executor may sync to the M-PESA inbox. Any other sender is ignored on the phone and rejected again on the server. */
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
  // Phase 49 — M-PESA inbox + OFFERS auto-reply. All default OFF.
  /** Sync payment SMS from verified senders to the M-PESA Messages page. */
  mpesaInboxSync: boolean;
  /** On app launch, scan the SMS inbox for payment messages missed while the app was closed. */
  scanMissedSmsOnLaunch: boolean;
  /** Reply to an incoming SMS containing OFFERS with the published price list (max 1/hour per sender). */
  offersAutoReply: boolean;
  // Phase 49 — USSD settings (executor-applied).
  /** Seconds the executor waits before dialling a retry job. */
  retryDelaySeconds: number;
  /** Milliseconds to let a USSD dialog settle before closing it / between key steps. */
  keyInputDelayMs: number;
  /** Close finished USSD dialogs automatically (current behaviour). */
  autoCloseDialogs: boolean;
  /** Post a phone notification when a job fails or cannot be confirmed. */
  notifyOnFailed: boolean;
  /** Show "processing" in the executor notification while a job runs. */
  notifyOnProcessing: boolean;
  /** Vibrate the executor phone when a job finishes. */
  hapticFeedback: boolean;
  // Phase 49 — app settings.
  theme: ThemeSetting;
  /** Stored only: no weekly view aligns to a week start yet. */
  weekStart: WeekStartSetting;
  homeDataRange: HomeDataRange;
  /** Delete inbox messages / executor logs older than this many days. 0 = keep forever. */
  autoDeleteDays: number;
  /** Client metrics: a buyer first seen within this many days counts as new. */
  newClientDays: number;
  /** Client metrics: a buyer with no purchase for this many days counts as churn risk. */
  churnClientDays: number;
  /** Stored only: number used to learn USSD menu signatures; no learning runs yet. */
  signatureLearningNumber: string;
  /** Write new customers into the phone's contacts (needs contacts permission on the phone). */
  clientToContactsSync: boolean;
  /** Executor local notifications (alerts; the running-service notice always shows). */
  pushNotifications: boolean;
  /**
   * Eddy Pay SMS API token. Write-only: the server stores it and only
   * ever returns it masked (••••last4). Not connected to anything yet —
   * no Eddy Pay endpoint is called. Sending the masked value back means
   * "keep the saved token"; sending "" clears it.
   */
  eddyPayApiToken: string;
  // Phase 52 — "For all plans" overrides (all default PLAN = today's
  // per-plan behaviour, so nothing changes until the seller sets one).
  /** SIM bundles are sent from, for every plan. */
  globalExecuteSim: GlobalSimSetting;
  /** SIM customer messages are sent from, for every plan. */
  globalMessageSim: GlobalSimSetting;
  /** Auto-retry for every plan. */
  globalAutoRetry: GlobalSwitchSetting;
  /** Points for every plan. */
  globalPoints: GlobalSwitchSetting;
}

export type SellerSettingsInput = Partial<Omit<SellerSettings, "storefrontId">>;

export const DEFAULT_SELLER_SETTINGS: Omit<SellerSettings, "storefrontId"> = {
  ussdSim: "AUTO",
  // The APK default is 40s; the executor's previous hard-coded default was
  // 45s for a job and 30s for a manual dial. 40 matches the APK.
  ussdTimeoutSeconds: 40,
  senderFilter: "MPESA,SAFARICOM,BINGWA-PAY,334",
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
  // Phase 49 — every new switch defaults to today's behaviour: inbox
  // sync, missed-scan and OFFERS reply off; no retry/key delays; dialogs
  // auto-close as they do now; processing notice on, failure alerts and
  // vibration off; theme follows the phone; nothing auto-deletes.
  mpesaInboxSync: false,
  scanMissedSmsOnLaunch: false,
  offersAutoReply: false,
  retryDelaySeconds: 0,
  keyInputDelayMs: 0,
  autoCloseDialogs: true,
  notifyOnFailed: false,
  notifyOnProcessing: true,
  hapticFeedback: false,
  theme: "SYSTEM",
  weekStart: "MONDAY",
  homeDataRange: "LAST_7_DAYS",
  autoDeleteDays: 0,
  newClientDays: 7,
  churnClientDays: 30,
  signatureLearningNumber: "",
  clientToContactsSync: false,
  pushNotifications: true,
  eddyPayApiToken: "",
  globalExecuteSim: "PLAN",
  globalMessageSim: "PLAN",
  globalAutoRetry: "PLAN",
  globalPoints: "PLAN",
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
export const THEME_SETTINGS: ThemeSetting[] = ["LIGHT", "DARK", "SYSTEM"];
export const WEEK_START_SETTINGS: WeekStartSetting[] = ["MONDAY", "SUNDAY"];
export const HOME_DATA_RANGES: HomeDataRange[] = ["TODAY", "LAST_7_DAYS", "LAST_30_DAYS", "ALL_TIME"];

/** Settings that are stored but have no machinery behind them yet. The UI must label them "saved — not yet active". Phase 49 made the sender filter real (verified-sender SMS sync); these three remain stored-only: no weekly view aligns to weekStart, no signature learning runs, and Eddy Pay is not connected (token stored masked, never called). */
export const STORED_ONLY_SETTING_KEYS = [
  "weekStart",
  "signatureLearningNumber",
  "eddyPayApiToken",
] as const;

const MAX_SENDER_FILTER_ENTRIES = 10;
const SENDER_ID_PATTERN = /^[A-Z0-9][A-Z0-9-]{0,14}$/;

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
        if (senders.length === 0) return { ok: false, error: "Verified senders needs at least one sender, e.g. MPESA,SAFARICOM,BINGWA-PAY,334." };
        if (senders.length > MAX_SENDER_FILTER_ENTRIES) return { ok: false, error: `Sender filter allows at most ${MAX_SENDER_FILTER_ENTRIES} senders.` };
        const bad = senders.find(sender => !SENDER_ID_PATTERN.test(sender));
        if (bad) return { ok: false, error: `Sender "${bad}" is invalid — use letters, digits and hyphens, e.g. BINGWA-PAY.` };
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
      case "mpesaInboxSync":
      case "scanMissedSmsOnLaunch":
      case "offersAutoReply":
      case "autoCloseDialogs":
      case "notifyOnFailed":
      case "notifyOnProcessing":
      case "hapticFeedback":
      case "clientToContactsSync":
      case "pushNotifications":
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
      case "retryDelaySeconds":
        if (!isIntInRange(raw, 0, 120)) return { ok: false, error: "Retry delay must be between 0 and 120 seconds." };
        value.retryDelaySeconds = raw;
        break;
      case "keyInputDelayMs":
        if (!isIntInRange(raw, 0, 5000)) return { ok: false, error: "Key input delay must be between 0 and 5000 milliseconds." };
        value.keyInputDelayMs = raw;
        break;
      case "theme":
        if (raw !== "LIGHT" && raw !== "DARK" && raw !== "SYSTEM") return { ok: false, error: "Theme must be Light, Dark or System." };
        value.theme = raw;
        break;
      case "weekStart":
        if (raw !== "MONDAY" && raw !== "SUNDAY") return { ok: false, error: "Week must start on Monday or Sunday." };
        value.weekStart = raw;
        break;
      case "homeDataRange":
        if (raw !== "TODAY" && raw !== "LAST_7_DAYS" && raw !== "LAST_30_DAYS" && raw !== "ALL_TIME") {
          return { ok: false, error: "Home data range must be Today, Last 7 days, Last 30 days or All time." };
        }
        value.homeDataRange = raw;
        break;
      case "autoDeleteDays":
        if (!isIntInRange(raw, 0, 3650)) return { ok: false, error: "Auto-delete must be between 0 (off) and 3650 days." };
        value.autoDeleteDays = raw;
        break;
      case "newClientDays":
        if (!isIntInRange(raw, 1, 90)) return { ok: false, error: "New-client window must be between 1 and 90 days." };
        value.newClientDays = raw;
        break;
      case "churnClientDays":
        if (!isIntInRange(raw, 1, 365)) return { ok: false, error: "Churn window must be between 1 and 365 days." };
        value.churnClientDays = raw;
        break;
      case "signatureLearningNumber": {
        if (typeof raw !== "string") return { ok: false, error: "Signature learning number must be text." };
        const cleaned = raw.trim();
        if (cleaned !== "" && !/^\+?\d{9,15}$/.test(cleaned)) {
          return { ok: false, error: "Signature learning number must be a phone number, or empty." };
        }
        value.signatureLearningNumber = cleaned;
        break;
      }
      case "eddyPayApiToken": {
        if (typeof raw !== "string") return { ok: false, error: "Eddy Pay token must be text." };
        if (raw.trim().length > 255) return { ok: false, error: "Eddy Pay token must be at most 255 characters." };
        value.eddyPayApiToken = raw.trim();
        break;
      }
      case "globalExecuteSim":
      case "globalMessageSim":
        if (raw !== "PLAN" && raw !== "SIM1" && raw !== "SIM2") {
          return { ok: false, error: "For-all-plans SIM must be Each plan's SIM, SIM 1 or SIM 2." };
        }
        (value as Record<string, string>)[key] = raw;
        break;
      case "globalAutoRetry":
      case "globalPoints":
        if (raw !== "PLAN" && raw !== "ON" && raw !== "OFF") {
          return { ok: false, error: "For-all-plans switch must be Each plan's setting, On or Off." };
        }
        (value as Record<string, string>)[key] = raw;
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
  "readSms",
  "receiveSms",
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
