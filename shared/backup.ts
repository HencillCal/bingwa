// Phase 48 — Encrypted Backup & Restore.
//
// A seller can download an encrypted backup of their own shop data
// (plans/offers, settings incl. message templates, customers, pending
// schedules) and restore it later — e.g. onto a fresh shop. The file is
// encrypted in the browser with a password the seller chooses; the
// server never sees that password and never stores the file. On restore
// the browser decrypts locally and sends the plaintext JSON to the
// server, which validates it here (shared, pure) before applying it to
// the seller's own storefront only.
//
// Hard boundary: tokens, token balances, subscriptions, orders and
// payments are NEVER exported and NEVER restored. They are money state
// owned by the server ledger, not shop configuration. A payload that
// even mentions token/balance/subscription/payment fields is rejected
// outright (fail closed) rather than silently stripped, so a tampered
// or foreign file can never smuggle money state in. Row ids and
// storefront ids are stripped: identity is re-derived on restore
// (offers by name + category, customers by phone, schedules by offer
// name + category), so a backup can move between shops safely.

import { normalizeKenyanPhoneInput } from "./phones";
import {
  DEFAULT_SELLER_SETTINGS,
  validateSellerSettingsInput,
  type SellerSettingsInput,
} from "./sellerSettings";

export const BACKUP_COLLECTIONS = ["offers", "settings", "customers", "schedules"] as const;
export type BackupCollection = (typeof BACKUP_COLLECTIONS)[number];

/** Restore caps. Sized so a full backup stays well under the 2 MB API body limit. */
export const BACKUP_CAPS = {
  offers: 1000,
  customers: 5000,
  schedules: 1000,
  offerSchedulesPerOffer: 14,
} as const;

export type BackupOfferSchedule = { startTime: string; endTime: string };

export type BackupOffer = {
  name: string;
  /** Plan type/category as stored on the catalogue product, e.g. "Data". */
  category: string;
  value: string;
  validity: string;
  description: string | null;
  priceKes: number;
  available: boolean;
  ussdCode: string | null;
  referencePriceKes: number | null;
  paymentMode: "TILL_SIM" | "ALL";
  executeSim: "SIM1" | "SIM2";
  notificationSim: "SIM1" | "SIM2";
  autoRetry: boolean;
  autoRetryMax: number;
  pointsEnabled: boolean;
  isTunukiwa: boolean;
  confirmationSmsEnabled: boolean;
  confirmationSmsTemplate: string | null;
  confirmationSmsSimSlot: "SIM1" | "SIM2" | null;
  /** Daily active windows; empty = always active. */
  schedules: BackupOfferSchedule[];
  /** Fallback plan, referenced by name + category (never by id). */
  alternativeOffer: { name: string; category: string } | null;
};

export type BackupCustomer = {
  /** Canonical +254… form. */
  phone: string;
  name: string | null;
  status: "ACTIVE" | "AUTO_OFF" | "BLACKLISTED";
};

export type BackupSchedule = {
  customerPhone: string;
  customerName: string | null;
  offerName: string;
  offerCategory: string;
  /** ISO timestamp. Only pending sales are backed up. */
  scheduledFor: string;
  notes: string | null;
};

export type BackupPayload = {
  version: 1;
  exportedAt: string;
  collections: {
    offers?: BackupOffer[];
    settings?: SellerSettingsInput;
    customers?: BackupCustomer[];
    schedules?: BackupSchedule[];
  };
};

export type BackupSummary = {
  offers: number;
  settings: boolean;
  customers: number;
  schedules: number;
};

export function summarizeBackup(payload: BackupPayload): BackupSummary {
  return {
    offers: payload.collections.offers?.length ?? 0,
    settings: payload.collections.settings !== undefined,
    customers: payload.collections.customers?.length ?? 0,
    schedules: payload.collections.schedules?.length ?? 0,
  };
}

/** Identity key for an offer across shops: name + category, case-insensitive. */
export function offerBackupKey(name: string, category: string): string {
  return `${category.trim().toLowerCase()}\n${name.trim().toLowerCase()}`;
}

// ---------------------------------------------------------------------------
// Validation. Unknown fields are stripped; forbidden money fields reject
// the whole payload; any invalid item rejects the whole payload before a
// single row is written, so a restore never half-applies a bad file.
// ---------------------------------------------------------------------------

// Note: "payment" alone is not forbidden — a plan's paymentMode is shop
// configuration, not money state. Payment records are caught by the
// exact "payments" key below.
const FORBIDDEN_KEY_PATTERN = /token|balance|subscription/i;
const FORBIDDEN_KEYS = new Set(["orders", "payments", "totalSpentKes", "totalPurchases", "executedOrderId"]);

function findForbiddenKey(value: unknown, path: string): string | null {
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      const hit = findForbiddenKey(value[i], `${path}[${i}]`);
      if (hit) return hit;
    }
    return null;
  }
  if (value && typeof value === "object") {
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      if (FORBIDDEN_KEYS.has(key) || FORBIDDEN_KEY_PATTERN.test(key)) return `${path}.${key}`;
      const hit = findForbiddenKey(child, `${path}.${key}`);
      if (hit) return hit;
    }
  }
  return null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function cleanString(value: unknown, min: number, max: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length >= min && trimmed.length <= max ? trimmed : null;
}

function cleanNullableString(value: unknown, max: number): string | null | undefined {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (trimmed.length > max) return undefined;
  return trimmed.length === 0 ? null : trimmed;
}

function cleanBool(value: unknown, fallback: boolean): boolean | null {
  if (value === undefined) return fallback;
  return typeof value === "boolean" ? value : null;
}

function cleanInt(value: unknown, min: number, max: number): number | null {
  return typeof value === "number" && Number.isInteger(value) && value >= min && value <= max ? value : null;
}

const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;
// Charset only, deliberately looser than validateUssdCode: a stored code
// that predates the *pn* rule must still round-trip through its own
// backup. The executor dials what the seller saved, same as today.
const USSD_CODE_PATTERN = /^[*#0-9a-zA-Z]+$/;

type ItemResult<T> = { ok: true; value: T } | { ok: false; error: string };

function validateOffer(raw: unknown, index: number): ItemResult<BackupOffer> {
  const at = `Plan ${index + 1}`;
  if (!isRecord(raw)) return { ok: false, error: `${at} is not an object.` };
  const name = cleanString(raw.name, 2, 160);
  if (!name) return { ok: false, error: `${at} needs a name of 2–160 characters.` };
  const category = cleanString(raw.category, 2, 64);
  if (!category) return { ok: false, error: `${at} ("${name}") needs a type/category.` };
  const value = cleanString(raw.value, 1, 64);
  if (!value) return { ok: false, error: `${at} ("${name}") needs a value (e.g. 250MB).` };
  const validity = cleanString(raw.validity, 1, 64);
  if (!validity) return { ok: false, error: `${at} ("${name}") needs a validity (e.g. 24 Hours).` };
  const description = cleanNullableString(raw.description, 500);
  if (description === undefined) return { ok: false, error: `${at} ("${name}") description is too long.` };
  const priceKes = cleanInt(raw.priceKes, 1, 100000);
  if (priceKes === null) return { ok: false, error: `${at} ("${name}") price must be a whole KES amount between 1 and 100000.` };
  const available = cleanBool(raw.available, true);
  if (available === null) return { ok: false, error: `${at} ("${name}") available must be true or false.` };
  const ussdCode = cleanNullableString(raw.ussdCode, 64);
  if (ussdCode === undefined || (ussdCode !== null && !USSD_CODE_PATTERN.test(ussdCode))) {
    return { ok: false, error: `${at} ("${name}") has an invalid USSD code.` };
  }
  let referencePriceKes: number | null = null;
  if (raw.referencePriceKes !== undefined && raw.referencePriceKes !== null) {
    referencePriceKes = cleanInt(raw.referencePriceKes, 1, 100000);
    if (referencePriceKes === null) return { ok: false, error: `${at} ("${name}") reference price is invalid.` };
  }
  const paymentMode = raw.paymentMode === undefined ? "TILL_SIM" : raw.paymentMode;
  if (paymentMode !== "TILL_SIM" && paymentMode !== "ALL") return { ok: false, error: `${at} ("${name}") payment mode is invalid.` };
  const executeSim = raw.executeSim === undefined ? "SIM1" : raw.executeSim;
  if (executeSim !== "SIM1" && executeSim !== "SIM2") return { ok: false, error: `${at} ("${name}") execute SIM is invalid.` };
  const notificationSim = raw.notificationSim === undefined ? "SIM1" : raw.notificationSim;
  if (notificationSim !== "SIM1" && notificationSim !== "SIM2") return { ok: false, error: `${at} ("${name}") notification SIM is invalid.` };
  const autoRetry = cleanBool(raw.autoRetry, true);
  if (autoRetry === null) return { ok: false, error: `${at} ("${name}") auto-retry must be true or false.` };
  const autoRetryMax = raw.autoRetryMax === undefined ? 1 : cleanInt(raw.autoRetryMax, 0, 5);
  if (autoRetryMax === null) return { ok: false, error: `${at} ("${name}") auto-retry limit must be 0–5.` };
  const pointsEnabled = cleanBool(raw.pointsEnabled, false);
  if (pointsEnabled === null) return { ok: false, error: `${at} ("${name}") points must be true or false.` };
  const isTunukiwa = cleanBool(raw.isTunukiwa, false);
  if (isTunukiwa === null) return { ok: false, error: `${at} ("${name}") Tunukiwa flag must be true or false.` };
  const confirmationSmsEnabled = cleanBool(raw.confirmationSmsEnabled, false);
  if (confirmationSmsEnabled === null) return { ok: false, error: `${at} ("${name}") confirmation SMS must be true or false.` };
  const confirmationSmsTemplate = cleanNullableString(raw.confirmationSmsTemplate, 255);
  if (confirmationSmsTemplate === undefined) return { ok: false, error: `${at} ("${name}") confirmation SMS text is too long.` };
  const confirmationSmsSimSlot = raw.confirmationSmsSimSlot === undefined ? null : raw.confirmationSmsSimSlot;
  if (confirmationSmsSimSlot !== null && confirmationSmsSimSlot !== "SIM1" && confirmationSmsSimSlot !== "SIM2") {
    return { ok: false, error: `${at} ("${name}") confirmation SMS SIM is invalid.` };
  }
  const schedules: BackupOfferSchedule[] = [];
  if (raw.schedules !== undefined) {
    if (!Array.isArray(raw.schedules) || raw.schedules.length > BACKUP_CAPS.offerSchedulesPerOffer) {
      return { ok: false, error: `${at} ("${name}") has too many active-time windows (max ${BACKUP_CAPS.offerSchedulesPerOffer}).` };
    }
    for (const window of raw.schedules) {
      if (!isRecord(window) || typeof window.startTime !== "string" || typeof window.endTime !== "string"
        || !TIME_PATTERN.test(window.startTime) || !TIME_PATTERN.test(window.endTime)) {
        return { ok: false, error: `${at} ("${name}") has an invalid active-time window (use HH:MM).` };
      }
      schedules.push({ startTime: window.startTime, endTime: window.endTime });
    }
  }
  let alternativeOffer: BackupOffer["alternativeOffer"] = null;
  if (raw.alternativeOffer !== undefined && raw.alternativeOffer !== null) {
    if (!isRecord(raw.alternativeOffer)) return { ok: false, error: `${at} ("${name}") fallback plan is invalid.` };
    const altName = cleanString(raw.alternativeOffer.name, 2, 160);
    const altCategory = cleanString(raw.alternativeOffer.category, 2, 64);
    if (!altName || !altCategory) return { ok: false, error: `${at} ("${name}") fallback plan needs a name and type.` };
    alternativeOffer = { name: altName, category: altCategory };
  }
  return {
    ok: true,
    value: {
      name, category, value, validity, description, priceKes, available, ussdCode,
      referencePriceKes, paymentMode, executeSim, notificationSim, autoRetry,
      autoRetryMax, pointsEnabled, isTunukiwa, confirmationSmsEnabled,
      confirmationSmsTemplate, confirmationSmsSimSlot, schedules, alternativeOffer,
    },
  };
}

function validateCustomer(raw: unknown, index: number): ItemResult<BackupCustomer> {
  const at = `Customer ${index + 1}`;
  if (!isRecord(raw)) return { ok: false, error: `${at} is not an object.` };
  const phone = normalizeKenyanPhoneInput(raw.phone);
  if (!phone) return { ok: false, error: `${at} does not have a valid Kenyan mobile number.` };
  const name = cleanNullableString(raw.name, 120);
  if (name === undefined) return { ok: false, error: `${at} (${phone}) name is too long.` };
  const status = raw.status === undefined ? "ACTIVE" : raw.status;
  if (status !== "ACTIVE" && status !== "AUTO_OFF" && status !== "BLACKLISTED") {
    return { ok: false, error: `${at} (${phone}) status is invalid.` };
  }
  return { ok: true, value: { phone, name, status } };
}

function validateSchedule(raw: unknown, index: number): ItemResult<BackupSchedule> {
  const at = `Schedule ${index + 1}`;
  if (!isRecord(raw)) return { ok: false, error: `${at} is not an object.` };
  const customerPhone = normalizeKenyanPhoneInput(raw.customerPhone);
  if (!customerPhone) return { ok: false, error: `${at} does not have a valid Kenyan mobile number.` };
  const customerName = cleanNullableString(raw.customerName, 120);
  if (customerName === undefined) return { ok: false, error: `${at} customer name is too long.` };
  const offerName = cleanString(raw.offerName, 2, 160);
  if (!offerName) return { ok: false, error: `${at} needs the plan name it was scheduled for.` };
  const offerCategory = cleanString(raw.offerCategory, 2, 64);
  if (!offerCategory) return { ok: false, error: `${at} needs the plan type it was scheduled for.` };
  if (typeof raw.scheduledFor !== "string" || Number.isNaN(Date.parse(raw.scheduledFor))) {
    return { ok: false, error: `${at} needs a valid date and time.` };
  }
  const notes = cleanNullableString(raw.notes, 500);
  if (notes === undefined) return { ok: false, error: `${at} notes are too long.` };
  return {
    ok: true,
    value: {
      customerPhone, customerName, offerName, offerCategory,
      scheduledFor: new Date(raw.scheduledFor).toISOString(), notes,
    },
  };
}

export type ValidatedBackup =
  | { ok: true; value: BackupPayload }
  | { ok: false; error: string };

/**
 * Validate a decrypted backup payload (untrusted input). Returns a clean
 * payload containing only known collections and known fields, or one
 * plain-language error. Duplicate offers (same name + type) or duplicate
 * customer phones inside one file are rejected — which copy would win is
 * not something restore should guess.
 */
export function validateBackupPayload(input: unknown): ValidatedBackup {
  if (!isRecord(input)) return { ok: false, error: "This backup file is not in the expected format." };
  const forbidden = findForbiddenKey(input, "backup");
  if (forbidden) {
    return { ok: false, error: "This file mentions tokens, balances, subscriptions, orders or payments. Those are never part of a backup and the file was refused." };
  }
  if (input.version !== 1) return { ok: false, error: "This backup version is not supported." };
  if (!isRecord(input.collections)) return { ok: false, error: "This backup has no collections to restore." };
  const collections: BackupPayload["collections"] = {};
  let present = 0;

  if (input.collections.offers !== undefined) {
    if (!Array.isArray(input.collections.offers)) return { ok: false, error: "Backup plans must be a list." };
    if (input.collections.offers.length > BACKUP_CAPS.offers) {
      return { ok: false, error: `This backup has more than ${BACKUP_CAPS.offers} plans; restore at most ${BACKUP_CAPS.offers} at a time.` };
    }
    const offers: BackupOffer[] = [];
    const seen = new Set<string>();
    const seenNames = new Set<string>();
    for (let i = 0; i < input.collections.offers.length; i += 1) {
      const result = validateOffer(input.collections.offers[i], i);
      if (!result.ok) return result;
      const key = offerBackupKey(result.value.name, result.value.category);
      if (seen.has(key)) return { ok: false, error: `This backup lists the plan "${result.value.name}" (${result.value.category}) twice.` };
      seen.add(key);
      // A shop cannot hold two plans with the same name even in different
      // categories (catalogue unique index), so such a file can never
      // restore cleanly — refuse it up front instead of half-applying.
      const nameKey = result.value.name.trim().toLowerCase();
      if (seenNames.has(nameKey)) return { ok: false, error: `This backup lists two plans named "${result.value.name}". Rename one and try again.` };
      seenNames.add(nameKey);
      offers.push(result.value);
    }
    collections.offers = offers;
    present += 1;
  }

  if (input.collections.settings !== undefined) {
    if (!isRecord(input.collections.settings)) return { ok: false, error: "Backup settings must be an object." };
    // Strip unknown keys (incl. any storefrontId) before the strict
    // settings validator runs; known keys are range/enum checked there.
    const known = new Set(Object.keys(DEFAULT_SELLER_SETTINGS));
    const filtered: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(input.collections.settings)) {
      // Phase 49 — the Eddy Pay token is a secret: a backup never
      // carries it and a restore never sets it.
      if (key === "eddyPayApiToken") continue;
      if (known.has(key)) filtered[key] = value;
    }
    const validated = validateSellerSettingsInput(filtered);
    if (!validated.ok) return { ok: false, error: `Backup settings are invalid: ${validated.error}` };
    collections.settings = validated.value;
    present += 1;
  }

  if (input.collections.customers !== undefined) {
    if (!Array.isArray(input.collections.customers)) return { ok: false, error: "Backup customers must be a list." };
    if (input.collections.customers.length > BACKUP_CAPS.customers) {
      return { ok: false, error: `This backup has more than ${BACKUP_CAPS.customers} customers; restore at most ${BACKUP_CAPS.customers} at a time.` };
    }
    const customers: BackupCustomer[] = [];
    const seen = new Set<string>();
    for (let i = 0; i < input.collections.customers.length; i += 1) {
      const result = validateCustomer(input.collections.customers[i], i);
      if (!result.ok) return result;
      if (seen.has(result.value.phone)) return { ok: false, error: `This backup lists customer ${result.value.phone} twice.` };
      seen.add(result.value.phone);
      customers.push(result.value);
    }
    collections.customers = customers;
    present += 1;
  }

  if (input.collections.schedules !== undefined) {
    if (!Array.isArray(input.collections.schedules)) return { ok: false, error: "Backup schedules must be a list." };
    if (input.collections.schedules.length > BACKUP_CAPS.schedules) {
      return { ok: false, error: `This backup has more than ${BACKUP_CAPS.schedules} schedules; restore at most ${BACKUP_CAPS.schedules} at a time.` };
    }
    const schedules: BackupSchedule[] = [];
    for (let i = 0; i < input.collections.schedules.length; i += 1) {
      const result = validateSchedule(input.collections.schedules[i], i);
      if (!result.ok) return result;
      schedules.push(result.value);
    }
    collections.schedules = schedules;
    present += 1;
  }

  if (present === 0) return { ok: false, error: "This backup has nothing to restore." };
  const exportedAt = typeof input.exportedAt === "string" && !Number.isNaN(Date.parse(input.exportedAt))
    ? new Date(input.exportedAt).toISOString()
    : new Date(0).toISOString();
  return { ok: true, value: { version: 1, exportedAt, collections } };
}

// ---------------------------------------------------------------------------
// Restore planning (pure): match incoming rows against what the shop
// already has. The server applies the plan; planning itself writes nothing.
// ---------------------------------------------------------------------------

export function planOfferRestore<T extends { name: string; category: string }>(
  existing: T[],
  incoming: BackupOffer[],
): { create: BackupOffer[]; update: { existing: T; incoming: BackupOffer }[] } {
  const byKey = new Map(existing.map(row => [offerBackupKey(row.name, row.category), row]));
  const create: BackupOffer[] = [];
  const update: { existing: T; incoming: BackupOffer }[] = [];
  for (const offer of incoming) {
    const match = byKey.get(offerBackupKey(offer.name, offer.category));
    if (match) update.push({ existing: match, incoming: offer });
    else create.push(offer);
  }
  return { create, update };
}

export function planCustomerRestore<T extends { phone: string }>(
  existing: T[],
  incoming: BackupCustomer[],
): { create: BackupCustomer[]; update: { existing: T; incoming: BackupCustomer }[] } {
  const byPhone = new Map(existing.map(row => [row.phone, row]));
  const create: BackupCustomer[] = [];
  const update: { existing: T; incoming: BackupCustomer }[] = [];
  for (const customer of incoming) {
    const match = byPhone.get(customer.phone);
    if (match) update.push({ existing: match, incoming: customer });
    else create.push(customer);
  }
  return { create, update };
}

export type ScheduleSkipReason = "offer-not-found" | "in-the-past" | "already-scheduled" | "customer-blacklisted";

/**
 * Decide which backed-up schedules can be inserted. A schedule is only
 * inserted when its plan exists in the shop (after any plans restored
 * from the same file), its time is still in the future (a past schedule
 * would fire immediately), the customer is not blacklisted, and an
 * identical pending sale is not already there. Everything else is
 * skipped and reported — never guessed at.
 */
export function planScheduleRestore(
  incoming: BackupSchedule[],
  context: {
    /** offerBackupKey set of plans present in the shop after offer restore. */
    offerKeys: ReadonlySet<string>;
    /** `${phone}\n${offerKey}\n${scheduledForISO}` of pending sales already present. */
    pendingKeys: ReadonlySet<string>;
    blacklistedPhones: ReadonlySet<string>;
    now: Date;
  },
): { insert: BackupSchedule[]; skipped: { schedule: BackupSchedule; reason: ScheduleSkipReason }[] } {
  const insert: BackupSchedule[] = [];
  const skipped: { schedule: BackupSchedule; reason: ScheduleSkipReason }[] = [];
  const planned = new Set<string>();
  for (const schedule of incoming) {
    const key = offerBackupKey(schedule.offerName, schedule.offerCategory);
    const pendingKey = `${schedule.customerPhone}\n${key}\n${schedule.scheduledFor}`;
    if (!context.offerKeys.has(key)) skipped.push({ schedule, reason: "offer-not-found" });
    else if (new Date(schedule.scheduledFor).getTime() <= context.now.getTime()) skipped.push({ schedule, reason: "in-the-past" });
    else if (context.blacklistedPhones.has(schedule.customerPhone)) skipped.push({ schedule, reason: "customer-blacklisted" });
    else if (context.pendingKeys.has(pendingKey) || planned.has(pendingKey)) skipped.push({ schedule, reason: "already-scheduled" });
    else {
      planned.add(pendingKey);
      insert.push(schedule);
    }
  }
  return { insert, skipped };
}

export type BackupRestoreResult = {
  offersCreated: number;
  offersUpdated: number;
  customersCreated: number;
  customersUpdated: number;
  settingsApplied: boolean;
  schedulesCreated: number;
  schedulesSkipped: number;
};

// ---------------------------------------------------------------------------
// Encryption envelope. Runs in the browser (WebCrypto); the server never
// sees the password or the encrypted file. AES-GCM-256 with a key from
// PBKDF2-SHA256. The format/version string is bound as additional data,
// so a header cannot be swapped onto another ciphertext.
// ---------------------------------------------------------------------------

export const BACKUP_FILE_FORMAT = "bingwa-backup";
export const BACKUP_PBKDF2_ITERATIONS = 210_000;
const MIN_PBKDF2_ITERATIONS = 100_000;
const MAX_PBKDF2_ITERATIONS = 2_000_000;
export const BACKUP_PASSWORD_MIN_LENGTH = 8;

export type BackupEnvelope = {
  format: typeof BACKUP_FILE_FORMAT;
  version: 1;
  kdf: "PBKDF2-SHA256";
  iterations: number;
  salt: string;
  iv: string;
  data: string;
};

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

async function deriveBackupKey(password: string, salt: Uint8Array, iterations: number): Promise<CryptoKey> {
  const material = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveKey"],
  );
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", hash: "SHA-256", salt: salt as BufferSource, iterations },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

const ENVELOPE_AAD = new TextEncoder().encode(`${BACKUP_FILE_FORMAT}:1`);

export async function encryptBackup(payload: BackupPayload, password: string): Promise<BackupEnvelope> {
  if (password.length < BACKUP_PASSWORD_MIN_LENGTH) {
    throw new Error(`Backup password must be at least ${BACKUP_PASSWORD_MIN_LENGTH} characters.`);
  }
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveBackupKey(password, salt, BACKUP_PBKDF2_ITERATIONS);
  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: iv as BufferSource, additionalData: ENVELOPE_AAD as BufferSource },
    key,
    new TextEncoder().encode(JSON.stringify(payload)),
  );
  return {
    format: BACKUP_FILE_FORMAT,
    version: 1,
    kdf: "PBKDF2-SHA256",
    iterations: BACKUP_PBKDF2_ITERATIONS,
    salt: bytesToBase64(salt),
    iv: bytesToBase64(iv),
    data: bytesToBase64(new Uint8Array(ciphertext)),
  };
}

export type DecryptedBackup =
  | { ok: true; value: BackupPayload }
  | { ok: false; error: string };

/** Decrypt a .bingwa-backup file's text. A wrong password is a clean error, never a partial payload. */
export async function decryptBackup(fileText: string, password: string): Promise<DecryptedBackup> {
  let envelope: unknown;
  try {
    envelope = JSON.parse(fileText);
  } catch {
    return { ok: false, error: "This is not a Bingwa backup file." };
  }
  if (!isRecord(envelope) || envelope.format !== BACKUP_FILE_FORMAT || envelope.version !== 1
    || envelope.kdf !== "PBKDF2-SHA256"
    || typeof envelope.iterations !== "number"
    || envelope.iterations < MIN_PBKDF2_ITERATIONS || envelope.iterations > MAX_PBKDF2_ITERATIONS
    || typeof envelope.salt !== "string" || typeof envelope.iv !== "string" || typeof envelope.data !== "string") {
    return { ok: false, error: "This is not a supported Bingwa backup file." };
  }
  let salt: Uint8Array;
  let iv: Uint8Array;
  let data: Uint8Array;
  try {
    salt = base64ToBytes(envelope.salt);
    iv = base64ToBytes(envelope.iv);
    data = base64ToBytes(envelope.data);
  } catch {
    return { ok: false, error: "This backup file is damaged." };
  }
  if (salt.length < 16 || iv.length !== 12 || data.length === 0) {
    return { ok: false, error: "This backup file is damaged." };
  }
  let plaintext: ArrayBuffer;
  try {
    const key = await deriveBackupKey(password, salt, envelope.iterations);
    plaintext = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: iv as BufferSource, additionalData: ENVELOPE_AAD as BufferSource },
      key,
      data as BufferSource,
    );
  } catch {
    return { ok: false, error: "Wrong password, or this backup file is damaged. Nothing was restored." };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder().decode(plaintext));
  } catch {
    return { ok: false, error: "This backup file is damaged. Nothing was restored." };
  }
  const validated = validateBackupPayload(parsed);
  if (!validated.ok) return { ok: false, error: validated.error };
  return { ok: true, value: validated.value };
}
