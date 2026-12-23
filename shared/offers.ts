/**
 * Offer + signature import/export (Phase 11 — Import/Export Offers).
 *
 * The Bingwa Auto APK (ke.co.bingwa.companion) stores its catalogue as JSON
 * in the `offers__4.json` format: USSD codes carry a `pppp` PIN placeholder,
 * categories are lowercase `data | minutes | sms`, and offers may carry
 * Tunukiwa flags, alternative-offer fallbacks, time schedules and
 * confirmation-SMS settings. This module is the single place that converts
 * between that external format and the repo's canonical format:
 *
 * - USSD placeholder: APK `pppp` <-> repo `*pn*`. Conversion replaces the
 *   literal substring `pppp` with `pn` only, so `*180*5*2*pppp*1*1#`
 *   becomes `*180*5*2*pn*1*1#`. Never insert `*pn*` in place of `pppp`
 *   (that would double the asterisks and produce `*pn*` inside `*...*`).
 * - Category: `data` -> `Data`, `minutes` -> `Minutes`, `sms` -> `SMS`.
 * - Safaricom price: `safPriceKes` <-> `referencePriceKes` (nullable).
 * - `active` missing in the file means active; `active: false` maps to
 *   `available: false`.
 * - `value` / `validity` are not in the APK file; they are parsed from the
 *   offer name before ` - `, e.g. `1GB - 1Hr` -> value `1GB`, validity `1Hr`.
 *
 * Money is integer KES throughout. Nothing in this module touches the
 * database or the network; the server layer in `server/db.ts` owns
 * tenant-scoped persistence.
 */
import { validateUssdCode } from "./ussd";
import { normalizePlanCategory } from "./plansLibrary";

export type OfferType = "data" | "minutes" | "sms";
export type OfferCategory = "Data" | "Minutes" | "SMS";

export const OFFER_TYPE_TO_CATEGORY: Record<OfferType, OfferCategory> = {
  data: "Data",
  minutes: "Minutes",
  sms: "SMS",
};

export const OFFER_CATEGORY_TO_TYPE: Record<OfferCategory, OfferType> = {
  Data: "data",
  Minutes: "minutes",
  SMS: "sms",
};

export interface ExternalOfferSchedule {
  startTime: string;
  endTime: string;
}

export interface ExternalOffer {
  id: string;
  name: string;
  type: OfferType;
  /** Phase 52 — library grouping label (e.g. "Daily Data"); overrides the type-derived category. */
  category?: string;
  priceKes: number;
  safPriceKes?: number;
  ussdCode: string;
  isTunukiwa?: boolean;
  alternativeOfferId?: string;
  schedules?: ExternalOfferSchedule[];
  active?: boolean;
  // Phase 29 — the offer's own delivery-confirmation text. It is sent
  // only after delivery is confirmed (executor reports DELIVERED, or
  // the seller marks the order delivered); a verified payment alone
  // never sends it (server/db.ts queueOrderConfirmationSmsWithDb).
  confirmationSmsEnabled?: boolean;
  confirmationSmsTemplate?: string;
  confirmationSmsSimSlot?: number | string;
}

export interface ExternalSignatureStep {
  stepIndex: number;
  selectedOption: string;
  expectedLabel: string;
  fullScreenText: string;
}

export interface ExternalSignature {
  offerId: string;
  ussd: string;
  sim: number;
  approved: boolean;
  verificationEnabled: boolean;
  steps: ExternalSignatureStep[];
}

/** An offer after conversion to the repo's canonical format. */
export interface ParsedOffer {
  externalKey: string;
  name: string;
  /** Type-derived category, or the Phase 52 library category when supplied. */
  category: string;
  value: string;
  validity: string;
  priceKes: number;
  referencePriceKes: number | null;
  /** Canonical repo USSD code, using the `*pn*` placeholder. */
  ussdCode: string;
  isTunukiwa: boolean;
  alternativeExternalKey: string | null;
  schedules: ExternalOfferSchedule[];
  available: boolean;
  confirmationSmsEnabled: boolean;
  confirmationSmsTemplate: string | null;
  confirmationSmsSimSlot: "SIM1" | "SIM2" | null;
}

export interface ParsedSignature {
  /** External key of the offer this signature belongs to. */
  offerExternalKey: string;
  ussd: string;
  sim: number;
  approved: boolean;
  verificationEnabled: boolean;
  steps: ExternalSignatureStep[];
}

export interface ImportIssue {
  /** Position in the imported file (0-based), when known. */
  index?: number;
  externalKey?: string;
  message: string;
}

export interface ParsedOfferImport {
  offers: ParsedOffer[];
  /** Entries rejected for a validation error; they were not imported. */
  errors: ImportIssue[];
  /** Non-fatal problems with entries that were still imported (or skipped). */
  warnings: ImportIssue[];
  /** Entries skipped as within-file duplicates (same name + price + USSD). */
  skipped: number;
}

export interface ParsedSignatureImport {
  signatures: ParsedSignature[];
  errors: ImportIssue[];
  warnings: ImportIssue[];
  skipped: number;
}

/** APK `pppp` placeholder -> repo `pn` (inside the surrounding asterisks). */
export function convertApkUssdToRepo(code: string): string {
  return code.split("pppp").join("pn");
}

/** Repo `*pn*` placeholder -> APK `pppp`. */
export function convertRepoUssdToApk(code: string): string {
  return code.split("*pn*").join("*pppp*");
}

const TIME_PATTERN = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

export function isValidScheduleTime(value: unknown): value is string {
  return typeof value === "string" && TIME_PATTERN.test(value);
}

function minutesOfDay(time: string): number {
  const [hours, minutes] = time.split(":").map(Number);
  return hours * 60 + minutes;
}

/**
 * True when `now` falls inside at least one of the schedules. A schedule
 * whose start is after its end wraps overnight (e.g. 23:00 -> 19:00 means
 * 23:00 until 19:00 the next day); start == end means the whole day.
 * No schedules means always active. Times are local time.
 */
export function isScheduleActiveNow(schedules: ExternalOfferSchedule[], now: Date): boolean {
  if (schedules.length === 0) return true;
  const current = now.getHours() * 60 + now.getMinutes();
  return schedules.some(schedule => {
    const start = minutesOfDay(schedule.startTime);
    const end = minutesOfDay(schedule.endTime);
    if (start === end) return true;
    if (start < end) return current >= start && current < end;
    return current >= start || current < end;
  });
}

export function parseValueValidity(name: string): { value: string; validity: string } | null {
  const separator = name.indexOf(" - ");
  if (separator < 0) return null;
  const value = name.slice(0, separator).trim();
  const validity = name.slice(separator + 3).trim();
  if (!value || !validity) return null;
  return { value, validity };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function toSimSlot(value: unknown): "SIM1" | "SIM2" | null {
  if (value === 1 || value === "1" || value === "SIM1") return "SIM1";
  if (value === 2 || value === "2" || value === "SIM2") return "SIM2";
  return null;
}

function findAlternativeCycles(keys: Map<string, string | null>): string[][] {
  const cycles: string[][] = [];
  const seen = new Set<string>();
  for (const start of keys.keys()) {
    if (seen.has(start)) continue;
    const path: string[] = [];
    const inPath = new Set<string>();
    let current: string | null | undefined = start;
    while (current && keys.has(current) && !seen.has(current)) {
      if (inPath.has(current)) {
        cycles.push([...path.slice(path.indexOf(current)), current]);
        break;
      }
      inPath.add(current);
      path.push(current);
      current = keys.get(current) ?? null;
    }
    for (const key of path) seen.add(key);
  }
  return cycles;
}

export function parseOfferImport(input: unknown): ParsedOfferImport {
  const errors: ImportIssue[] = [];
  const warnings: ImportIssue[] = [];
  const offers: ParsedOffer[] = [];
  if (!Array.isArray(input)) {
    return { offers, errors: [{ message: "Import file must be a JSON array of offers." }], warnings, skipped: 0 };
  }

  const seenExternalKeys = new Set<string>();
  const seenDuplicates = new Set<string>();
  const ussdFirstPrice = new Map<string, number>();
  let skipped = 0;

  for (let index = 0; index < input.length; index++) {
    const raw = input[index];
    const issue = (message: string, externalKey?: string): ImportIssue =>
      externalKey ? { index, externalKey, message } : { index, message };
    if (!isRecord(raw)) {
      errors.push(issue("Offer must be a JSON object."));
      continue;
    }
    const externalKey = typeof raw.id === "string" ? raw.id.trim() : "";
    if (!externalKey) {
      errors.push(issue("Offer is missing an id."));
      continue;
    }
    if (seenExternalKeys.has(externalKey)) {
      errors.push(issue(`Duplicate offer id "${externalKey}" in the import file; only the first entry was kept.`, externalKey));
      continue;
    }
    seenExternalKeys.add(externalKey);

    const name = typeof raw.name === "string" ? raw.name.trim() : "";
    if (name.length < 2 || name.length > 160) {
      errors.push(issue("Offer name must be between 2 and 160 characters.", externalKey));
      continue;
    }
    const type = raw.type;
    if (type !== "data" && type !== "minutes" && type !== "sms") {
      errors.push(issue(`Offer type must be data, minutes or sms (got ${JSON.stringify(type)}).`, externalKey));
      continue;
    }
    if (typeof raw.priceKes !== "number" || !Number.isInteger(raw.priceKes) || raw.priceKes < 1 || raw.priceKes > 100000) {
      errors.push(issue("Offer priceKes must be an integer between 1 and 100000 KES.", externalKey));
      continue;
    }
    const safPriceKes =
      raw.safPriceKes === undefined || raw.safPriceKes === null ? null : raw.safPriceKes;
    if (safPriceKes !== null && (typeof safPriceKes !== "number" || !Number.isInteger(safPriceKes) || safPriceKes < 1 || safPriceKes > 100000)) {
      errors.push(issue("Offer safPriceKes must be an integer between 1 and 100000 KES when present.", externalKey));
      continue;
    }
    if (typeof raw.ussdCode !== "string" || !raw.ussdCode.trim()) {
      errors.push(issue("Offer is missing a ussdCode.", externalKey));
      continue;
    }
    const ussdCode = convertApkUssdToRepo(raw.ussdCode.trim());
    // validateUssdCode accepts "**188..." (it only checks the character set),
    // but a doubled asterisk is never a valid dial string.
    if (ussdCode.includes("**")) {
      errors.push(issue(`USSD code "${raw.ussdCode}" is invalid: it contains a doubled asterisk.`, externalKey));
      continue;
    }
    const ussdProblem = validateUssdCode(ussdCode);
    if (ussdProblem) {
      errors.push(issue(`USSD code "${raw.ussdCode}" is invalid: ${ussdProblem}`, externalKey));
      continue;
    }
    const parsedValue = parseValueValidity(name);
    if (!parsedValue) {
      errors.push(issue(`Could not derive bundle amount and validity from the name "${name}" (expected "value - validity").`, externalKey));
      continue;
    }

    const duplicateKey = `${name.toLowerCase()}|${raw.priceKes}|${ussdCode}`;
    if (seenDuplicates.has(duplicateKey)) {
      warnings.push(issue(`Duplicate of an earlier offer in the file (same name, price and USSD code); skipped.`, externalKey));
      skipped += 1;
      continue;
    }
    seenDuplicates.add(duplicateKey);

    const firstPrice = ussdFirstPrice.get(ussdCode);
    if (firstPrice !== undefined && firstPrice !== raw.priceKes) {
      warnings.push(issue(`USSD code ${ussdCode} is also used by another offer at KES ${firstPrice}; price is the only thing telling them apart.`, externalKey));
    } else if (firstPrice === undefined) {
      ussdFirstPrice.set(ussdCode, raw.priceKes);
    }

    const schedules: ExternalOfferSchedule[] = [];
    if (raw.schedules !== undefined && raw.schedules !== null) {
      if (!Array.isArray(raw.schedules)) {
        errors.push(issue("Offer schedules must be an array of {startTime, endTime}.", externalKey));
        continue;
      }
      let badSchedule = false;
      for (const schedule of raw.schedules) {
        if (!isRecord(schedule) || !isValidScheduleTime(schedule.startTime) || !isValidScheduleTime(schedule.endTime)) {
          errors.push(issue("Offer schedule times must be HH:MM (00:00-23:59).", externalKey));
          badSchedule = true;
          break;
        }
        schedules.push({ startTime: schedule.startTime, endTime: schedule.endTime });
      }
      if (badSchedule) continue;
    }

    let confirmationSmsSimSlot: "SIM1" | "SIM2" | null = null;
    if (raw.confirmationSmsSimSlot !== undefined && raw.confirmationSmsSimSlot !== null) {
      confirmationSmsSimSlot = toSimSlot(raw.confirmationSmsSimSlot);
      if (!confirmationSmsSimSlot) {
        errors.push(issue("confirmationSmsSimSlot must be 1 or 2 when present.", externalKey));
        continue;
      }
    }

    offers.push({
      externalKey,
      name,
      // Phase 52 — a supplied library category (e.g. "Daily Data") wins
      // over the type-derived one; normalised so duplicates merge.
      category: typeof raw.category === "string" && raw.category.trim()
        ? normalizePlanCategory(raw.category.slice(0, 64))
        : OFFER_TYPE_TO_CATEGORY[type],
      value: parsedValue.value,
      validity: parsedValue.validity,
      priceKes: raw.priceKes,
      referencePriceKes: safPriceKes,
      ussdCode,
      isTunukiwa: raw.isTunukiwa === true,
      alternativeExternalKey:
        typeof raw.alternativeOfferId === "string" && raw.alternativeOfferId.trim()
          ? raw.alternativeOfferId.trim()
          : null,
      schedules,
      available: raw.active !== false,
      confirmationSmsEnabled: raw.confirmationSmsEnabled === true,
      confirmationSmsTemplate:
        typeof raw.confirmationSmsTemplate === "string" && raw.confirmationSmsTemplate.trim()
          ? raw.confirmationSmsTemplate
          : null,
      confirmationSmsSimSlot,
    });
  }

  // Warnings that need the whole file: inactive alternatives and cycles.
  const byKey = new Map(offers.map(offer => [offer.externalKey, offer]));
  for (const offer of offers) {
    if (!offer.alternativeExternalKey) continue;
    const target = byKey.get(offer.alternativeExternalKey);
    if (target && !target.available) {
      warnings.push({
        externalKey: offer.externalKey,
        message: `Alternative offer "${offer.alternativeExternalKey}" is inactive in this file; it will be skipped at fulfilment time.`,
      });
    }
  }
  const cycles = findAlternativeCycles(new Map(offers.map(offer => [offer.externalKey, offer.alternativeExternalKey])));
  for (const cycle of cycles) {
    warnings.push({
      message: `Alternative-offer chain is cyclic (${cycle.join(" -> ")}); links in the cycle will be left unset on import.`,
    });
  }

  return { offers, errors, warnings, skipped };
}

export function parseSignatureImport(input: unknown): ParsedSignatureImport {
  const errors: ImportIssue[] = [];
  const warnings: ImportIssue[] = [];
  const signatures: ParsedSignature[] = [];
  if (!Array.isArray(input)) {
    return { signatures, errors: [{ message: "Import file must be a JSON array of signatures." }], warnings, skipped: 0 };
  }
  const seenOfferKeys = new Set<string>();
  let skipped = 0;
  for (let index = 0; index < input.length; index++) {
    const raw = input[index];
    const issue = (message: string, externalKey?: string): ImportIssue =>
      externalKey ? { index, externalKey, message } : { index, message };
    if (!isRecord(raw)) {
      errors.push(issue("Signature must be a JSON object."));
      continue;
    }
    const offerExternalKey = typeof raw.offerId === "string" ? raw.offerId.trim() : "";
    if (!offerExternalKey) {
      errors.push(issue("Signature is missing an offerId."));
      continue;
    }
    if (seenOfferKeys.has(offerExternalKey)) {
      warnings.push(issue(`Duplicate signature for offer "${offerExternalKey}"; only the first was kept.`, offerExternalKey));
      skipped += 1;
      continue;
    }
    seenOfferKeys.add(offerExternalKey);
    const ussd = typeof raw.ussd === "string" ? raw.ussd.trim() : "";
    if (ussd && (!ussd.startsWith("*") || !ussd.endsWith("#"))) {
      errors.push(issue(`Signature USSD "${ussd}" must start with * and end with #.`, offerExternalKey));
      continue;
    }
    const sim = raw.sim === undefined || raw.sim === null ? 1 : raw.sim;
    if (sim !== 1 && sim !== 2) {
      errors.push(issue("Signature sim must be 1 or 2.", offerExternalKey));
      continue;
    }
    if (!Array.isArray(raw.steps) || raw.steps.length === 0) {
      errors.push(issue("Signature must have at least one step.", offerExternalKey));
      continue;
    }
    const steps: ExternalSignatureStep[] = [];
    let badStep = false;
    for (let stepIndex = 0; stepIndex < raw.steps.length; stepIndex++) {
      const step = raw.steps[stepIndex];
      if (
        !isRecord(step) ||
        step.stepIndex !== stepIndex ||
        typeof step.selectedOption !== "string" ||
        typeof step.expectedLabel !== "string" ||
        typeof step.fullScreenText !== "string"
      ) {
        errors.push(issue(`Signature step ${stepIndex} must have stepIndex ${stepIndex}, selectedOption, expectedLabel and fullScreenText.`, offerExternalKey));
        badStep = true;
        break;
      }
      steps.push({
        stepIndex: step.stepIndex,
        selectedOption: step.selectedOption,
        expectedLabel: step.expectedLabel,
        fullScreenText: step.fullScreenText,
      });
    }
    if (badStep) continue;
    signatures.push({
      offerExternalKey,
      ussd,
      sim,
      approved: raw.approved === true,
      verificationEnabled: raw.verificationEnabled === true,
      steps,
    });
  }
  return { signatures, errors, warnings, skipped };
}

/** Row shape `exportOfferToExternal` accepts (a detailed catalogue row). */
export interface ExportableOffer {
  externalKey: string;
  name: string;
  /** Canonical category, or a Phase 52 library label like "Daily Data". */
  category: string;
  priceKes: number;
  referencePriceKes: number | null;
  ussdCode: string;
  isTunukiwa: boolean;
  alternativeExternalKey: string | null;
  schedules: ExternalOfferSchedule[];
  available: boolean;
  confirmationSmsEnabled: boolean;
  confirmationSmsTemplate: string | null;
  confirmationSmsSimSlot: "SIM1" | "SIM2" | null;
}

export function exportOfferToExternal(offer: ExportableOffer): ExternalOffer {
  const canonical = (["Data", "Minutes", "SMS"] as string[]).includes(offer.category)
    ? (offer.category as OfferCategory)
    : null;
  const external: ExternalOffer = {
    id: offer.externalKey,
    name: offer.name,
    // Non-canonical library categories (Daily Data etc.) export as data
    // type plus the category label, which import reads back exactly.
    type: canonical ? OFFER_CATEGORY_TO_TYPE[canonical] : "data",
    priceKes: offer.priceKes,
    ussdCode: convertRepoUssdToApk(offer.ussdCode),
    isTunukiwa: offer.isTunukiwa,
  };
  if (!canonical) external.category = offer.category;
  if (offer.referencePriceKes !== null) external.safPriceKes = offer.referencePriceKes;
  if (offer.alternativeExternalKey) external.alternativeOfferId = offer.alternativeExternalKey;
  if (offer.schedules.length > 0) external.schedules = offer.schedules;
  if (!offer.available) external.active = false;
  if (offer.confirmationSmsEnabled) external.confirmationSmsEnabled = true;
  if (offer.confirmationSmsTemplate) external.confirmationSmsTemplate = offer.confirmationSmsTemplate;
  if (offer.confirmationSmsSimSlot) external.confirmationSmsSimSlot = offer.confirmationSmsSimSlot === "SIM1" ? 1 : 2;
  return external;
}

export interface ExportableSignature {
  offerExternalKey: string;
  ussd: string;
  sim: number;
  approved: boolean;
  verificationEnabled: boolean;
  steps: ExternalSignatureStep[];
}

export function exportSignatureToExternal(signature: ExportableSignature): ExternalSignature {
  return {
    offerId: signature.offerExternalKey,
    ussd: signature.ussd,
    sim: signature.sim,
    approved: signature.approved,
    verificationEnabled: signature.verificationEnabled,
    steps: signature.steps,
  };
}

export interface SchedulableOffer {
  id: number;
  available: boolean;
  alternativeOfferId: number | null;
  schedules: ExternalOfferSchedule[];
}

/**
 * Follow an offer's alternative chain until an offer that is available and
 * inside its schedule window is found. Returns null when the chain is
 * exhausted, loops, or the starting offer does not exist. Inactive offers
 * are skipped, never returned.
 */
export function resolveActiveOffer(
  offers: SchedulableOffer[],
  startOfferId: number,
  now: Date = new Date(),
): SchedulableOffer | null {
  const byId = new Map(offers.map(offer => [offer.id, offer]));
  const visited = new Set<number>();
  let current = byId.get(startOfferId);
  while (current && !visited.has(current.id)) {
    visited.add(current.id);
    if (current.available && isScheduleActiveNow(current.schedules, now)) return current;
    if (current.alternativeOfferId === null) return null;
    current = byId.get(current.alternativeOfferId);
  }
  return null;
}

export interface AlternativeLinkPlan {
  offerId: number;
  alternativeOfferId: number | null;
}

/**
 * Second pass of an offer import: turn parsed offers' alternative external
 * keys into offer ids using the external-key -> offer-id map built by the
 * first (upsert) pass. Unknown alternatives are left unset with a warning.
 * Links that would close a cycle are left unset with a warning, so
 * `resolveActiveOffer` can never loop forever.
 */
export function planAlternativeLinks(
  parsed: ParsedOffer[],
  keyToOfferId: Map<string, number>,
): { links: AlternativeLinkPlan[]; warnings: ImportIssue[] } {
  const warnings: ImportIssue[] = [];
  const links: AlternativeLinkPlan[] = [];
  const planned = new Map<number, number | null>();
  for (const offer of parsed) {
    const offerId = keyToOfferId.get(offer.externalKey);
    if (offerId === undefined) continue;
    if (!offer.alternativeExternalKey) {
      planned.set(offerId, null);
      continue;
    }
    const alternativeId = keyToOfferId.get(offer.alternativeExternalKey);
    if (alternativeId === undefined) {
      warnings.push({
        externalKey: offer.externalKey,
        message: `Alternative offer "${offer.alternativeExternalKey}" was not found in this storefront; link left unset.`,
      });
      planned.set(offerId, null);
      continue;
    }
    planned.set(offerId, alternativeId);
  }
  // Drop links that close a cycle (walk each chain against a snapshot of the
  // planned links; a repeated id = cycle). Mutating `planned` while walking
  // would hide the cycle from the other members of the loop.
  const original = new Map(planned);
  for (const [offerId, alternativeId] of [...planned.entries()]) {
    if (alternativeId === null) continue;
    const chain = new Set<number>([offerId]);
    let current: number | null = alternativeId;
    let cyclic = false;
    while (current !== null) {
      if (chain.has(current)) {
        cyclic = true;
        break;
      }
      chain.add(current);
      current = original.get(current) ?? null;
    }
    if (cyclic) {
      warnings.push({ message: `Alternative-offer chain through offer ${offerId} is cyclic; its link was left unset.` });
      planned.set(offerId, null);
    }
  }
  for (const [offerId, alternativeOfferId] of planned.entries()) {
    links.push({ offerId, alternativeOfferId });
  }
  return { links, warnings };
}
