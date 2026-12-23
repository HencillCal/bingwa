import { createHash, randomBytes, randomInt, randomUUID } from "node:crypto";
import { and, asc, count, desc, eq, gte, inArray, isNull, lt, lte, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/mysql2";
import { accountVerificationCodes, adminOffers, auditEvents, backgroundJobs, bulkSmsCampaigns, bulkSmsRecipients, c2bCallbacks, catalogueProducts, customers, deviceLinks, mpesaInboxMessages, fulfillmentAttempts, InsertUser, offerSchedules, offerSignatures, orderItems, orders, passkeyChallenges, passkeyCredentials, paymentTransactions, scheduledSales, sellerApplications, sellerAutoSms, sellerMemberships, sellerOffers, sellerSettings, signatureSteps, supportMessages, tokenOffers, storefrontCards, storefronts, tokenReservations, users, ussdPurchases, ussdSubscriptions, ussdTokenBalances, ussdTokenDebits } from "../drizzle/schema";
import { ENV } from "./_core/env";
import { canReviewSellerApplication, normalizeKenyanPhone } from "./sellerValidation";
import { DarajaCallback, DarajaC2bCallback, DarajaStkQueryResult, buildStkReference, getDarajaConfig, initiateDarajaStkPush, queryDarajaStkPush } from "./daraja";
import { renderUssdCode } from "@shared/ussd";
import { matchesCustomerSearch, normalizeKenyanPhoneInput, resolveMaskedPhone } from "@shared/phones";
import { BULK_SMS_BATCH_SIZE, MAX_BULK_SMS_RECIPIENTS, renderSmsTemplate, smsTemplateByKey, validateBulkSmsMessage } from "@shared/sms";
import { last7NairobiDays, matchesTransactionSearch, transactionStatusGroup, transactionTimeWindow, type TransactionStatusGroup, type TransactionTimeFilter } from "@shared/transactions";
import { DEFAULT_SELLER_SETTINGS, validateDevicePermissions, validateSellerSettingsInput, type DevicePermissionState, type SellerSettings } from "@shared/sellerSettings";
import { computeSetupGuide, type SetupGuide } from "@shared/setupGuide";
import {
  buildOffersReply,
  customerInsight,
  decideInboxRerun,
  inboxDedupeKey,
  isMaskedSecret,
  maskSecret,
  parseMpesaSms,
  retentionCutoff,
  senderMatchesFilter,
  type CustomerInsight,
} from "@shared/mpesaInbox";
import {
  BACKUP_CAPS,
  offerBackupKey,
  planCustomerRestore,
  planOfferRestore,
  planScheduleRestore,
  validateBackupPayload,
  type BackupCollection,
  type BackupOffer,
  type BackupPayload,
  type BackupRestoreResult,
} from "@shared/backup";
import { computeSubscriptionWindow, tokenDebitForDelivery, USSD_PLANS, ussdAccessReason, ussdPlanByCode, type UssdAccessReason, type UssdPlan, type UssdPlanCode } from "@shared/ussdPlans";
import {
  exportOfferToExternal,
  exportSignatureToExternal,
  parseOfferImport,
  parseSignatureImport,
  planAlternativeLinks,
  resolveActiveOffer,
  type ImportIssue,
  type ParsedOffer,
  type SchedulableOffer,
} from "@shared/offers";
import {
  aggregateDeliveryStats,
  categoryForAdminOffer,
  detectLibraryChanges,
  planLibraryAddSelection,
  resolveGlobalSim,
  resolveGlobalSwitch,
  resolveRetryCap,
  type DeliveryStats,
} from "@shared/plansLibrary";
import { convertApkUssdToRepo } from "@shared/offers";
import defaultOffers from "./data/default-offers.json";
import defaultSignatures from "./data/default-signatures.json";
import { classifyFulfillmentError, FulfillmentOutcome, FulfillmentProvider, MockFulfillmentProvider, UnsupportedFulfillmentCapabilityError } from "./fulfillment";
import { createPhase9Runner, DevelopmentNotificationSink, WorkerScheduler } from "./workers";
import type { BackgroundJob, JobError, JobKind, JobStore } from "./workers";
import { LedgerPostingInput } from "./accounting";
import { createLedgerPostingWithDb, isDuplicateKeyError } from "./ledger";
import { appendTokenLedgerEntry, getTokenAvailability, getWalletStatementWithDb, recordStkCallbackRawWithDb, releaseReservation, reserveTokensForAttempt, settleReservation } from "./tokenLedger";
import { hashPassword, verifyPassword } from "./auth/password";
import { decryptDeviceToken, encryptDeviceToken, hashPasskeyChallenge, hashVerificationCode, verificationCodeMatches } from "./deviceSecurity";
import { emailCodesConfigured, sendEmail } from "./mailer";

export { emailCodesConfigured };
import { validatePasskeyPublicKey, verifyPasskeyAssertion, verifyPasskeyClientData } from "./passkey";

let _db: ReturnType<typeof drizzle> | null = null;

export async function getDb() {
  if (!_db && process.env.DATABASE_URL) {
    try {
      _db = drizzle(process.env.DATABASE_URL);
    } catch (error) {
      console.warn("[Database] Failed to connect:", error);
      _db = null;
    }
  }
  return _db;
}

type Database = NonNullable<Awaited<ReturnType<typeof getDb>>>;

export async function createLedgerPosting(input: LedgerPostingInput) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return createLedgerPostingWithDb(db, input);
}

export { createLedgerPostingWithDb };

// ---------------------------------------------------------------------------
// Phase 12 — Buying Tokens / Subscriptions (Bingwa Auto APK port).
//
// USSD plans are bought with Daraja STK Push and activated only from a
// verified Daraja callback — never from a client-reported success, and
// never from the APK's airtime-transfer flow, which has no Daraja callback
// for the server to verify (see docs/phases/PHASE-12-TOKEN-BUYING.md).
// Prices come from shared/ussdPlans.ts (server-side price authority).
// Bingwa earns from these subscription plans and token packs. There is
// no commission, weekly statement or separate Billing page.

export type UssdAccess = {
  canUseUssd: boolean;
  accessReason: UssdAccessReason;
  activeSubscription: { planCode: string; startsAt: Date; expiresAt: Date } | null;
  tokenBalance: number;
};

export async function getUssdAccessForStorefrontWithDb(db: Database, storefrontId: number, now = new Date()): Promise<UssdAccess> {
  const [subscriptionRows, balanceRows] = await Promise.all([
    db.select().from(ussdSubscriptions).where(and(eq(ussdSubscriptions.storefrontId, storefrontId), eq(ussdSubscriptions.status, "ACTIVE"))).orderBy(desc(ussdSubscriptions.expiresAt)).limit(1),
    db.select().from(ussdTokenBalances).where(eq(ussdTokenBalances.storefrontId, storefrontId)).limit(1),
  ]);
  const subscription = subscriptionRows[0];
  const activeSubscription = subscription && subscription.expiresAt.getTime() > now.getTime()
    ? { planCode: subscription.planCode, startsAt: subscription.startsAt, expiresAt: subscription.expiresAt }
    : null;
  const tokenBalance = Math.max(0, Number(balanceRows[0]?.balance ?? 0));
  const accessReason = ussdAccessReason({ activeSubscriptionExpiresAt: activeSubscription?.expiresAt ?? null, tokenBalance }, now);
  return { canUseUssd: accessReason !== "SUBSCRIPTION_REQUIRED", accessReason, activeSubscription, tokenBalance };
}

/** Phase 43 — admin-set token/subscription offers. Published offers are
 * what sellers see and can buy; the bundled USSD_PLANS are only the
 * fallback before the admin seeds any. */
export function tokenOfferToPlan(offer: {
  code: string; kind: "TIME" | "TOKENS"; label: string;
  durationDays: number | null; tokensGranted: number | null; amountKes: number;
  badge?: string | null;
}): UssdPlan {
  return {
    code: offer.code as UssdPlanCode,
    kind: offer.kind,
    label: offer.label,
    durationDays: offer.durationDays,
    tokensGranted: offer.tokensGranted,
    amountKes: offer.amountKes,
    perDayKes: offer.kind === "TIME" && offer.durationDays
      ? Math.floor(offer.amountKes / offer.durationDays) : null,
    perTokenKes: offer.kind === "TOKENS" && offer.tokensGranted
      ? Math.round((offer.amountKes / offer.tokensGranted) * 100) / 100 : null,
    validityLabel: offer.kind === "TOKENS"
      ? "No expiry"
      : offer.durationDays === 1 ? "1 day" : `${offer.durationDays} days`,
    badge: offer.badge ?? null,
  };
}

export async function listPublishedTokenPlans(db: Database): Promise<UssdPlan[]> {
  const rows = await db.select().from(tokenOffers)
    .orderBy(tokenOffers.sortOrder, tokenOffers.id);
  // Phase 44 — once the admin has offers, only published ones exist for
  // sellers; unpublishing everything hides everything. The bundled
  // catalogue is only the pre-seed fallback.
  if (rows.length === 0) return [...USSD_PLANS];
  return rows.filter(row => row.published).map(tokenOfferToPlan);
}

export async function listTokenOffers() {
  const db = await getDb();
  if (!db) return [];
  return db.select().from(tokenOffers).orderBy(tokenOffers.sortOrder, tokenOffers.id);
}

export async function saveTokenOffer(input: {
  id?: number;
  kind: "TIME" | "TOKENS";
  label: string;
  durationDays?: number | null;
  tokensGranted?: number | null;
  amountKes: number;
  badge?: string | null;
  published?: boolean;
}) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  if (input.kind === "TIME" && !(input.durationDays && input.durationDays >= 1)) {
    throw new Error("A time plan needs its duration in days.");
  }
  if (input.kind === "TOKENS" && !(input.tokensGranted && input.tokensGranted >= 1)) {
    throw new Error("A token pack needs how many tokens it grants.");
  }
  const values = {
    kind: input.kind,
    label: input.label.trim(),
    durationDays: input.kind === "TIME" ? input.durationDays! : null,
    tokensGranted: input.kind === "TOKENS" ? input.tokensGranted! : null,
    amountKes: input.amountKes,
    badge: input.badge?.trim() || null,
    published: input.published ?? false,
  };
  if (input.id) {
    await db.update(tokenOffers).set(values).where(eq(tokenOffers.id, input.id));
    return { id: input.id };
  }
  const base = input.kind === "TOKENS"
    ? `TOKENS_${values.tokensGranted}`
    : values.label.toUpperCase().replace(/[^A-Z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 30) || "PLAN";
  const code = `${base}_${Date.now().toString(36).toUpperCase()}`.slice(0, 64);
  const inserted = await db.insert(tokenOffers).values({ ...values, code });
  return { id: Number(inserted[0].insertId) };
}

export async function setTokenOfferPublished(input: { id: number; published: boolean }) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  await db.update(tokenOffers).set({ published: input.published }).where(eq(tokenOffers.id, input.id));
  return { success: true as const };
}

export async function deleteTokenOffer(id: number) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  await db.delete(tokenOffers).where(eq(tokenOffers.id, id));
  return { success: true as const };
}

export async function seedTokenOffersFromDefault() {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const existing = await db.select({ id: tokenOffers.id }).from(tokenOffers).limit(1);
  if (existing.length > 0) return { seeded: 0, alreadySeeded: true as const };
  await db.insert(tokenOffers).values(USSD_PLANS.map((plan, index) => ({
    code: plan.code,
    kind: plan.kind,
    label: plan.label,
    durationDays: plan.durationDays,
    tokensGranted: plan.tokensGranted,
    amountKes: plan.amountKes,
    badge: plan.code === "TOKENS_300" ? "Popular" : plan.code === "MONTHLY" ? "Best value" : null,
    published: true,
    sortOrder: index,
  })));
  return { seeded: USSD_PLANS.length, alreadySeeded: false as const };
}

export async function getUssdSubscriptionStatusWithDb(db: Database, storefrontId: number, now = new Date()) {
  const access = await getUssdAccessForStorefrontWithDb(db, storefrontId, now);
  const availability = await getTokenAvailability(db, storefrontId);
  const purchaseRows = await db.select().from(ussdPurchases).where(eq(ussdPurchases.storefrontId, storefrontId)).orderBy(desc(ussdPurchases.createdAt)).limit(20);
  return {
    plans: await listPublishedTokenPlans(db),
    activeSubscription: access.activeSubscription,
    tokenBalance: access.tokenBalance,
    // Phase 28 — tokens held by reservations for claimed but
    // undelivered jobs, and what is actually spendable right now.
    reservedTokens: availability.reserved,
    availableTokens: availability.available,
    canUseUssd: access.canUseUssd,
    accessReason: access.accessReason,
    purchases: purchaseRows.map(purchase => ({
      id: purchase.id,
      kind: purchase.kind,
      planCode: purchase.planCode,
      amountKes: purchase.amountKes,
      tokensGranted: purchase.tokensGranted,
      status: purchase.status,
      phone: maskPhone(purchase.phone),
      receipt: purchase.receipt,
      resultDescription: purchase.status === "FAILED" ? "The M-Pesa payment did not go through." : null,
      createdAt: purchase.createdAt,
      paidAt: purchase.paidAt,
    })),
  };
}

export async function getUssdSubscriptionStatus(userId: number) {
  const access = await requireSellerStorefront(userId);
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return getUssdSubscriptionStatusWithDb(db, access.storefront.id);
}

// Phase 28 — read-only wallet statement (the token ledger, newest
// first) for the seller's own shop. Tenant-scoped through the
// seller's storefront, like every other seller query.
export async function getWalletStatement(userId: number, input: { limit?: number; offset?: number } = {}) {
  const access = await requireSellerStorefront(userId);
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return getWalletStatementWithDb(db, access.storefront.id, input);
}

/** Phase 28 — store the raw STK callback body before parsing, so a
 * mis-parsed callback can always be re-examined. Never throws: a
 * logging failure must never fail the callback itself. */
export async function recordStkCallbackRaw(rawBody: unknown) {
  try {
    const db = await getDb();
    if (!db) return;
    await recordStkCallbackRawWithDb(db, rawBody);
  } catch (error) {
    console.error("[Daraja] Storing the raw STK callback failed:", error instanceof Error ? error.message : error);
  }
}

type UssdStkPush = (input: { amountKes: number; payingPhone: string; reference: string }) => Promise<{
  merchantRequestId: string | null;
  checkoutRequestId: string | null;
  responseCode: string | null;
  responseDescription: string | null;
  customerMessage: string | null;
}>;

export async function buyUssdPlanWithDb(
  db: Database,
  storefrontId: number,
  input: { planCode: string; phone: string; idempotencyKey?: string },
  deps: { stkPush?: UssdStkPush; now?: Date } = {},
) {
  // Phase 43/44 — offers are server-side only. The price, tokens and
  // duration come from the admin-published offer row; the client sends
  // only a code and a phone number, so no client edit or bypass can
  // change what is charged or granted. Once any admin offers exist,
  // unpublished/deleted offers cannot be bought at all — the bundled
  // catalogue is only the pre-seed fallback, never a side door around
  // an admin unpublish.
  const offerRows = await db.select().from(tokenOffers)
    .where(eq(tokenOffers.code, input.planCode)).limit(1);
  let plan: UssdPlan | null = null;
  if (offerRows[0] && offerRows[0].code === input.planCode) {
    if (!offerRows[0].published) throw new Error("That offer is not available.");
    plan = tokenOfferToPlan(offerRows[0]);
  } else {
    const anyOffers = await db.select({ id: tokenOffers.id }).from(tokenOffers).limit(1);
    plan = anyOffers.length === 0 ? ussdPlanByCode(input.planCode) : null;
  }
  if (!plan) throw new Error("Choose a subscription plan or token pack.");
  const payingPhone = normalizeKenyanPhone(input.phone);
  // Phase 28 — buy idempotency. The client sends one UUID per buy tap
  // and resends it on retry; a repeat key returns the original
  // purchase instead of a second STK push. The server generates a key
  // when the client sends none, so old clients keep working.
  const idempotencyKey = (input.idempotencyKey ?? "").trim() || randomUUID();
  const existingRows = await db.select().from(ussdPurchases).where(and(eq(ussdPurchases.storefrontId, storefrontId), eq(ussdPurchases.idempotencyKey, idempotencyKey))).limit(1);
  const existing = existingRows.find(row => row.storefrontId === storefrontId && row.idempotencyKey === idempotencyKey);
  if (existing) {
    return {
      purchaseId: existing.id,
      status: existing.status,
      checkoutRequestId: existing.darajaCheckoutRequestId,
      message: existing.status === "PENDING"
        ? "You will pay using M-Pesa. Confirm on your phone."
        : existing.resultDescription ?? "M-Pesa payment could not be started.",
      replayed: true as const,
    };
  }
  let purchaseId: number;
  try {
    const inserted = await db.insert(ussdPurchases).values({
      storefrontId,
      kind: plan.kind,
      planCode: plan.code,
      amountKes: plan.amountKes,
      tokensGranted: plan.tokensGranted ?? 0,
      durationDays: plan.durationDays,
      status: "PENDING",
      phone: payingPhone,
      idempotencyKey,
    });
    purchaseId = Number(inserted[0].insertId);
  } catch (error) {
    if (!isDuplicateKeyError(error)) throw error;
    // A concurrent double-tap raced past the lookup: the unique index
    // stopped the second insert. Return the first purchase, never a
    // second STK push.
    const racedRows = await db.select().from(ussdPurchases).where(and(eq(ussdPurchases.storefrontId, storefrontId), eq(ussdPurchases.idempotencyKey, idempotencyKey))).limit(1);
    const raced = racedRows.find(row => row.storefrontId === storefrontId && row.idempotencyKey === idempotencyKey);
    if (!raced) throw error;
    return {
      purchaseId: raced.id,
      status: raced.status,
      checkoutRequestId: raced.darajaCheckoutRequestId,
      message: "You will pay using M-Pesa. Confirm on your phone.",
      replayed: true as const,
    };
  }
  const reference = `ussd-${purchaseId}`;
  const stkPush: UssdStkPush = deps.stkPush ?? (async args => {
    const config = getDarajaConfig();
    if (!config) throw new Error("M-Pesa payment is not available yet.");
    return initiateDarajaStkPush({ config, amountKes: args.amountKes, payingPhone: args.payingPhone, reference: args.reference });
  });
  let response: Awaited<ReturnType<UssdStkPush>>;
  try {
    response = await stkPush({ amountKes: plan.amountKes, payingPhone, reference });
  } catch (error) {
    const message = error instanceof Error ? error.message : "M-Pesa payment could not be started.";
    await db.update(ussdPurchases).set({ status: "FAILED", resultDescription: message.slice(0, 255) }).where(eq(ussdPurchases.id, purchaseId));
    return { purchaseId, status: "FAILED" as const, checkoutRequestId: null, message };
  }
  const accepted = response.responseCode === "0" && Boolean(response.checkoutRequestId);
  await db.update(ussdPurchases).set({
    status: accepted ? "PENDING" : "FAILED",
    darajaMerchantRequestId: response.merchantRequestId,
    darajaCheckoutRequestId: response.checkoutRequestId,
    resultDescription: (response.responseDescription ?? response.customerMessage ?? "").slice(0, 255) || null,
  }).where(eq(ussdPurchases.id, purchaseId));
  return {
    purchaseId,
    status: accepted ? "PENDING" as const : "FAILED" as const,
    checkoutRequestId: response.checkoutRequestId,
    message: accepted ? "You will pay using M-Pesa. Confirm on your phone." : "M-Pesa payment could not be started.",
  };
}

export async function buyUssdPlan(userId: number, input: { planCode: string; phone: string; idempotencyKey?: string }) {
  const access = await requireSellerStorefront(userId);
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return buyUssdPlanWithDb(db, access.storefront.id, input);
}

export async function applyUssdPurchaseCallback(callback: DarajaCallback) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return applyUssdPurchaseCallbackWithDb(db, callback);
}

export async function applyUssdPurchaseCallbackWithDb(db: Database, callback: DarajaCallback, now = new Date()) {
  const purchaseRows = await db.select().from(ussdPurchases).where(eq(ussdPurchases.darajaCheckoutRequestId, callback.checkoutRequestId)).limit(1);
  const purchase = purchaseRows[0];
  if (!purchase) return { status: "UNKNOWN_REFERENCE" as const, acknowledged: true };
  if (purchase.status === "PAID" || purchase.status === "FAILED" || purchase.status === "CANCELLED") {
    // Duplicate callback: the purchase was already settled once. Never
    // activate or credit twice.
    return { status: "DUPLICATE" as const, acknowledged: true, purchaseId: purchase.id };
  }
  let callbackPhone: string | null = null;
  if (callback.phone) {
    try { callbackPhone = normalizeKenyanPhone(callback.phone); } catch { callbackPhone = null; }
  }
  const verifiedSuccess = callback.resultCode === 0
    && Boolean(callback.receipt)
    && callback.amountKes === purchase.amountKes
    && callbackPhone === purchase.phone;
  if (!verifiedSuccess) {
    // ResultCode 1032 is the customer cancelling the STK prompt on their
    // phone: that is a cancellation, not a failure, and the customer can
    // simply buy again. Every other non-success stays FAILED.
    const cancelled = callback.resultCode === 1032;
    const reason = callback.resultCode === 0
      ? "The M-Pesa payment did not match this purchase; nothing was activated."
      : callback.resultDescription;
    await db.update(ussdPurchases).set({ status: cancelled ? "CANCELLED" : "FAILED", resultDescription: reason.slice(0, 255), darajaMerchantRequestId: callback.merchantRequestId ?? purchase.darajaMerchantRequestId }).where(eq(ussdPurchases.id, purchase.id));
    return { status: cancelled ? "CANCELLED" as const : "FAILED" as const, acknowledged: true, purchaseId: purchase.id };
  }
  // Phase 43 — activate exactly what was bought (the purchase snapshot),
  // never whatever the offer says now. Bundled lookup is only for
  // purchases made before the snapshot column existed.
  const bundled = ussdPlanByCode(purchase.planCode);
  const plan: UssdPlan | null = typeof purchase.durationDays === "number" || purchase.tokensGranted > 0
    ? {
        code: purchase.planCode as UssdPlanCode,
        kind: purchase.kind,
        label: bundled?.label ?? purchase.planCode,
        durationDays: typeof purchase.durationDays === "number" ? purchase.durationDays : bundled?.durationDays ?? null,
        tokensGranted: purchase.tokensGranted,
        amountKes: purchase.amountKes,
        perDayKes: null,
        perTokenKes: null,
        validityLabel: purchase.kind === "TOKENS" ? "No expiry" : `${purchase.durationDays} days`,
      }
    : bundled;
  if (!plan) throw new Error("Purchase references an unknown plan.");
  // Phase 28 — two callbacks for the same purchase can race past the
  // DUPLICATE gate above (both read PENDING before either commits).
  // The unique receipt index and the ledger CREDIT key stop the second
  // one inside the transaction; re-reading then reports the settled
  // outcome instead of erroring the callback.
  try {
    return await db.transaction(async tx => {
      await tx.update(ussdPurchases).set({
        status: "PAID",
        paidAt: now,
        receipt: callback.receipt,
        resultDescription: callback.resultDescription.slice(0, 255),
        darajaMerchantRequestId: callback.merchantRequestId ?? purchase.darajaMerchantRequestId,
      }).where(eq(ussdPurchases.id, purchase.id));
      if (plan.kind === "TIME") {
        const currentRows = await tx.select().from(ussdSubscriptions).where(and(eq(ussdSubscriptions.storefrontId, purchase.storefrontId), eq(ussdSubscriptions.status, "ACTIVE"))).orderBy(desc(ussdSubscriptions.expiresAt)).limit(1);
        const current = currentRows[0];
        const currentExpiresAt = current && current.expiresAt.getTime() > now.getTime() ? current.expiresAt : null;
        const window = computeSubscriptionWindow(plan, now, currentExpiresAt);
        await tx.update(ussdSubscriptions).set({ status: "EXPIRED" }).where(and(eq(ussdSubscriptions.storefrontId, purchase.storefrontId), eq(ussdSubscriptions.status, "ACTIVE")));
        await tx.insert(ussdSubscriptions).values({
          storefrontId: purchase.storefrontId,
          planCode: plan.code,
          ussdPurchaseId: purchase.id,
          startsAt: window.startsAt,
          expiresAt: window.expiresAt,
          status: "ACTIVE",
        });
        return { status: "PAID" as const, acknowledged: true, purchaseId: purchase.id, activated: { kind: "TIME" as const, planCode: plan.code, tokensCredited: 0, startsAt: window.startsAt, expiresAt: window.expiresAt } };
      }
      const tokens = plan.tokensGranted ?? 0;
      const balanceRows = await tx.select().from(ussdTokenBalances).where(eq(ussdTokenBalances.storefrontId, purchase.storefrontId)).limit(1);
      const balanceRow = balanceRows[0];
      if (balanceRow) {
        await tx.update(ussdTokenBalances).set({ balance: Number(balanceRow.balance) + tokens }).where(eq(ussdTokenBalances.id, balanceRow.id));
      } else {
        await tx.insert(ussdTokenBalances).values({ storefrontId: purchase.storefrontId, balance: tokens });
      }
      // Phase 28 — the ledger CREDIT for this purchase, in the same
      // transaction as the PAID marking and the balance update, so a
      // credit can never exist without its purchase row (or vice versa).
      if (tokens > 0) {
        await appendTokenLedgerEntry(tx, {
          storefrontId: purchase.storefrontId,
          kind: "CREDIT",
          tokens,
          referenceType: "PURCHASE",
          referenceId: String(purchase.id),
          idempotencyKey: `purchase:${purchase.id}`,
        });
      }
      return { status: "PAID" as const, acknowledged: true, purchaseId: purchase.id, activated: { kind: "TOKENS" as const, planCode: plan.code, tokensCredited: tokens, startsAt: null, expiresAt: null } };
    });
  } catch (error) {
    if (!isDuplicateKeyError(error)) throw error;
    const settledRows = await db.select().from(ussdPurchases).where(eq(ussdPurchases.darajaCheckoutRequestId, callback.checkoutRequestId)).limit(1);
    const settled = settledRows.find(row => row.darajaCheckoutRequestId === callback.checkoutRequestId);
    if (settled?.status === "PAID" && settled.receipt === callback.receipt) {
      return { status: "DUPLICATE" as const, acknowledged: true, purchaseId: settled.id };
    }
    throw error;
  }
}

/**
 * Debit one USSD token for a delivered execution, unless a time
 * subscription covered it. Idempotent per attemptKey: a retried report
 * never debits twice. Returns the debit actually made (0 when the
 * subscription covered it, or when there was nothing to debit from).
 */
export async function debitUssdTokenForAttemptWithDb(db: Database, storefrontId: number, attemptKey: string, now = new Date()) {
  const existingRows = await db.select().from(ussdTokenDebits).where(eq(ussdTokenDebits.attemptKey, attemptKey)).limit(1);
  const existing = existingRows.find(row => row.attemptKey === attemptKey);
  if (existing) {
    return { reused: true as const, tokensDebited: existing.tokensDebited, balanceAfter: existing.balanceAfter, chargedVia: existing.tokensDebited > 0 ? "TOKENS" as const : "SUBSCRIPTION" as const };
  }
  const access = await getUssdAccessForStorefrontWithDb(db, storefrontId, now);
  const decision = tokenDebitForDelivery({ activeSubscriptionExpiresAt: access.activeSubscription?.expiresAt ?? null, tokenBalance: access.tokenBalance }, now);
  if (decision.tokensDebited === 0) {
    return { reused: false as const, tokensDebited: 0 as const, balanceAfter: decision.balanceAfter, chargedVia: decision.chargedVia };
  }
  try {
    return await db.transaction(async tx => {
      // Phase 28 — row-lock the balance row: two concurrent deliveries
      // for different attempts must serialize here, not race on a
      // stale snapshot and debit the same last token twice.
      const balanceRows = await tx.select().from(ussdTokenBalances).where(eq(ussdTokenBalances.storefrontId, storefrontId)).limit(1).for("update");
      const balanceRow = balanceRows.find(row => Number(row.storefrontId) === storefrontId);
      if (!balanceRow || Number(balanceRow.balance) < 1) {
        return { reused: false as const, tokensDebited: 0 as const, balanceAfter: Number(balanceRow?.balance ?? 0), chargedVia: "NONE" as const };
      }
      const balanceAfter = Number(balanceRow.balance) - 1;
      await tx.update(ussdTokenBalances).set({ balance: balanceAfter }).where(eq(ussdTokenBalances.id, balanceRow.id));
      await tx.insert(ussdTokenDebits).values({ storefrontId, attemptKey, tokensDebited: 1, balanceAfter });
      // Phase 28 — the ledger row for this debit, in the same
      // transaction as the balance update. When the attempt held a
      // reservation, reportDeviceJob already settled it (a SETTLEMENT
      // row), so no second ledger row is posted here — one delivery
      // is never counted twice. When the reservation is still HELD
      // (the settle call failed or the delivery was reported first),
      // settle it here so the token is consumed exactly once.
      const reservationRows = await tx.select().from(tokenReservations).where(eq(tokenReservations.attemptKey, attemptKey)).limit(1);
      const reservation = reservationRows.find(row => row.attemptKey === attemptKey);
      if (!reservation) {
        await appendTokenLedgerEntry(tx, {
          storefrontId,
          kind: "DEBIT",
          tokens: -1,
          referenceType: "ATTEMPT",
          referenceId: attemptKey,
          idempotencyKey: `debit:${attemptKey}`,
        });
      } else if (reservation.status === "HELD") {
        await settleReservation(tx, storefrontId, attemptKey);
      }
      return { reused: false as const, tokensDebited: 1 as const, balanceAfter, chargedVia: "TOKENS" as const };
    });
  } catch (error) {
    if (isDuplicateKeyError(error)) return { reused: true as const, tokensDebited: 1 as const, balanceAfter: Math.max(0, access.tokenBalance - 1), chargedVia: "TOKENS" as const };
    throw error;
  }
}

export async function upsertUser(user: InsertUser): Promise<void> {
  if (!user.openId) throw new Error("User openId is required for upsert");
  const db = await getDb();
  if (!db) throw new Error("Database is not available");

  const values: InsertUser = { openId: user.openId };
  const updateSet: Record<string, unknown> = {};
  const textFields = ["name", "email", "loginMethod"] as const;
  for (const field of textFields) {
    if (user[field] !== undefined) {
      values[field] = user[field] ?? null;
      updateSet[field] = user[field] ?? null;
    }
  }
  if (user.lastSignedIn !== undefined) {
    values.lastSignedIn = user.lastSignedIn;
    updateSet.lastSignedIn = user.lastSignedIn;
  }
  if (user.role !== undefined) {
    values.role = user.role;
    updateSet.role = user.role;
  } else if (user.openId === ENV.ownerOpenId) {
    values.role = "admin";
    updateSet.role = "admin";
  }
  values.lastSignedIn ??= new Date();
  if (Object.keys(updateSet).length === 0) updateSet.lastSignedIn = new Date();

  await db.insert(users).values(values).onDuplicateKeyUpdate({ set: updateSet });
}

export async function getUserByOpenId(openId: string) {
  const db = await getDb();
  if (!db) return undefined;
  const result = await db.select().from(users).where(eq(users.openId, openId)).limit(1);
  return result[0];
}

export async function listOrdersForUser(userId: number) {
  const db = await getDb();
  if (!db) return [];
  return db.select().from(orders).where(eq(orders.userId, userId)).orderBy(desc(orders.createdAt));
}

export async function listItemsForOrders(orderIds: number[]) {
  if (orderIds.length === 0) return [];
  const db = await getDb();
  if (!db) return [];
  return listItemsForOrdersWithDb(db, orderIds);
}

export async function getPublicStorefrontBySlug(slug: string) {
  // Phase 30 — SEO: the shop name for /store/:slug tags. Returns null for
  // a missing, draft or paused shop; the caller falls back to generic tags.
  const db = await getDb();
  if (!db) return null;
  const rows = await db
    .select({ id: storefronts.id, slug: storefronts.slug, name: storefronts.name, status: storefronts.status })
    .from(storefronts)
    .where(and(eq(storefronts.slug, slug), eq(storefronts.status, "open")))
    .limit(1);
  return rows[0] ?? null;
}

export async function listOpenStorefrontSlugs() {
  // Phase 30 — SEO: one sitemap entry per open shop.
  const db = await getDb();
  if (!db) return [];
  return db
    .select({ slug: storefronts.slug, updatedAt: storefronts.updatedAt })
    .from(storefronts)
    .where(eq(storefronts.status, "open"))
    .orderBy(asc(storefronts.slug));
}

export async function listPublicCatalogueBySlug(slug: string) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const seller = await db.select().from(storefronts).where(and(eq(storefronts.slug, slug), eq(storefronts.status, "open"))).limit(1);
  if (!seller[0]) return [];
  return db.select({ offer: sellerOffers, product: catalogueProducts })
    .from(sellerOffers)
    .innerJoin(catalogueProducts, eq(sellerOffers.productId, catalogueProducts.id))
    .where(and(
      eq(sellerOffers.storefrontId, seller[0].id),
      eq(sellerOffers.available, true),
      eq(catalogueProducts.ownerStorefrontId, seller[0].id),
      eq(catalogueProducts.active, true),
    ))
    .orderBy(catalogueProducts.category, catalogueProducts.name)
    .then(rows => rows.map(row => ({ ...row, storefront: seller[0] })));
}

export async function getPublicStorefrontInfo(slug: string) {
  const db = await getDb();
  if (!db) return null;
  const rows = await db.select({
    name: storefronts.name, slug: storefronts.slug,
    supportPhone: storefronts.supportPhone, status: storefronts.status,
  }).from(storefronts).where(eq(storefronts.slug, slug)).limit(1);
  return rows[0] ?? null;
}

export async function listPublicStorefrontCards(slug: string) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const seller = await db.select().from(storefronts).where(and(eq(storefronts.slug, slug), eq(storefronts.status, "open"))).limit(1);
  if (!seller[0]) return [];
  return db.select().from(storefrontCards).where(and(eq(storefrontCards.storefrontId, seller[0].id), eq(storefrontCards.active, true))).orderBy(storefrontCards.category);
}

function maskPhone(phone: string) {
  return `${phone.slice(0, 7)}***${phone.slice(-3)}`;
}

export async function createCustomerOrder(input: {
  storefrontSlug: string;
  offerId: number;
  quantity: number;
  payingPhone: string;
  receivingPhone: string;
  idempotencyKey: string;
  userId?: number;
}) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return createCustomerOrderWithDb(db, input);
}

export async function createCustomerOrderWithDb(db: Database, input: {
  storefrontSlug: string;
  offerId: number;
  quantity: number;
  payingPhone: string;
  receivingPhone: string;
  idempotencyKey: string;
  userId?: number;
}) {
  const payingPhone = normalizeKenyanPhone(input.payingPhone);
  const receivingPhone = normalizeKenyanPhone(input.receivingPhone);
  if (!payingPhone || !receivingPhone) throw new Error("Enter valid Kenyan paying and receiving mobile numbers.");

  const createOrReuse = async () => db.transaction(async tx => {
    const sellerRows = await tx.select().from(storefronts).where(eq(storefronts.slug, input.storefrontSlug)).limit(1);
    const seller = sellerRows[0];
    if (!seller) throw new Error("This storefront does not exist.");

    const existing = await tx.select().from(orders).where(eq(orders.idempotencyKey, input.idempotencyKey)).limit(1);
    if (existing[0]) {
      const existingItems = await tx.select().from(orderItems).where(eq(orderItems.orderId, existing[0].id)).limit(1);
      const sameRequest = existing[0].storefrontId === seller.id
        && existing[0].payingPhone === payingPhone
        && existing[0].receivingPhone === receivingPhone
        && existingItems[0]?.offerId === input.offerId
        && existingItems[0]?.quantity === input.quantity;
      if (!sameRequest) throw new Error("Idempotency key already used for a different checkout.");
      return { publicId: existing[0].publicId, reused: true };
    }
    if (seller.status !== "open") throw new Error("This storefront is not open.");

    const offerRows = await tx.select({ offer: sellerOffers, product: catalogueProducts })
      .from(sellerOffers)
      .innerJoin(catalogueProducts, eq(sellerOffers.productId, catalogueProducts.id))
      .where(and(
        eq(sellerOffers.id, input.offerId),
        eq(sellerOffers.storefrontId, seller.id),
        eq(sellerOffers.available, true),
        eq(catalogueProducts.ownerStorefrontId, seller.id),
        eq(catalogueProducts.active, true),
      )).limit(1);
    const selected = offerRows[0];
    if (!selected) throw new Error("That package is unavailable from this storefront.");

    const totalKes = selected.offer.priceKes * input.quantity;
    const publicId = `MB-${randomUUID().replaceAll("-", "").slice(0, 20).toUpperCase()}`;
    const orderInsert = await tx.insert(orders).values({
      publicId,
      idempotencyKey: input.idempotencyKey,
      userId: input.userId ?? null,
      storefrontId: seller.id,
      payingPhone,
      receivingPhone,
      totalKes,
      status: "AWAITING_PAYMENT",
      fulfillmentStatus: "NOT_STARTED",
    });
    const orderId = Number(orderInsert[0].insertId);
    await tx.insert(orderItems).values({
      orderId,
      offerId: selected.offer.id,
      productNameSnapshot: selected.product.name,
      categorySnapshot: selected.product.category,
      valueSnapshot: selected.product.value,
      validitySnapshot: selected.product.validity,
      unitPriceKes: selected.offer.priceKes,
      quantity: input.quantity,
    });
    await tx.insert(paymentTransactions).values({
      orderId,
      provider: "daraja",
      state: "INITIATED",
      amountKes: totalKes,
    });
    return { publicId, reused: false };
  });

  let result: { publicId: string; reused: boolean };
  try {
    result = await createOrReuse();
  } catch (error) {
    if (!isDuplicateKeyError(error)) throw error;
    const sellerRows = await db.select().from(storefronts).where(eq(storefronts.slug, input.storefrontSlug)).limit(1);
    const existing = await db.select().from(orders).where(eq(orders.idempotencyKey, input.idempotencyKey)).limit(1);
    const existingItems = existing[0] ? await db.select().from(orderItems).where(eq(orderItems.orderId, existing[0].id)).limit(1) : [];
    if (!sellerRows[0] || !existing[0] || existing[0].storefrontId !== sellerRows[0].id || existing[0].payingPhone !== payingPhone || existing[0].receivingPhone !== receivingPhone || existingItems[0]?.offerId !== input.offerId || existingItems[0]?.quantity !== input.quantity) throw error;
    result = { publicId: existing[0].publicId, reused: true };
  }

  // Every purchase saves the customer's number automatically. Save both
  // the paying number and the receiving number when they differ, so the
  // buyer is never missing from Customers. Best-effort: a customer-sync
  // failure must never break a checkout.
  try {
    const orderRows = await db.select().from(orders).where(eq(orders.publicId, result.publicId)).limit(1);
    if (orderRows[0] && orderRows[0].storefrontId !== null) {
      await ensureCustomerWithDb(db, orderRows[0].storefrontId, receivingPhone, null, "order");
      if (payingPhone !== receivingPhone) {
        await ensureCustomerWithDb(db, orderRows[0].storefrontId, payingPhone, null, "order");
      }
    }
  } catch (error) {
    console.error("[customers] ensure customer after order creation failed", error);
  }

  return {
    ...(await getPublicOrderStatusWithDb(db, result.publicId)),
    reused: result.reused,
  };
}

export async function getPublicOrderStatus(publicId: string) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return getPublicOrderStatusWithDb(db, publicId);
}

export async function getPublicOrderStatusWithDb(db: Database, publicId: string) {
  const orderRows = await db.select().from(orders).where(eq(orders.publicId, publicId)).limit(1);
  const order = orderRows[0];
  if (!order) return null;
  const [items, payments] = await Promise.all([
    db.select().from(orderItems).where(eq(orderItems.orderId, order.id)),
    db.select().from(paymentTransactions).where(eq(paymentTransactions.orderId, order.id)).orderBy(desc(paymentTransactions.createdAt)).limit(1),
  ]);
  return {
    reference: order.publicId,
    totalKes: order.totalKes,
    status: order.status,
    fulfillmentStatus: order.fulfillmentStatus,
    payingPhone: maskPhone(order.payingPhone),
    receivingPhone: maskPhone(order.receivingPhone),
    items: items.map(item => ({
      productName: item.productNameSnapshot,
      category: item.categorySnapshot,
      value: item.valueSnapshot,
      validity: item.validitySnapshot,
      unitPriceKes: item.unitPriceKes,
      quantity: item.quantity,
    })),
    payment: payments[0] ? {
      state: payments[0].state,
      amountKes: payments[0].amountKes,
      resultDescription: payments[0].state === "FAILED" ? "The M-Pesa payment did not go through." : null,
    } : null,
    createdAt: order.createdAt,
  };
}

export async function initiateDarajaPayment(publicId: string) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const orderRows = await db.select().from(orders).where(eq(orders.publicId, publicId)).limit(1);
  const order = orderRows[0];
  if (!order) throw new Error("Order reference not found.");
  const paymentRows = await db.select().from(paymentTransactions).where(eq(paymentTransactions.orderId, order.id)).orderBy(desc(paymentTransactions.createdAt)).limit(1);
  const payment = paymentRows[0];
  if (!payment) throw new Error("Payment transaction not found.");
  if (payment.state === "SUCCESS") return { reference: order.publicId, status: "SUCCESS" as const, checkoutRequestId: payment.checkoutRequestId, message: "Payment is already verified." };
  if (payment.state === "PENDING" && payment.checkoutRequestId) return { reference: order.publicId, status: "PENDING" as const, checkoutRequestId: payment.checkoutRequestId, message: "An M-Pesa prompt is already pending." };

  const config = getDarajaConfig();
  if (!config) {
    return { reference: order.publicId, status: "NOT_CONFIGURED" as const, checkoutRequestId: null, message: "You will pay using M-Pesa, but payment is not available yet." };
  }

  // Phase 29 — the STK AccountReference is the short MB<orderId> form:
  // Daraja allows at most 12 characters and the 23-character public id
  // risked prompt failures. Callbacks match by checkoutRequestId.
  const response = await initiateDarajaStkPush({ config, amountKes: order.totalKes, payingPhone: order.payingPhone, reference: buildStkReference(order.id) });
  const accepted = response.responseCode === "0" && Boolean(response.checkoutRequestId);
  await db.update(paymentTransactions).set({
    state: accepted ? "PENDING" : response.checkoutRequestId ? "FAILED" : "RECONCILIATION_REQUIRED",
    merchantRequestId: response.merchantRequestId,
    checkoutRequestId: response.checkoutRequestId,
    resultCode: response.responseCode,
    resultDescription: response.responseDescription ?? response.customerMessage,
  }).where(eq(paymentTransactions.id, payment.id));
  return { reference: order.publicId, status: accepted ? "PENDING" as const : "FAILED" as const, checkoutRequestId: response.checkoutRequestId, message: accepted ? "You will pay using M-Pesa. Confirm on your phone." : "M-Pesa payment could not be started." };
}

export async function applyDarajaCallback(callback: DarajaCallback) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return applyDarajaCallbackWithDb(db, callback);
}

export async function applyDarajaCallbackWithDb(db: Database, callback: DarajaCallback) {
  // Phase 12: a callback for a USSD plan/token purchase settles that
  // purchase (activation/credit), not an order payment. Checkout request
  // ids are unique across both, so the lookup is unambiguous.
  const ussdRows = await db.select().from(ussdPurchases).where(eq(ussdPurchases.darajaCheckoutRequestId, callback.checkoutRequestId)).limit(1);
  if (ussdRows[0]) return applyUssdPurchaseCallbackWithDb(db, callback);
  const paymentRows = await db.select().from(paymentTransactions).where(eq(paymentTransactions.checkoutRequestId, callback.checkoutRequestId)).limit(1);
  const payment = paymentRows[0];
  if (!payment) return { status: "UNKNOWN_REFERENCE" as const, acknowledged: true };
  if (payment.state === "SUCCESS" || payment.state === "FAILED" || payment.state === "CANCELLED" || payment.state === "RECONCILIATION_REQUIRED") {
    if (payment.state === "SUCCESS") {
      try { await queueDeviceFulfilmentForOrderWithDb(db, payment.orderId); } catch (error) { console.error("[Fulfilment] Device queueing after duplicate callback failed:", error instanceof Error ? error.message : error); }
    }
    return { status: "DUPLICATE" as const, acknowledged: true, orderId: payment.orderId };
  }
  const orderRows = await db.select().from(orders).where(eq(orders.id, payment.orderId)).limit(1);
  const order = orderRows[0];
  let callbackPhone: string | null = null;
  if (callback.phone) {
    try { callbackPhone = normalizeKenyanPhone(callback.phone); } catch { callbackPhone = null; }
  }
  const verifiedSuccess = callback.resultCode === 0
    && Boolean(callback.receipt)
    && Boolean(order)
    && callback.amountKes === order.totalKes
    && callbackPhone === order.payingPhone;
  // ResultCode 1032 is the customer cancelling the STK prompt: the
  // payment is CANCELLED but the order stays AWAITING_PAYMENT so the
  // customer can retry. A ResultCode 0 that fails verification still
  // needs manual review, as before.
  const nextState = verifiedSuccess ? "SUCCESS" : callback.resultCode === 0 ? "RECONCILIATION_REQUIRED" : callback.resultCode === 1032 ? "CANCELLED" : "FAILED";
  await db.transaction(async tx => {
    await tx.update(paymentTransactions).set({ state: nextState, merchantRequestId: callback.merchantRequestId ?? payment.merchantRequestId, resultCode: String(callback.resultCode), resultDescription: callback.resultDescription, providerReference: callback.receipt, callbackReceivedAt: new Date() }).where(eq(paymentTransactions.id, payment.id));
    await tx.update(orders).set({ status: verifiedSuccess ? "PAID" : callback.resultCode === 0 ? "MANUAL_REVIEW" : "AWAITING_PAYMENT" }).where(eq(orders.id, payment.orderId));
  });
  if (verifiedSuccess) {
    try { await queueDeviceFulfilmentForOrderWithDb(db, payment.orderId); } catch (error) { console.error("[Fulfilment] Device queueing failed:", error instanceof Error ? error.message : error); }
    // Phase 29 — a verified payment is a completed purchase for the customer,
    // but it is NOT a delivery: the confirmation SMS is sent only when
    // the executor later reports DELIVERED (see reportDeviceJobWithDb).
    // On 2026-12-11 a paid order got "Confirmed! You have received
    // 250MB" at payment time while the bundle was never delivered.
    if (order && order.storefrontId !== null) {
      try {
        const settings = await getSellerSettingsForStorefrontWithDb(db, order.storefrontId);
        await recordCustomerPurchaseWithDb(db, order.storefrontId, order.receivingPhone, order.totalKes, new Date(), {
          autoSave: true,
          welcomeSms: settings.welcomeSms,
          welcomeSmsText: settings.welcomeSmsText,
        });
      } catch (error) { console.error("[customers] record purchase after Daraja callback failed", error); }
    }
  }
  return { status: nextState, acknowledged: true, orderId: payment.orderId };
}

export async function markStaleDarajaPayments(timeoutMinutes = 10) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return markStaleDarajaPaymentsWithDb(db, timeoutMinutes);
}

export async function markStaleDarajaPaymentsWithDb(db: Database, timeoutMinutes = 10, now = new Date()) {
  const cutoff = new Date(now.getTime() - timeoutMinutes * 60_000);
  const stale = await db.select().from(paymentTransactions).where(and(eq(paymentTransactions.state, "PENDING"), lt(paymentTransactions.updatedAt, cutoff)));
  if (stale.length === 0) return { updated: 0 };
  await db.transaction(async tx => {
    for (const payment of stale) {
      await tx.update(paymentTransactions).set({ state: "UNKNOWN", resultDescription: "M-Pesa confirmation timed out; manual review required." }).where(eq(paymentTransactions.id, payment.id));
      await tx.update(orders).set({ status: "MANUAL_REVIEW" }).where(eq(orders.id, payment.orderId));
    }
  });
  return { updated: stale.length };
}

// ---------------------------------------------------------------------------
// Phase 27 — STK-push query reconciliation.
//
// A callback can be lost (Daraja never delivers it, or the request dies
// before it arrives), leaving a payment PENDING forever. Reconciliation
// asks Daraja directly for the outcome of each stale checkout request
// and settles it through the same verified apply path as a callback, so
// a mismatched query result still cannot credit anything. Daraja ResultCode
// 1037 (still waiting on the customer / DS timeout) is not terminal: the
// row stays PENDING for the next run.

export type ReconciliationCounts = { queried: number; paid: number; cancelled: number; failed: number; stillPending: number };
export type ReconciliationResult = { configured: boolean; ussd: ReconciliationCounts; orders: ReconciliationCounts };

const emptyCounts = (): ReconciliationCounts => ({ queried: 0, paid: 0, cancelled: 0, failed: 0, stillPending: 0 });

/** STK query result codes that mean "no final answer yet — leave PENDING". */
const STILL_PENDING_RESULT_CODES = new Set([1037]);

export async function reconcileStaleDarajaPayments(timeoutMinutes = 10, opts?: { now?: Date; queryStk?: (checkoutRequestId: string) => Promise<DarajaStkQueryResult | null> }) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return reconcileStaleDarajaPaymentsWithDb(db, timeoutMinutes, opts);
}

export async function reconcileStaleDarajaPaymentsWithDb(
  db: Database,
  timeoutMinutes = 10,
  opts?: { now?: Date; queryStk?: (checkoutRequestId: string) => Promise<DarajaStkQueryResult | null> },
): Promise<ReconciliationResult> {
  const now = opts?.now ?? new Date();
  const config = getDarajaConfig();
  const result: ReconciliationResult = { configured: Boolean(config), ussd: emptyCounts(), orders: emptyCounts() };
  if (!config) return result;
  const cutoff = new Date(now.getTime() - timeoutMinutes * 60_000);
  const queryStk = opts?.queryStk ?? (async (checkoutRequestId: string) => queryDarajaStkPush({ config, checkoutRequestId }));

  const settle = async (counts: ReconciliationCounts, checkoutRequestId: string, apply: (callback: DarajaCallback) => Promise<{ status: string }>) => {
    let outcome: DarajaStkQueryResult | null;
    try {
      outcome = await queryStk(checkoutRequestId);
    } catch {
      // A failed query is not an answer: leave the row PENDING.
      counts.queried += 1;
      counts.stillPending += 1;
      return;
    }
    counts.queried += 1;
    if (!outcome || STILL_PENDING_RESULT_CODES.has(outcome.resultCode)) {
      counts.stillPending += 1;
      return;
    }
    const callback: DarajaCallback = {
      checkoutRequestId: outcome.checkoutRequestId ?? checkoutRequestId,
      merchantRequestId: outcome.merchantRequestId,
      resultCode: outcome.resultCode,
      resultDescription: outcome.resultDescription,
      receipt: outcome.receipt,
      amountKes: outcome.amountKes,
      phone: outcome.phone,
    };
    const settled = await apply(callback);
    if (settled.status === "PAID" || settled.status === "SUCCESS") counts.paid += 1;
    else if (settled.status === "CANCELLED") counts.cancelled += 1;
    else if (settled.status === "FAILED" || settled.status === "RECONCILIATION_REQUIRED") counts.failed += 1;
    else counts.stillPending += 1;
  };

  const stalePurchases = (await db.select().from(ussdPurchases).where(and(eq(ussdPurchases.status, "PENDING"), lt(ussdPurchases.createdAt, cutoff))))
    .filter(purchase => Boolean(purchase.darajaCheckoutRequestId));
  for (const purchase of stalePurchases) {
    await settle(result.ussd, purchase.darajaCheckoutRequestId!, callback => applyUssdPurchaseCallbackWithDb(db, callback, now));
  }

  const stalePayments = (await db.select().from(paymentTransactions).where(and(eq(paymentTransactions.state, "PENDING"), lt(paymentTransactions.updatedAt, cutoff))))
    .filter(payment => Boolean(payment.checkoutRequestId));
  for (const payment of stalePayments) {
    await settle(result.orders, payment.checkoutRequestId!, callback => applyDarajaCallbackWithDb(db, callback));
  }
  return result;
}

function toBackgroundJob(row: typeof backgroundJobs.$inferSelect): BackgroundJob {
  let payload: unknown = {};
  try { payload = JSON.parse(row.payload); } catch { payload = { raw: row.payload }; }
  return {
    id: row.id,
    kind: row.kind,
    status: row.status,
    dedupeKey: row.dedupeKey,
    payload,
    attempts: row.attempts,
    maxAttempts: row.maxAttempts,
    availableAt: row.availableAt,
    lockedAt: row.lockedAt,
    lockToken: row.lockToken,
    lastErrorCode: row.lastErrorCode,
    lastErrorMessage: row.lastErrorMessage,
  };
}

export async function createDatabaseJobStore(): Promise<JobStore> {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return {
    enqueue: async input => {
      const existing = await db.select().from(backgroundJobs).where(and(eq(backgroundJobs.kind, input.kind), eq(backgroundJobs.dedupeKey, input.dedupeKey))).limit(1);
      if (existing[0]) return { job: toBackgroundJob(existing[0]), reused: true };
      try {
        const inserted = await db.insert(backgroundJobs).values({
          kind: input.kind,
          dedupeKey: input.dedupeKey,
          payload: JSON.stringify(input.payload),
          maxAttempts: input.maxAttempts ?? 3,
        });
        const rows = await db.select().from(backgroundJobs).where(eq(backgroundJobs.id, Number(inserted[0].insertId))).limit(1);
        if (!rows[0]) throw new Error("Background job was not persisted.");
        return { job: toBackgroundJob(rows[0]), reused: false };
      } catch (error) {
        if (!isDuplicateKeyError(error)) throw error;
        const raced = await db.select().from(backgroundJobs).where(and(eq(backgroundJobs.kind, input.kind), eq(backgroundJobs.dedupeKey, input.dedupeKey))).limit(1);
        if (!raced[0]) throw error;
        return { job: toBackgroundJob(raced[0]), reused: true };
      }
    },
    claim: async (now, leaseMs) => db.transaction(async tx => {
      const candidates = await tx.select().from(backgroundJobs)
        .where(and(eq(backgroundJobs.status, "QUEUED"), lte(backgroundJobs.availableAt, now)))
        .orderBy(asc(backgroundJobs.availableAt), asc(backgroundJobs.id)).limit(1);
      const candidate = candidates[0];
      if (!candidate) return null;
      const lockToken = randomUUID();
      const lockedAt = new Date(now);
      const result = await tx.update(backgroundJobs).set({ status: "RUNNING", attempts: candidate.attempts + 1, lockedAt, lockToken })
        .where(and(eq(backgroundJobs.id, candidate.id), eq(backgroundJobs.status, "QUEUED")));
      const affectedRows = Number((result as any)[0]?.affectedRows ?? (result as any).affectedRows ?? 0);
      if (affectedRows !== 1) return null;
      const locked = await tx.select().from(backgroundJobs).where(eq(backgroundJobs.id, candidate.id)).limit(1);
      return locked[0] ? toBackgroundJob(locked[0]) : null;
    }),
    succeed: async (id, lockToken) => {
      const result = await db.update(backgroundJobs).set({ status: "SUCCEEDED", lockedAt: null, lockToken: null }).where(and(eq(backgroundJobs.id, id), eq(backgroundJobs.status, "RUNNING"), eq(backgroundJobs.lockToken, lockToken)));
      const affectedRows = Number((result as any)[0]?.affectedRows ?? (result as any).affectedRows ?? 0);
      if (affectedRows !== 1) throw new Error("JOB_LOCK_LOST");
    },
    fail: async (id, lockToken, error: JobError, nextAttemptAt) => {
      const rows = await db.select().from(backgroundJobs).where(and(eq(backgroundJobs.id, id), eq(backgroundJobs.status, "RUNNING"), eq(backgroundJobs.lockToken, lockToken))).limit(1);
      const job = rows[0];
      if (!job) throw new Error("JOB_LOCK_LOST");
      const terminal = error.manualReview || !error.retryable || job.attempts >= job.maxAttempts;
      await db.update(backgroundJobs).set({
        status: terminal ? (error.manualReview ? "MANUAL_REVIEW" : "FAILED") : "QUEUED",
        availableAt: terminal ? job.availableAt : nextAttemptAt ?? new Date(),
        lockedAt: null,
        lockToken: null,
        lastErrorCode: error.code,
        lastErrorMessage: error.message,
      }).where(and(eq(backgroundJobs.id, id), eq(backgroundJobs.status, "RUNNING"), eq(backgroundJobs.lockToken, lockToken)));
    },
    releaseExpired: async (now, leaseMs) => {
      const cutoff = new Date(now.getTime() - leaseMs);
      const result = await db.update(backgroundJobs).set({ status: "QUEUED", lockedAt: null, lockToken: null, availableAt: now }).where(and(eq(backgroundJobs.status, "RUNNING"), lt(backgroundJobs.lockedAt, cutoff)));
      return Number((result as any)[0]?.affectedRows ?? (result as any).affectedRows ?? 0);
    },
  };
}

export async function enqueuePaymentReconciliationJob(dedupeKey: string, payload: unknown = {}) {
  const store = await createDatabaseJobStore();
  return store.enqueue({ kind: "PAYMENT_RECONCILIATION", dedupeKey, payload });
}

export async function enqueueFulfillmentReconciliationJob(dedupeKey: string, payload: unknown = {}) {
  const store = await createDatabaseJobStore();
  return store.enqueue({ kind: "FULFILLMENT", dedupeKey, payload });
}

export async function enqueueNotificationJob(dedupeKey: string, payload: unknown) {
  const store = await createDatabaseJobStore();
  return store.enqueue({ kind: "NOTIFICATION", dedupeKey, payload });
}

export async function runPaymentReconciliationJob(payload: unknown) {
  const timeoutMinutes = typeof payload === "object" && payload !== null && "timeoutMinutes" in payload ? Number((payload as { timeoutMinutes?: unknown }).timeoutMinutes) : 10;
  const timeout = Number.isFinite(timeoutMinutes) && timeoutMinutes > 0 ? timeoutMinutes : 10;
  // Ask Daraja for the outcome of stale checkouts first; rows the query
  // cannot settle still fall through to manual review below.
  try { await reconcileStaleDarajaPayments(timeout); } catch (error) { console.error("[reconciliation] STK query pass failed, falling back to manual review:", error instanceof Error ? error.message : error); }
  await markStaleDarajaPayments(timeout);
}

export async function runFulfillmentReconciliationJob(payload: unknown) {
  if (typeof payload !== "object" || payload === null || !("reference" in payload) || !("providerReference" in payload)) throw new Error("AMBIGUOUS_FULFILLMENT_PAYLOAD");
  const result = await lookupFulfillment(String((payload as { reference: unknown }).reference), String((payload as { providerReference: unknown }).providerReference));
  if (!result || result.status === "UNKNOWN" || result.status === "MANUAL_REVIEW") throw new Error("ambiguous provider status");
}

export async function runOrderReviewJob(payload: unknown) {
  if (typeof payload !== "object" || payload === null || !("reference" in payload)) throw new Error("ORDER_REVIEW_REFERENCE_REQUIRED");
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const reference = String((payload as { reference: unknown }).reference);
  const result = await db.update(orders).set({ status: "MANUAL_REVIEW" }).where(eq(orders.publicId, reference));
  const affectedRows = Number((result as any)[0]?.affectedRows ?? (result as any).affectedRows ?? 0);
  if (affectedRows !== 1) throw new Error("ORDER_REVIEW_REFERENCE_NOT_FOUND");
}

export async function createPhase9DatabaseScheduler(intervalMs = 5_000) {
  const store = await createDatabaseJobStore();
  const notificationSink = new DevelopmentNotificationSink();
  const runner = createPhase9Runner(store, {
    reconcilePayments: runPaymentReconciliationJob,
    reconcileFulfillment: runFulfillmentReconciliationJob,
    reviewOrder: runOrderReviewJob,
    notify: job => notificationSink.handle(job),
  });
  return new WorkerScheduler(runner, intervalMs);
}

function fulfillmentState(outcome: FulfillmentOutcome) {
  if (outcome.status === "DELIVERED") return { orderStatus: "FULFILLED" as const, fulfillmentStatus: "SUCCESS" as const };
  if (outcome.status === "FAILED") return { orderStatus: "FAILED" as const, fulfillmentStatus: "FAILED" as const };
  if (outcome.status === "UNKNOWN") return { orderStatus: "MANUAL_REVIEW" as const, fulfillmentStatus: "UNKNOWN" as const };
  return { orderStatus: "FULFILLMENT_PROCESSING" as const, fulfillmentStatus: "SUBMITTED" as const };
}

export async function dispatchFulfillment(publicId: string, attemptKey: string, provider: FulfillmentProvider = new MockFulfillmentProvider()) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return dispatchFulfillmentWithDb(db, publicId, attemptKey, provider);
}

export async function dispatchFulfillmentWithDb(db: Database, publicId: string, attemptKey: string, provider: FulfillmentProvider) {
  const orderRows = await db.select().from(orders).where(eq(orders.publicId, publicId)).limit(1);
  const order = orderRows[0];
  if (!order) throw new Error("Order reference not found.");
  const existingRows = await db.select().from(fulfillmentAttempts).where(and(eq(fulfillmentAttempts.orderId, order.id), eq(fulfillmentAttempts.attemptKey, attemptKey))).limit(1);
  const existing = existingRows[0];
  if (existing) return { reference: order.publicId, attempt: existing, reused: true };
  if (order.status !== "PAID") throw new Error("Fulfilment requires a verified paid order.");
  const paymentRows = await db.select().from(paymentTransactions).where(eq(paymentTransactions.orderId, order.id)).orderBy(desc(paymentTransactions.createdAt)).limit(1);
  if (paymentRows[0]?.state !== "SUCCESS") throw new Error("Fulfilment requires a successful payment transaction.");
  const itemRows = await db.select().from(orderItems).where(eq(orderItems.orderId, order.id)).limit(1);
  const item = itemRows[0];
  if (!item) throw new Error("Order item snapshot not found.");
  const storefrontRows = await db.select().from(storefronts).where(eq(storefronts.id, order.storefrontId ?? -1)).limit(1);
  const storefront = storefrontRows[0];
  if (!storefront) throw new Error("Order storefront not found.");

  const capability = provider.capabilities.find(candidate => candidate.category.toLowerCase() === item.categorySnapshot.toLowerCase());
  if (!capability) throw new UnsupportedFulfillmentCapabilityError(item.categorySnapshot);

  let outcome: FulfillmentOutcome;
  try {
    outcome = await provider.submit({ attemptKey, orderReference: order.publicId, category: item.categorySnapshot, productValue: item.valueSnapshot, receivingPhone: order.receivingPhone });
  } catch (error) {
    const classified = classifyFulfillmentError(error);
    outcome = { status: classified.status, providerReference: null, supplierReference: null, errorCode: classified.errorCode, errorMessage: classified.errorMessage };
  }
  const states = fulfillmentState(outcome);
  let attempt: typeof fulfillmentAttempts.$inferSelect | undefined;
  await db.transaction(async tx => {
    const inserted = await tx.insert(fulfillmentAttempts).values({
      orderId: order.id,
      storefrontId: storefront.id,
      attemptKey,
      provider: provider.name,
      status: outcome.status,
      providerReference: outcome.providerReference,
      supplierReference: outcome.supplierReference,
      errorCode: outcome.errorCode,
      errorMessage: outcome.errorMessage,
    });
    const attemptId = Number(inserted[0].insertId);
    const rows = await tx.select().from(fulfillmentAttempts).where(eq(fulfillmentAttempts.id, attemptId)).limit(1);
    attempt = rows[0];
    await tx.update(orders).set({ status: states.orderStatus, fulfillmentStatus: states.fulfillmentStatus }).where(eq(orders.id, order.id));
  });
  return { reference: order.publicId, attempt, reused: false };
}

export async function lookupFulfillment(publicId: string, providerReference: string) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const orderRows = await db.select().from(orders).where(eq(orders.publicId, publicId)).limit(1);
  const order = orderRows[0];
  if (!order) return null;
  const rows = await db.select().from(fulfillmentAttempts).where(and(eq(fulfillmentAttempts.orderId, order.id), eq(fulfillmentAttempts.providerReference, providerReference))).limit(1);
  return rows[0] ?? null;
}

export async function getSellerApplicationForUser(userId: number) {
  const db = await getDb();
  if (!db) return undefined;
  const result = await db.select().from(sellerApplications).where(eq(sellerApplications.userId, userId)).orderBy(desc(sellerApplications.id)).limit(1);
  return result[0];
}

export async function createSellerApplication(input: {
  userId: number;
  storeName: string;
  requestedSlug: string;
  supportPhone: string;
  notes: string | null;
}) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const existing = await db.select().from(sellerApplications).where(eq(sellerApplications.userId, input.userId)).limit(1);
  if (existing[0]) throw new Error("You already have a seller application on file.");
  const existingApplicationSlug = await db.select().from(sellerApplications).where(eq(sellerApplications.requestedSlug, input.requestedSlug)).limit(1);
  if (existingApplicationSlug[0]) throw new Error("That storefront slug is already under review or has been used.");
  const existingSlug = await db.select().from(storefronts).where(eq(storefronts.slug, input.requestedSlug)).limit(1);
  if (existingSlug[0]) throw new Error("That storefront slug is already in use.");
  await db.insert(sellerApplications).values(input);
  return getSellerApplicationForUser(input.userId);
}

export async function listSellerApplications() {
  const db = await getDb();
  if (!db) return [];
  return db.select({ application: sellerApplications, applicant: users })
    .from(sellerApplications)
    .leftJoin(users, eq(sellerApplications.userId, users.id))
    .orderBy(desc(sellerApplications.createdAt));
}

export async function getActiveSellerMembership(userId: number) {
  const db = await getDb();
  if (!db) return undefined;
  const result = await db.select({ membership: sellerMemberships, storefront: storefronts })
    .from(sellerMemberships)
    .innerJoin(storefronts, eq(sellerMemberships.storefrontId, storefronts.id))
    .where(and(eq(sellerMemberships.userId, userId), eq(sellerMemberships.status, "active")))
    .limit(1);
  return result[0];
}

/**
 * Instant seller access (Phase 35, Osijo's direction): anyone who joins
 * Bingwa can start using the seller side immediately — no application or
 * approval gate. A plain "user" account gets role "seller", a draft
 * storefront with a generated unique slug, and an active owner membership.
 * Idempotent: existing members are returned untouched, and accounts an
 * admin suspended (membership row with status suspended) are NOT
 * resurrected. Role is only raised from "user" to "seller"; admins keep
 * their role and simply gain a shop.
 */
export async function ensureSellerAccess(account: { id: number; name: string | null; email: string | null; role: string }) {
  const existing = await getActiveSellerMembership(account.id);
  if (existing) return existing;
  const db = await getDb();
  if (!db) return undefined;
  // An admin-suspended membership is a deliberate block: never resurrect
  // it. Accounts with no membership row at all (plain joiners, Google
  // sign-ins, owner accounts promoted to admin before ever selling) are
  // provisioned instantly, whatever their role.
  const suspended = await db.select({ id: sellerMemberships.id }).from(sellerMemberships)
    .where(and(eq(sellerMemberships.userId, account.id), eq(sellerMemberships.status, "suspended")))
    .limit(1);
  if (suspended[0]) return undefined;

  const base = (account.email?.split("@")[0] || account.name || "seller")
    .toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "seller";
  const displayName = (account.name?.trim() || account.email?.split("@")[0] || "My Shop").slice(0, 160);

  return db.transaction(async tx => {
    const membership = await tx.select({ membership: sellerMemberships, storefront: storefronts })
      .from(sellerMemberships)
      .innerJoin(storefronts, eq(sellerMemberships.storefrontId, storefronts.id))
      .where(and(eq(sellerMemberships.userId, account.id), eq(sellerMemberships.status, "active")))
      .limit(1);
    if (membership[0]) return membership[0];

    let slug = base.length >= 3 ? base : `${base}-shop`;
    for (let attempt = 2; ; attempt++) {
      const slugTaken = await tx.select({ id: storefronts.id }).from(storefronts).where(eq(storefronts.slug, slug)).limit(1);
      const usernameTaken = await tx.select({ id: users.id }).from(users).where(eq(users.username, slug)).limit(1);
      if (!slugTaken[0] && !usernameTaken[0]) break;
      slug = `${base}-${attempt}`;
    }

    const inserted = await tx.insert(storefronts).values({
      ownerUserId: account.id,
      slug,
      name: displayName,
      contactEmail: account.email,
      status: "draft",
    });
    const storefrontId = Number(inserted[0].insertId);
    await tx.insert(sellerMemberships).values({
      userId: account.id,
      storefrontId,
      membershipRole: "owner",
      status: "active",
    }).onDuplicateKeyUpdate({ set: { storefrontId, status: "active", membershipRole: "owner" } });
    if (account.role === "user") {
      await tx.update(users).set({ role: "seller" }).where(eq(users.id, account.id));
    }

    const created = await tx.select({ membership: sellerMemberships, storefront: storefronts })
      .from(sellerMemberships)
      .innerJoin(storefronts, eq(sellerMemberships.storefrontId, storefronts.id))
      .where(and(eq(sellerMemberships.userId, account.id), eq(sellerMemberships.status, "active")))
      .limit(1);
    return created[0];
  });
}

async function requireSellerStorefront(userId: number) {
  const access = await getActiveSellerMembership(userId);
  if (!access) throw new Error("Your seller access is not active.");
  return access;
}

export async function ensureDevSellerAccount(openId: string, name: string) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");

  return db.transaction(async tx => {
    const existingUsers = await tx.select().from(users).where(eq(users.openId, openId)).limit(1);
    let userId = existingUsers[0]?.id;
    if (!userId) {
      const inserted = await tx.insert(users).values({
        openId,
        name,
        email: null,
        loginMethod: "dev-local",
        role: "seller",
        lastSignedIn: new Date(),
      });
      userId = Number(inserted[0].insertId);
    } else {
      await tx.update(users).set({ role: "seller", lastSignedIn: new Date() }).where(eq(users.id, userId));
    }

    const existingStorefronts = await tx.select().from(storefronts).where(eq(storefronts.ownerUserId, userId)).limit(1);
    let storefrontId = existingStorefronts[0]?.id;
    if (!storefrontId) {
      const inserted = await tx.insert(storefronts).values({
        ownerUserId: userId,
        slug: "dev-store",
        name: "Local Dev Store",
        supportPhone: "+254700000000",
        status: "draft",
      });
      storefrontId = Number(inserted[0].insertId);
    }

    await tx.insert(sellerMemberships).values({
      userId,
      storefrontId,
      membershipRole: "owner",
      status: "active",
    }).onDuplicateKeyUpdate({ set: { storefrontId, status: "active", membershipRole: "owner" } });

    return { userId, storefrontId };
  });
}

export class AccountConflictError extends Error {
  constructor(public field: "email" | "username", message: string) {
    super(message);
    this.name = "AccountConflictError";
  }
}

/**
 * Creates a password seller: user row, draft storefront (slug = username) and an
 * active owner membership, so the new account can open the dashboard immediately.
 */
export async function createPasswordSellerAccount(input: {
  openId: string;
  username: string;
  displayName: string;
  email: string;
  passwordHash: string;
  supportPhone: string;
  tillNumber: string;
  notificationPhone: string;
}) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  try {
    return await db.transaction(async tx => {
      const emailTaken = await tx.select({ id: users.id }).from(users).where(eq(users.email, input.email)).limit(1);
      if (emailTaken[0]) throw new AccountConflictError("email", "An account already uses this email. Sign in instead.");
      const usernameTaken = await tx.select({ id: users.id }).from(users).where(eq(users.username, input.username)).limit(1);
      const slugTaken = await tx.select({ id: storefronts.id }).from(storefronts).where(eq(storefronts.slug, input.username)).limit(1);
      if (usernameTaken[0] || slugTaken[0]) throw new AccountConflictError("username", "That username is taken. Try another.");

      const insertedUser = await tx.insert(users).values({
        openId: input.openId,
        username: input.username,
        name: input.displayName,
        email: input.email,
        passwordHash: input.passwordHash,
        loginMethod: "password",
        // Phase 45 — signup never grants admin, even for an owner email:
        // anyone could type that email. Admin comes only after the
        // address is verified (code or Google), via promoteConfiguredOwner.
        role: "seller",
        lastSignedIn: new Date(),
      });
      const userId = Number(insertedUser[0].insertId);

      const insertedStorefront = await tx.insert(storefronts).values({
        ownerUserId: userId,
        slug: input.username,
        name: input.displayName,
        supportPhone: input.supportPhone,
        contactEmail: input.email,
        notificationPhone: input.notificationPhone,
        tillNumber: input.tillNumber,
        status: "draft",
      });
      const storefrontId = Number(insertedStorefront[0].insertId);

      await tx.insert(sellerMemberships).values({
        userId,
        storefrontId,
        membershipRole: "owner",
        status: "active",
      });

      return { userId, storefrontId, slug: input.username };
    });
  } catch (error) {
    if (error instanceof AccountConflictError) throw error;
    const code = (error as { code?: string })?.code;
    if (code === "ER_DUP_ENTRY") {
      const message = String((error as { message?: string })?.message ?? "");
      throw new AccountConflictError(message.includes("username") ? "username" : "email", "That account detail is already in use.");
    }
    throw error;
  }
}

export async function getAccountByEmail(email: string) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const rows = await db.select().from(users).where(eq(users.email, email)).limit(1);
  return rows[0];
}

/** Emails listed in OWNER_EMAILS sign up or sign in as platform owners (role "admin"). */
export function isConfiguredOwnerEmail(email: string | null | undefined) {
  if (!email) return false;
  const owners = (process.env.OWNER_EMAILS ?? "")
    .split(",")
    .map(value => value.trim().toLowerCase())
    .filter(Boolean);
  return owners.includes(email.trim().toLowerCase());
}

/** Applies the OWNER_EMAILS bootstrap to an email/password account that signed in before the role was configured. */
export async function promoteConfiguredOwner(
  account: { id: number; email: string | null; role: string },
  options: { emailVerified?: boolean } = {},
) {
  if (account.role === "admin" || !isConfiguredOwnerEmail(account.email)) return account.role;
  const db = await getDb();
  if (!db) return account.role;
  // Phase 45 — admin is server-side only and cannot be claimed by typing
  // the owner's email: promotion requires proof the address is theirs,
  // either a Google-verified profile or a verified email on the account.
  if (!options.emailVerified) {
    const rows = await db.select({ emailVerifiedAt: users.emailVerifiedAt })
      .from(users).where(eq(users.id, account.id)).limit(1);
    if (!rows[0]?.emailVerifiedAt) return account.role;
  }
  await db.update(users).set({ role: "admin" }).where(eq(users.id, account.id));
  return "admin";
}

/** Fresh role straight from the database — the admin gate never trusts
 * a client-supplied or stale role. */
export async function getUserRoleById(userId: number): Promise<string | null> {
  const db = await getDb();
  if (!db) return null;
  const rows = await db.select({ role: users.role }).from(users).where(eq(users.id, userId)).limit(1);
  return rows[0]?.role ?? null;
}

export type AdminSellerPatch = {
  userId: number;
  name?: string;
  shopName?: string;
  supportPhone?: string | null;
  notificationPhone?: string | null;
  contactEmail?: string | null;
  shopStatus?: "draft" | "open" | "paused";
  membershipStatus?: "active" | "suspended";
  role?: "seller" | "admin";
};

export async function listSellerAccounts() {
  const db = await getDb();
  if (!db) return [];
  const [rows, planRows, orderRows] = await Promise.all([
    db.select({
      userId: users.id,
      name: users.name,
      email: users.email,
      username: users.username,
      role: users.role,
      passwordSet: sql<number>`(${users.passwordHash} is not null)`,
      createdAt: users.createdAt,
      lastSignedIn: users.lastSignedIn,
      membershipStatus: sellerMemberships.status,
      storefrontId: storefronts.id,
      slug: storefronts.slug,
      shopName: storefronts.name,
      supportPhone: storefronts.supportPhone,
      contactEmail: storefronts.contactEmail,
      notificationPhone: storefronts.notificationPhone,
      tillNumber: storefronts.tillNumber,
      shopStatus: storefronts.status,
    })
      .from(users)
      .leftJoin(sellerMemberships, eq(sellerMemberships.userId, users.id))
      .leftJoin(storefronts, eq(storefronts.id, sellerMemberships.storefrontId))
      .orderBy(desc(users.createdAt)),
    db.select({ storefrontId: sellerOffers.storefrontId, total: count() }).from(sellerOffers).groupBy(sellerOffers.storefrontId),
    db.select({ storefrontId: orders.storefrontId, total: count() }).from(orders).groupBy(orders.storefrontId),
  ]);
  const plans = new Map(planRows.map(row => [row.storefrontId, Number(row.total)]));
  const orderTotals = new Map(orderRows.filter(row => row.storefrontId !== null).map(row => [row.storefrontId as number, Number(row.total)]));
  return rows.map(row => ({
    ...row,
    passwordSet: Boolean(row.passwordSet),
    planCount: row.storefrontId === null ? 0 : plans.get(row.storefrontId) ?? 0,
    orderCount: row.storefrontId === null ? 0 : orderTotals.get(row.storefrontId) ?? 0,
  }));
}

/** Admin edit of one seller. The caller's admin role is checked by adminProcedure before this runs. */
export async function updateSellerAccount(actorUserId: number, input: AdminSellerPatch) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  if (input.role && input.userId === actorUserId) throw new Error("You cannot change your own role.");
  const target = await db.select().from(users).where(eq(users.id, input.userId)).limit(1);
  if (!target[0]) throw new Error("That account no longer exists.");
  const membership = await db.select().from(sellerMemberships).where(eq(sellerMemberships.userId, input.userId)).limit(1);
  const storefrontId = membership[0]?.storefrontId ?? null;

  const userPatch: Partial<InsertUser> = {};
  if (input.name !== undefined) userPatch.name = input.name;
  if (input.role && input.role !== target[0].role) userPatch.role = input.role;

  const shopPatch: Partial<typeof storefronts.$inferInsert> = {};
  if (input.shopName !== undefined) shopPatch.name = input.shopName;
  if (input.supportPhone !== undefined) {
    shopPatch.supportPhone = input.supportPhone ? normalizeKenyanPhone(input.supportPhone) : null;
  }
  if (input.notificationPhone !== undefined) {
    shopPatch.notificationPhone = input.notificationPhone ? normalizeKenyanPhone(input.notificationPhone) : null;
  }
  if (input.contactEmail !== undefined) shopPatch.contactEmail = input.contactEmail || null;
  if (input.shopStatus !== undefined) shopPatch.status = input.shopStatus;

  const wantsShopChange = Object.keys(shopPatch).length > 0;
  if (wantsShopChange && !storefrontId) throw new Error("That account does not have a shop yet.");

  await db.transaction(async tx => {
    if (Object.keys(userPatch).length > 0) await tx.update(users).set(userPatch).where(eq(users.id, input.userId));
    if (input.membershipStatus && membership[0]) {
      await tx.update(sellerMemberships).set({ status: input.membershipStatus }).where(eq(sellerMemberships.id, membership[0].id));
    }
    if (wantsShopChange && storefrontId) {
      await tx.update(storefronts).set(shopPatch).where(eq(storefronts.id, storefrontId));
    }
  });
  return { ok: true as const };
}

export async function listSellerOrders(userId: number, limit = 50) {
  const access = await requireSellerStorefront(userId);
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const rows = await db.select().from(orders)
    .where(eq(orders.storefrontId, access.storefront.id))
    .orderBy(desc(orders.createdAt))
    .limit(limit);
  if (rows.length === 0) return [];
  const items = await listItemsForOrders(rows.map(order => order.id));
  return rows.map(order => ({ ...order, items: items.filter(item => item.orderId === order.id) }));
}

// ---------------------------------------------------------------------------
// Phase 15 — Transactions + Dashboard (Bingwa Auto APK port).
//
// The APK's Transactions screen searches by name/phone/amount and filters
// by status (All/Processing/Successful/Failed) and time (All Time/Today/
// Yesterday/Last 7 days); its Dashboard shows Success/Failed/Unmatched
// counts, airtime used, a weekly chart and recent transactions. See
// docs/phases/PHASE-15-TRANSACTIONS-DASHBOARD.md for the status mapping,
// the Nairobi day boundaries, and what is deliberately NOT shown here:
// there is no server source for an airtime balance (omitted, not
// invented). Bingwa earns from subscriptions and tokens, with no
// commission or Billing page. Status is filtered in JS, not in
// SQL: the counts chips need the window+search set before the status
// filter is applied, and the storefront+time-window fetch is already
// tenant-scoped server-side (the same pattern as Phase 13's
// listCustomersWithDb).
// ---------------------------------------------------------------------------

export type TransactionListItem = typeof orders.$inferSelect & {
  items: typeof orderItems.$inferSelect[];
  customerName: string | null;
  // Phase 29 — the exact screen the executor phone last saw for this
  // order (USSD dialog text), so the seller can see why a fulfilment
  // failed instead of only a status word.
  latestAttemptError: string | null;
};

export type TransactionListInput = {
  search?: string;
  status?: "ALL" | TransactionStatusGroup;
  timeFilter?: TransactionTimeFilter;
  page?: number;
  pageSize?: number;
};

export type TransactionListResult = {
  orders: TransactionListItem[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  counts: Record<"ALL" | TransactionStatusGroup, number>;
};

export async function listItemsForOrdersWithDb(db: Database, orderIds: number[]) {
  if (orderIds.length === 0) return [];
  return db.select().from(orderItems).where(inArray(orderItems.orderId, orderIds));
}

// Phase 29 — the "latest" attempt is picked by createdAt (then id) in code,
// not by trusting row order: the newest attempt is the screen the seller
// must see, whether the rows come back sorted or not.
function attemptTime(attempt: typeof fulfillmentAttempts.$inferSelect): number {
  const time = attempt.createdAt instanceof Date
    ? attempt.createdAt.getTime()
    : new Date(attempt.createdAt ?? 0).getTime();
  return Number.isFinite(time) ? time : 0;
}

function isLaterAttempt(a: typeof fulfillmentAttempts.$inferSelect, b: typeof fulfillmentAttempts.$inferSelect): boolean {
  const timeA = attemptTime(a);
  const timeB = attemptTime(b);
  return timeA > timeB || (timeA === timeB && a.id > b.id);
}

function latestFulfillmentAttempt(attempts: (typeof fulfillmentAttempts.$inferSelect)[]): typeof fulfillmentAttempts.$inferSelect | undefined {
  let latest: typeof fulfillmentAttempts.$inferSelect | undefined;
  for (const attempt of attempts) {
    if (!latest || isLaterAttempt(attempt, latest)) latest = attempt;
  }
  return latest;
}

export async function listSellerTransactionsWithDb(
  db: Database,
  storefrontId: number,
  input: TransactionListInput,
  now = new Date(),
  opts: { resolveMasked?: boolean } = {},
): Promise<TransactionListResult> {
  const search = input.search?.trim() ?? "";
  const statusFilter = input.status ?? "ALL";
  const timeFilter = input.timeFilter ?? "ALL_TIME";
  const page = Math.max(1, Math.trunc(input.page ?? 1));
  const pageSize = Math.min(50, Math.max(1, Math.trunc(input.pageSize ?? 20)));
  const window = transactionTimeWindow(timeFilter, now);
  const conditions = [eq(orders.storefrontId, storefrontId)];
  if (window.from) conditions.push(gte(orders.createdAt, window.from));
  if (window.to) conditions.push(lt(orders.createdAt, window.to));
  const rows = await db.select().from(orders).where(and(...conditions)).orderBy(desc(orders.createdAt));
  const [items, customerRows, attemptRows] = await Promise.all([
    listItemsForOrdersWithDb(db, rows.map(row => row.id)),
    db.select().from(customers).where(eq(customers.storefrontId, storefrontId)),
    rows.length === 0
      ? Promise.resolve([] as typeof fulfillmentAttempts.$inferSelect[])
      : db.select().from(fulfillmentAttempts).where(inArray(fulfillmentAttempts.orderId, rows.map(row => row.id))).orderBy(desc(fulfillmentAttempts.createdAt)),
  ]);
  const latestAttemptByOrder = new Map<number, typeof fulfillmentAttempts.$inferSelect>();
  for (const attempt of attemptRows) {
    const current = latestAttemptByOrder.get(attempt.orderId);
    if (!current || isLaterAttempt(attempt, current)) latestAttemptByOrder.set(attempt.orderId, attempt);
  }
  const itemsByOrder = new Map<number, typeof orderItems.$inferSelect[]>();
  for (const item of items) {
    const list = itemsByOrder.get(item.orderId) ?? [];
    list.push(item);
    itemsByOrder.set(item.orderId, list);
  }
  const nameByPhone = new Map(customerRows.map(row => [row.phone, row.name]));
  const enriched: TransactionListItem[] = rows.map(order => ({
    ...order,
    items: itemsByOrder.get(order.id) ?? [],
    customerName: nameByPhone.get(order.receivingPhone) ?? nameByPhone.get(order.payingPhone) ?? null,
    latestAttemptError: latestAttemptByOrder.get(order.id)?.errorMessage ?? null,
  }));
  // Phase 18 — a masked query (07123***456) is resolved against every
  // phone on the page's orders FIRST: only an unambiguous match (exactly
  // one phone fits the visible digits) may match, and only when the shop
  // has "Resolve Masked Numbers" on. With resolution off, a masked query
  // matches nothing.
  const maskedPhone = search.includes("*")
    ? (opts.resolveMasked
      ? resolveMaskedPhone(search, [...new Set(enriched.flatMap(order => [order.payingPhone, order.receivingPhone]))].map(phone => ({ phone })))?.phone ?? null
      : null)
    : undefined;
  const searched = enriched.filter(order => maskedPhone === undefined
    ? matchesTransactionSearch(order, order.items, order.customerName, search)
    : maskedPhone !== null && (order.payingPhone === maskedPhone || order.receivingPhone === maskedPhone));
  const counts: Record<"ALL" | TransactionStatusGroup, number> = { ALL: searched.length, PROCESSING: 0, SUCCESSFUL: 0, FAILED: 0 };
  for (const order of searched) {
    const group = transactionStatusGroup(order.status);
    if (group) counts[group] += 1;
  }
  const statusFiltered = statusFilter === "ALL"
    ? searched
    : searched.filter(order => transactionStatusGroup(order.status) === statusFilter);
  statusFiltered.sort((a, b) => {
    const aTime = a.createdAt ? new Date(a.createdAt).getTime() : 0;
    const bTime = b.createdAt ? new Date(b.createdAt).getTime() : 0;
    if (aTime !== bTime) return bTime - aTime;
    return b.id - a.id;
  });
  const totalPages = Math.max(1, Math.ceil(statusFiltered.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const pageOrders = statusFiltered.slice((safePage - 1) * pageSize, safePage * pageSize);
  return { orders: pageOrders, total: statusFiltered.length, page: safePage, pageSize, totalPages, counts };
}

export async function listSellerTransactions(userId: number, input: TransactionListInput): Promise<TransactionListResult> {
  const access = await requireSellerStorefront(userId);
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const settings = await getSellerSettingsForStorefrontWithDb(db, access.storefront.id);
  return listSellerTransactionsWithDb(db, access.storefront.id, input, new Date(), { resolveMasked: settings.resolveMaskedNumbers });
}

export type DashboardRecentTransaction = {
  id: number;
  publicId: string;
  customerName: string | null;
  phone: string;
  offerName: string | null;
  totalKes: number;
  status: string;
  fulfillmentStatus: string;
  createdAt: Date;
};

export type DashboardOverview = {
  timeFilter: TransactionTimeFilter;
  period: { from: string; to: string };
  counts: { successful: number; failed: number; processing: number; unmatched: number; ambiguous: number; total: number };
  airtimeUsedKes: number;
  hasC2bShortcode: boolean;
  weekly: { date: string; label: string; successfulCount: number; successfulAmountKes: number; totalCount: number }[];
  recentTransactions: DashboardRecentTransaction[];
};

export async function getSellerDashboardOverviewWithDb(
  db: Database,
  storefrontId: number,
  input: { timeFilter?: TransactionTimeFilter },
  now = new Date(),
): Promise<DashboardOverview> {
  const timeFilter = input.timeFilter ?? "LAST_7_DAYS";
  const window = transactionTimeWindow(timeFilter, now);
  // ALL_TIME is unbounded below; cap the top at now so future-dated rows
  // (bad clocks, bad imports) never leak into a sales overview.
  const from = window.from ?? new Date(0);
  const to = window.to ?? now;
  const [orderRows, storefrontRows] = await Promise.all([
    db.select().from(orders).where(and(
      eq(orders.storefrontId, storefrontId),
      gte(orders.createdAt, from),
      lt(orders.createdAt, to),
    )).orderBy(desc(orders.createdAt)),
    db.select().from(storefronts).where(eq(storefronts.id, storefrontId)).limit(1),
  ]);
  const shortcode = storefrontRows[0]?.c2bShortcode ?? null;
  const callbackRows = shortcode
    ? await db.select().from(c2bCallbacks).where(and(
      eq(c2bCallbacks.businessShortCode, shortcode),
      gte(c2bCallbacks.createdAt, from),
      lt(c2bCallbacks.createdAt, to),
    ))
    : [];

  const counts = { successful: 0, failed: 0, processing: 0, unmatched: 0, ambiguous: 0, total: orderRows.length };
  let airtimeUsedKes = 0;
  for (const order of orderRows) {
    const group = transactionStatusGroup(order.status);
    if (group === "SUCCESSFUL") {
      counts.successful += 1;
      airtimeUsedKes += Number(order.totalKes ?? 0);
    } else if (group === "FAILED") counts.failed += 1;
    else if (group === "PROCESSING") counts.processing += 1;
  }
  for (const callback of callbackRows) {
    if (callback.matchState === "UNMATCHED") counts.unmatched += 1;
    else if (callback.matchState === "AMBIGUOUS") counts.ambiguous += 1;
  }

  const weekly = last7NairobiDays(now).map(day => {
    let successfulCount = 0;
    let successfulAmountKes = 0;
    let totalCount = 0;
    for (const order of orderRows) {
      const at = order.createdAt ? new Date(order.createdAt).getTime() : 0;
      if (at < day.from.getTime() || at >= day.to.getTime()) continue;
      totalCount += 1;
      if (transactionStatusGroup(order.status) === "SUCCESSFUL") {
        successfulCount += 1;
        successfulAmountKes += Number(order.totalKes ?? 0);
      }
    }
    return { date: day.date, label: day.label, successfulCount, successfulAmountKes, totalCount };
  });

  const recentRows = [...orderRows].sort((a, b) => {
    const aTime = a.createdAt ? new Date(a.createdAt).getTime() : 0;
    const bTime = b.createdAt ? new Date(b.createdAt).getTime() : 0;
    if (aTime !== bTime) return bTime - aTime;
    return b.id - a.id;
  }).slice(0, 10);
  const [recentItems, customerRows] = await Promise.all([
    listItemsForOrdersWithDb(db, recentRows.map(row => row.id)),
    db.select().from(customers).where(eq(customers.storefrontId, storefrontId)),
  ]);
  const itemsByOrder = new Map<number, typeof orderItems.$inferSelect[]>();
  for (const item of recentItems) {
    const list = itemsByOrder.get(item.orderId) ?? [];
    list.push(item);
    itemsByOrder.set(item.orderId, list);
  }
  const nameByPhone = new Map(customerRows.map(row => [row.phone, row.name]));
  const recentTransactions: DashboardRecentTransaction[] = recentRows.map(order => {
    const items = itemsByOrder.get(order.id) ?? [];
    return {
      id: order.id,
      publicId: order.publicId,
      customerName: nameByPhone.get(order.receivingPhone) ?? nameByPhone.get(order.payingPhone) ?? null,
      phone: order.receivingPhone ?? order.payingPhone,
      offerName: items[0]?.productNameSnapshot ?? null,
      totalKes: Number(order.totalKes ?? 0),
      status: order.status,
      fulfillmentStatus: order.fulfillmentStatus,
      createdAt: order.createdAt ? new Date(order.createdAt) : new Date(0),
    };
  });

  return {
    timeFilter,
    period: { from: from.toISOString(), to: to.toISOString() },
    counts,
    // "Airtime used" is the KES value of successful orders in the period
    // — what customers paid for bundles, i.e. the airtime the seller's
    // SIM spent buying them. The repo does not record the seller's actual
    // per-order airtime cost (the Safaricom price), so this is a
    // sales-value figure, not a measured airtime balance. There is no
    // server source for an airtime balance at all, so no balance card is
    // shown anywhere — see the phase doc.
    airtimeUsedKes,
    hasC2bShortcode: Boolean(shortcode),
    weekly,
    recentTransactions,
  };
}

export async function getSellerDashboardOverview(userId: number, input: { timeFilter?: TransactionTimeFilter }): Promise<DashboardOverview> {
  const access = await requireSellerStorefront(userId);
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return getSellerDashboardOverviewWithDb(db, access.storefront.id, input);
}

export async function listCatalogueForStorefront(storefrontId: number) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return db.select({ offer: sellerOffers, product: catalogueProducts })
    .from(sellerOffers)
    .innerJoin(catalogueProducts, eq(sellerOffers.productId, catalogueProducts.id))
    .where(and(
      eq(sellerOffers.storefrontId, storefrontId),
      eq(catalogueProducts.ownerStorefrontId, storefrontId),
    ))
    .orderBy(desc(sellerOffers.updatedAt));
}

export type DetailedCatalogueRow = {
  offer: typeof sellerOffers.$inferSelect;
  product: typeof catalogueProducts.$inferSelect;
  /** Time windows for this offer (empty = always active). */
  schedules: { startTime: string; endTime: string }[];
  /** Name of the alternative (fallback) offer, when one is linked. */
  alternativeName: string | null;
  /** External key of the alternative offer, for export. */
  alternativeExternalKey: string | null;
  /** Whether a verified USSD signature exists for this offer. */
  hasSignature: boolean;
};

async function listDetailedCatalogueForStorefront(storefrontId: number): Promise<DetailedCatalogueRow[]> {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const rows = await listCatalogueForStorefront(storefrontId);
  if (rows.length === 0) return [];
  const offerIds = rows.map(row => row.offer.id);
  const [schedules, signatures] = await Promise.all([
    db.select().from(offerSchedules).where(inArray(offerSchedules.sellerOfferId, offerIds)),
    db.select({ sellerOfferId: offerSignatures.sellerOfferId }).from(offerSignatures).where(inArray(offerSignatures.sellerOfferId, offerIds)),
  ]);
  const schedulesByOffer = new Map<number, { startTime: string; endTime: string }[]>();
  for (const schedule of schedules) {
    const list = schedulesByOffer.get(schedule.sellerOfferId) ?? [];
    list.push({ startTime: schedule.startTime, endTime: schedule.endTime });
    schedulesByOffer.set(schedule.sellerOfferId, list);
  }
  const signedOfferIds = new Set(signatures.map(signature => signature.sellerOfferId));
  const rowByOfferId = new Map(rows.map(row => [row.offer.id, row]));
  return rows.map(row => ({
    ...row,
    schedules: schedulesByOffer.get(row.offer.id) ?? [],
    alternativeName: row.offer.alternativeOfferId
      ? rowByOfferId.get(row.offer.alternativeOfferId)?.product.name ?? null
      : null,
    alternativeExternalKey: row.offer.alternativeOfferId
      ? rowByOfferId.get(row.offer.alternativeOfferId)?.offer.externalKey ?? null
      : null,
    hasSignature: signedOfferIds.has(row.offer.id),
  }));
}

export async function listSellerCatalogue(userId: number) {
  const access = await requireSellerStorefront(userId);
  return listDetailedCatalogueForStorefront(access.storefront.id);
}

export type PlanUssdFields = {
  ussdCode?: string | null;
  referencePriceKes?: number | null;
  paymentMode?: "TILL_SIM" | "ALL";
  executeSim?: "SIM1" | "SIM2";
  notificationSim?: "SIM1" | "SIM2";
  autoRetry?: boolean;
  autoRetryMax?: number;
  pointsEnabled?: boolean;
};

function planUssdValues(input: PlanUssdFields) {
  return {
    ussdCode: input.ussdCode?.trim() || null,
    referencePriceKes: input.referencePriceKes ?? null,
    paymentMode: input.paymentMode ?? "TILL_SIM" as const,
    executeSim: input.executeSim ?? "SIM1" as const,
    notificationSim: input.notificationSim ?? "SIM1" as const,
    autoRetry: input.autoRetry ?? true,
    autoRetryMax: Math.max(0, Math.min(5, input.autoRetryMax ?? 1)),
    pointsEnabled: input.pointsEnabled ?? false,
  };
}

export async function createPackageForStorefront(storefrontId: number, input: {
  category: string;
  name: string;
  value: string;
  validity: string;
  description: string | null;
  priceKes: number;
  available: boolean;
} & PlanUssdFields) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return db.transaction(async tx => {
    const productInsert = await tx.insert(catalogueProducts).values({
      ownerStorefrontId: storefrontId,
      category: input.category,
      name: input.name,
      value: input.value,
      validity: input.validity,
      description: input.description,
      active: true,
    });
    const productId = Number(productInsert[0].insertId);
    await tx.insert(sellerOffers).values({
      storefrontId,
      productId,
      priceKes: input.priceKes,
      available: input.available,
      ...planUssdValues(input),
    });
    return { productId, storefrontId };
  });
}

export async function createSellerPackage(userId: number, input: {
  category: string;
  name: string;
  value: string;
  validity: string;
  description: string | null;
  priceKes: number;
  available: boolean;
} & PlanUssdFields) {
  const access = await requireSellerStorefront(userId);
  return createPackageForStorefront(access.storefront.id, input);
}

export async function updateSellerPackage(userId: number, input: {
  productId: number;
  category: string;
  name: string;
  value: string;
  validity: string;
  description: string | null;
  priceKes: number;
  available: boolean;
} & PlanUssdFields) {
  const access = await requireSellerStorefront(userId);
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const ownedProduct = await db.select({ product: catalogueProducts, offer: sellerOffers })
    .from(catalogueProducts)
    .innerJoin(sellerOffers, eq(sellerOffers.productId, catalogueProducts.id))
    .where(and(
      eq(catalogueProducts.id, input.productId),
      eq(catalogueProducts.ownerStorefrontId, access.storefront.id),
      eq(sellerOffers.storefrontId, access.storefront.id),
    )).limit(1);
  if (!ownedProduct[0]) throw new Error("Package is not owned by your active storefront.");
  await db.transaction(async tx => {
    await tx.update(catalogueProducts).set({
      category: input.category,
      name: input.name,
      value: input.value,
      validity: input.validity,
      description: input.description,
    }).where(eq(catalogueProducts.id, input.productId));
    await tx.update(sellerOffers).set({ priceKes: input.priceKes, available: input.available, ...planUssdValues(input) }).where(eq(sellerOffers.id, ownedProduct[0].offer.id));
  });
  return { success: true } as const;
}

export async function deleteSellerPackages(userId: number, productIds: number[]) {
  const access = await requireSellerStorefront(userId);
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const uniqueProductIds = Array.from(new Set(productIds)).filter(id => Number.isInteger(id) && id > 0);
  if (uniqueProductIds.length === 0) throw new Error("Select at least one plan to delete.");
  if (uniqueProductIds.length > 500) throw new Error("Delete at most 500 plans at a time.");
  const owned = await db.select({ product: catalogueProducts, offer: sellerOffers })
    .from(catalogueProducts)
    .innerJoin(sellerOffers, eq(sellerOffers.productId, catalogueProducts.id))
    .where(and(
      inArray(catalogueProducts.id, uniqueProductIds),
      eq(catalogueProducts.ownerStorefrontId, access.storefront.id),
      eq(sellerOffers.storefrontId, access.storefront.id),
    ));
  if (owned.length !== uniqueProductIds.length) {
    throw new Error("One or more selected plans do not belong to your shop. Nothing was deleted.");
  }
  const offerIds = owned.map(row => row.offer.id);
  await db.transaction(async tx => {
    // Keep order history snapshots; remove future work that points at the
    // deleted plans and clear fallback links from surviving plans.
    await tx.update(sellerOffers).set({ alternativeOfferId: null })
      .where(and(eq(sellerOffers.storefrontId, access.storefront.id), inArray(sellerOffers.alternativeOfferId, offerIds)));
    await tx.delete(scheduledSales)
      .where(and(eq(scheduledSales.storefrontId, access.storefront.id), inArray(scheduledSales.sellerOfferId, offerIds)));
    await tx.delete(offerSchedules).where(inArray(offerSchedules.sellerOfferId, offerIds));
    await tx.delete(offerSignatures).where(inArray(offerSignatures.sellerOfferId, offerIds));
    await tx.delete(sellerOffers)
      .where(and(eq(sellerOffers.storefrontId, access.storefront.id), inArray(sellerOffers.id, offerIds)));
    await tx.delete(catalogueProducts)
      .where(and(eq(catalogueProducts.ownerStorefrontId, access.storefront.id), inArray(catalogueProducts.id, uniqueProductIds)));
  });
  return { success: true, deleted: uniqueProductIds.length } as const;
}

// ---------------------------------------------------------------------------
// Phase 11 — Offer + signature import/export (Bingwa Auto APK port).
//
// All functions here are tenant-scoped through requireSellerStorefront: the
// caller only ever supplies their user id, never a storefront id. Prices
// come from the import file but are validated server-side (integer KES,
// 1-100000) in shared/offers.ts; the browser never decides a price.
// ---------------------------------------------------------------------------

export type OfferImportResult = {
  imported: number;
  updated: number;
  skipped: number;
  errors: ImportIssue[];
  warnings: ImportIssue[];
};

export type SignatureImportResult = {
  imported: number;
  skipped: number;
  errors: ImportIssue[];
  warnings: ImportIssue[];
};

async function upsertImportedOfferWithDb(
  db: Database,
  storefrontId: number,
  offer: ParsedOffer,
): Promise<{ offerId: number; updated: boolean }> {
  return db.transaction(async tx => {
    const existing = await tx
      .select({ offer: sellerOffers, product: catalogueProducts })
      .from(sellerOffers)
      .innerJoin(catalogueProducts, eq(sellerOffers.productId, catalogueProducts.id))
      .where(and(eq(sellerOffers.storefrontId, storefrontId), eq(sellerOffers.externalKey, offer.externalKey)))
      .limit(1);
    let offerId: number;
    let updated = false;
    if (existing[0]) {
      offerId = existing[0].offer.id;
      updated = true;
      await tx.update(catalogueProducts).set({
        category: offer.category,
        name: offer.name,
        value: offer.value,
        validity: offer.validity,
      }).where(eq(catalogueProducts.id, existing[0].product.id));
      await tx.update(sellerOffers).set({
        priceKes: offer.priceKes,
        available: offer.available,
        ussdCode: offer.ussdCode,
        referencePriceKes: offer.referencePriceKes,
        isTunukiwa: offer.isTunukiwa,
        alternativeOfferId: null,
        confirmationSmsEnabled: offer.confirmationSmsEnabled,
        confirmationSmsTemplate: offer.confirmationSmsTemplate,
        confirmationSmsSimSlot: offer.confirmationSmsSimSlot,
      }).where(eq(sellerOffers.id, offerId));
      await tx.delete(offerSchedules).where(eq(offerSchedules.sellerOfferId, offerId));
    } else {
      const productInsert = await tx.insert(catalogueProducts).values({
        ownerStorefrontId: storefrontId,
        category: offer.category,
        name: offer.name,
        value: offer.value,
        validity: offer.validity,
        description: null,
        active: true,
      });
      const productId = Number(productInsert[0].insertId);
      const offerInsert = await tx.insert(sellerOffers).values({
        storefrontId,
        productId,
        priceKes: offer.priceKes,
        available: offer.available,
        ussdCode: offer.ussdCode,
        referencePriceKes: offer.referencePriceKes,
        isTunukiwa: offer.isTunukiwa,
        externalKey: offer.externalKey,
        alternativeOfferId: null,
        confirmationSmsEnabled: offer.confirmationSmsEnabled,
        confirmationSmsTemplate: offer.confirmationSmsTemplate,
        confirmationSmsSimSlot: offer.confirmationSmsSimSlot,
      });
      offerId = Number(offerInsert[0].insertId);
    }
    if (offer.schedules.length > 0) {
      await tx.insert(offerSchedules).values(
        offer.schedules.map(schedule => ({ sellerOfferId: offerId, startTime: schedule.startTime, endTime: schedule.endTime })),
      );
    }
    return { offerId, updated };
  });
}

export async function importSellerOffersWithDb(
  db: Database,
  storefrontId: number,
  rawOffers: unknown[],
): Promise<OfferImportResult> {
  const parsed = parseOfferImport(rawOffers);
  const errors = [...parsed.errors];
  const warnings = [...parsed.warnings];
  const keyToOfferId = new Map<string, number>();
  let imported = 0;
  let updated = 0;
  // Pass 1: upsert every valid offer by (storefront, externalKey), so a
  // re-import updates instead of duplicating. Each offer is its own
  // transaction (product + offer + schedules stay atomic).
  for (const offer of parsed.offers) {
    try {
      const result = await upsertImportedOfferWithDb(db, storefrontId, offer);
      keyToOfferId.set(offer.externalKey, result.offerId);
      if (result.updated) updated += 1;
      else imported += 1;
    } catch (error) {
      errors.push({
        externalKey: offer.externalKey,
        message: isDuplicateKeyError(error)
          ? `An existing plan already uses the name "${offer.name}"; rename it in the file or in your plans first.`
          : `Offer could not be saved: ${error instanceof Error ? error.message : "unknown error"}`,
      });
    }
  }
  // Pass 2: resolve alternative-offer links now that every offer id is
  // known (alternatives may point forward in the file).
  const planned = planAlternativeLinks(parsed.offers, keyToOfferId);
  warnings.push(...planned.warnings);
  if (planned.links.length > 0) {
    await db.transaction(async tx => {
      for (const link of planned.links) {
        await tx.update(sellerOffers).set({ alternativeOfferId: link.alternativeOfferId })
          .where(and(eq(sellerOffers.id, link.offerId), eq(sellerOffers.storefrontId, storefrontId)));
      }
    });
  }
  return { imported, updated, skipped: parsed.skipped, errors, warnings };
}

export async function importSellerOffers(userId: number, rawOffers: unknown[]): Promise<OfferImportResult> {
  const access = await requireSellerStorefront(userId);
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return importSellerOffersWithDb(db, access.storefront.id, rawOffers);
}

export async function exportSellerOffers(userId: number) {
  const access = await requireSellerStorefront(userId);
  const rows = await listDetailedCatalogueForStorefront(access.storefront.id);
  // Phase 52 — library categories (Daily Data etc.) round-trip via the
  // exported category label, so they are exportable too.
  const isExportableCategory = (_category: string): boolean => true;
  // Only offers that came from an import (externalKey) with a canonical
  // category and a USSD code round-trip exactly; manual plans without an
  // import key are counted, not silently dropped from the seller's view.
  const exportable = rows.filter(row => row.offer.externalKey && row.offer.ussdCode && isExportableCategory(row.product.category));
  return {
    offers: exportable.map(row => exportOfferToExternal({
      externalKey: row.offer.externalKey!,
      name: row.product.name,
      category: row.product.category,
      priceKes: row.offer.priceKes,
      referencePriceKes: row.offer.referencePriceKes,
      ussdCode: row.offer.ussdCode!,
      isTunukiwa: row.offer.isTunukiwa,
      alternativeExternalKey: row.alternativeExternalKey,
      schedules: row.schedules,
      available: row.offer.available,
      confirmationSmsEnabled: row.offer.confirmationSmsEnabled,
      confirmationSmsTemplate: row.offer.confirmationSmsTemplate,
      confirmationSmsSimSlot: row.offer.confirmationSmsSimSlot,
    })),
    excludedManualCount: rows.length - exportable.length,
  };
}

export async function importSellerSignaturesWithDb(
  db: Database,
  storefrontId: number,
  rawSignatures: unknown[],
): Promise<SignatureImportResult> {
  const parsed = parseSignatureImport(rawSignatures);
  const errors = [...parsed.errors];
  const warnings = [...parsed.warnings];
  let imported = 0;
  for (const signature of parsed.signatures) {
    const offerRows = await db.select().from(sellerOffers)
      .where(and(eq(sellerOffers.storefrontId, storefrontId), eq(sellerOffers.externalKey, signature.offerExternalKey)))
      .limit(1);
    const offer = offerRows[0];
    if (!offer) {
      errors.push({
        externalKey: signature.offerExternalKey,
        message: `No offer with id "${signature.offerExternalKey}" exists in this storefront; the signature was not imported (orphan signatures are not stored).`,
      });
      continue;
    }
    await db.transaction(async tx => {
      const existing = await tx.select().from(offerSignatures).where(eq(offerSignatures.sellerOfferId, offer.id)).limit(1);
      if (existing[0]) {
        await tx.delete(signatureSteps).where(eq(signatureSteps.signatureId, existing[0].id));
        await tx.delete(offerSignatures).where(eq(offerSignatures.id, existing[0].id));
      }
      const inserted = await tx.insert(offerSignatures).values({
        sellerOfferId: offer.id,
        ussd: signature.ussd,
        sim: signature.sim,
        approved: signature.approved,
        verificationEnabled: signature.verificationEnabled,
      });
      const signatureId = Number(inserted[0].insertId);
      await tx.insert(signatureSteps).values(
        signature.steps.map(step => ({
          signatureId,
          stepIndex: step.stepIndex,
          selectedOption: step.selectedOption,
          expectedLabel: step.expectedLabel,
          fullScreenText: step.fullScreenText,
        })),
      );
    });
    imported += 1;
  }
  return { imported, skipped: parsed.skipped, errors, warnings };
}

export async function importSellerSignatures(userId: number, rawSignatures: unknown[]): Promise<SignatureImportResult> {
  const access = await requireSellerStorefront(userId);
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return importSellerSignaturesWithDb(db, access.storefront.id, rawSignatures);
}

export async function exportSellerSignatures(userId: number) {
  const access = await requireSellerStorefront(userId);
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const rows = await db
    .select({ signature: offerSignatures, offer: sellerOffers, step: signatureSteps })
    .from(offerSignatures)
    .innerJoin(sellerOffers, eq(offerSignatures.sellerOfferId, sellerOffers.id))
    .leftJoin(signatureSteps, eq(signatureSteps.signatureId, offerSignatures.id))
    .where(eq(sellerOffers.storefrontId, access.storefront.id))
    .orderBy(offerSignatures.id, signatureSteps.stepIndex);
  const grouped = new Map<number, {
    offerExternalKey: string | null;
    ussd: string;
    sim: number;
    approved: boolean;
    verificationEnabled: boolean;
    steps: { stepIndex: number; selectedOption: string; expectedLabel: string; fullScreenText: string }[];
  }>();
  for (const row of rows) {
    let entry = grouped.get(row.signature.id);
    if (!entry) {
      entry = {
        offerExternalKey: row.offer.externalKey,
        ussd: row.signature.ussd,
        sim: row.signature.sim,
        approved: row.signature.approved,
        verificationEnabled: row.signature.verificationEnabled,
        steps: [],
      };
      grouped.set(row.signature.id, entry);
    }
    if (row.step) {
      entry.steps.push({
        stepIndex: row.step.stepIndex,
        selectedOption: row.step.selectedOption,
        expectedLabel: row.step.expectedLabel,
        fullScreenText: row.step.fullScreenText,
      });
    }
  }
  const all = [...grouped.values()];
  const exportable = all.filter(entry => entry.offerExternalKey);
  return {
    signatures: exportable.map(entry => exportSignatureToExternal({
      offerExternalKey: entry.offerExternalKey!,
      ussd: entry.ussd,
      sim: entry.sim,
      approved: entry.approved,
      verificationEnabled: entry.verificationEnabled,
      steps: entry.steps,
    })),
    excludedCount: all.length - exportable.length,
  };
}

export async function insertDefaultCatalog(userId: number) {
  const access = await requireSellerStorefront(userId);
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  // Idempotent: offers upsert by externalKey, signatures replace per offer,
  // so running this twice adds nothing. The default offers file contains one
  // invalid entry (ts3, doubled asterisk in its USSD code) which is reported
  // in the result instead of being imported, and its signature is skipped
  // because the offer does not exist.
  // Phase 42 — admin-published offers are the catalog sellers receive;
  // the bundled file is only the fallback before the admin seeds any.
  const published = await db.select().from(adminOffers)
    .where(eq(adminOffers.published, true))
    .orderBy(adminOffers.sortOrder, adminOffers.id);
  const source = published.length > 0
    ? published.map(offer => ({
        id: offer.externalKey,
        name: offer.name,
        type: offer.type,
        category: categoryForAdminOffer(offer),
        priceKes: offer.priceKes,
        safPriceKes: offer.safPriceKes ?? undefined,
        ussdCode: offer.ussdCode,
        isTunukiwa: offer.isTunukiwa,
      }))
    : (defaultOffers as unknown[]);
  const offers = await importSellerOffersWithDb(db, access.storefront.id, source);
  const signatures = await importSellerSignaturesWithDb(db, access.storefront.id, defaultSignatures as unknown[]);
  return { offers, signatures, source: published.length > 0 ? "admin" as const : "bundled" as const };
}


// ---------------------------------------------------------------------------
// Phase 52 — Browse plans library. The library is the admin-published
// catalog (Phase 42; Osijo sets it — prices are never changed here).
// Sellers browse it grouped by category, see real anonymised delivery
// success from recorded fulfilment attempts across shops (never invented
// numbers), and add selected plans SWITCHED OFF. Adding never changes
// plans the seller already has; already-added plans are marked Added and
// cannot be re-added. Check now compares the library with the seller's
// copies and reports differences without touching their plans.
// ---------------------------------------------------------------------------

export type LibraryPlan = {
  externalKey: string;
  name: string;
  category: string;
  type: "data" | "minutes" | "sms";
  priceKes: number;
  safPriceKes: number | null;
  /** USSD as shown to sellers (pppp = customer number). */
  ussdCode: string;
  isTunukiwa: boolean;
  status: "new" | "added";
  /** Real delivery stats, or null when nothing has been recorded yet. */
  stats: DeliveryStats | null;
  /** Differences vs the seller's copy (added plans only). */
  changes: string[];
};

export type PlansLibrary = {
  plans: LibraryPlan[];
  total: number;
  newCount: number;
  checkedAt: Date;
  source: "admin" | "bundled";
};

async function publishedLibraryOffersWithDb(db: Database) {
  const published = await db.select().from(adminOffers)
    .where(eq(adminOffers.published, true))
    .orderBy(adminOffers.sortOrder, adminOffers.id);
  if (published.length > 0) {
    return {
      source: "admin" as const,
      offers: published.map(offer => ({
        externalKey: offer.externalKey,
        name: offer.name,
        type: offer.type,
        category: categoryForAdminOffer(offer),
        priceKes: offer.priceKes,
        safPriceKes: offer.safPriceKes ?? null,
        ussdCode: offer.ussdCode,
        isTunukiwa: offer.isTunukiwa,
      })),
    };
  }
  // Bundled fallback before the admin seeds any offers (same rule as
  // Insert Default Catalog). Invalid entries (doubled asterisk) hidden.
  const bundled = (defaultOffers as Array<Record<string, unknown>>)
    .filter(offer => typeof offer.id === "string" && typeof offer.name === "string"
      && typeof offer.priceKes === "number" && typeof offer.ussdCode === "string"
      && !String(offer.ussdCode).includes("**"))
    .map(offer => {
      const type = (["data", "minutes", "sms"].includes(String(offer.type)) ? String(offer.type) : "data") as "data" | "minutes" | "sms";
      return {
        externalKey: String(offer.id),
        name: String(offer.name),
        type,
        category: categoryForAdminOffer({ type, name: String(offer.name) }),
        priceKes: Number(offer.priceKes),
        safPriceKes: typeof offer.safPriceKes === "number" ? offer.safPriceKes : null,
        ussdCode: String(offer.ussdCode),
        isTunukiwa: Boolean(offer.isTunukiwa),
      };
    });
  return { source: "bundled" as const, offers: bundled };
}

export async function listPlansLibraryWithDb(db: Database, storefrontId: number): Promise<PlansLibrary> {
  const { source, offers } = await publishedLibraryOffersWithDb(db);
  const sellerRows = await db.select({ offer: sellerOffers })
    .from(sellerOffers)
    .where(eq(sellerOffers.storefrontId, storefrontId));
  const copies = new Map<string, { priceKes: number; referencePriceKes: number | null; ussdCode: string | null }>();
  for (const row of sellerRows) {
    if (row.offer.externalKey) {
      copies.set(row.offer.externalKey, {
        priceKes: row.offer.priceKes,
        referencePriceKes: row.offer.referencePriceKes,
        ussdCode: row.offer.ussdCode,
      });
    }
  }
  // Real delivery success across all shops, anonymised: attempts join
  // their order's item to the catalog externalKey. Only terminal
  // outcomes count (see aggregateDeliveryStats).
  const attemptRows = await db.select({
    externalKey: sellerOffers.externalKey,
    status: fulfillmentAttempts.status,
    deviceLinkId: fulfillmentAttempts.deviceLinkId,
    storefrontId: fulfillmentAttempts.storefrontId,
  })
    .from(fulfillmentAttempts)
    .innerJoin(orderItems, eq(orderItems.orderId, fulfillmentAttempts.orderId))
    .innerJoin(sellerOffers, eq(sellerOffers.id, orderItems.offerId))
    .where(inArray(fulfillmentAttempts.status, ["DELIVERED", "FAILED"]));
  const stats = aggregateDeliveryStats(attemptRows);
  const changes = new Map(
    detectLibraryChanges(offers, copies, code => convertApkUssdToRepo(code)).map(change => [change.externalKey, change.changes]),
  );
  const plans: LibraryPlan[] = offers.map(offer => ({
    ...offer,
    status: copies.has(offer.externalKey) ? "added" as const : "new" as const,
    stats: stats.get(offer.externalKey) ?? null,
    changes: changes.get(offer.externalKey) ?? [],
  }));
  return {
    plans,
    total: plans.length,
    newCount: plans.filter(plan => plan.status === "new").length,
    checkedAt: new Date(),
    source,
  };
}

export async function listPlansLibrary(userId: number): Promise<PlansLibrary> {
  const access = await requireSellerStorefront(userId);
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return listPlansLibraryWithDb(db, access.storefront.id);
}

/**
 * Add selected library plans to the seller's catalogue, switched OFF.
 * Already-added plans are skipped untouched; unknown keys are reported.
 * Verified signatures for the added plans are applied like Insert
 * Default Catalog does.
 */
export async function addPlansFromLibraryWithDb(db: Database, storefrontId: number, requestedKeys: string[]) {
  const { offers } = await publishedLibraryOffersWithDb(db);
  const sellerRows = await db.select({ externalKey: sellerOffers.externalKey })
    .from(sellerOffers)
    .where(eq(sellerOffers.storefrontId, storefrontId));
  const existingKeys = new Set(sellerRows.map(row => row.externalKey).filter((key): key is string => Boolean(key)));
  const selection = planLibraryAddSelection(offers.map(offer => offer.externalKey), existingKeys, requestedKeys);
  const byKey = new Map(offers.map(offer => [offer.externalKey, offer]));
  const source = selection.toAdd.map(key => {
    const offer = byKey.get(key)!;
    return {
      id: offer.externalKey,
      name: offer.name,
      type: offer.type,
      category: offer.category,
      priceKes: offer.priceKes,
      safPriceKes: offer.safPriceKes ?? undefined,
      ussdCode: offer.ussdCode,
      isTunukiwa: offer.isTunukiwa,
      // Added plans arrive switched off — the seller tests, then enables.
      active: false,
    };
  });
  const imported = source.length > 0
    ? await importSellerOffersWithDb(db, storefrontId, source)
    : { imported: 0, updated: 0, skipped: 0, errors: [], warnings: [] };
  let signaturesImported = 0;
  if (selection.toAdd.length > 0) {
    const wanted = new Set(selection.toAdd);
    const signatureSource = (defaultSignatures as Array<Record<string, unknown>>)
      .filter(signature => typeof signature.offerId === "string" && wanted.has(signature.offerId));
    if (signatureSource.length > 0) {
      const signatures = await importSellerSignaturesWithDb(db, storefrontId, signatureSource);
      signaturesImported = signatures.imported;
    }
  }
  return {
    added: imported.imported,
    alreadyAdded: selection.alreadyAdded.length,
    unknown: selection.unknown.length,
    signaturesImported,
    errors: imported.errors,
    warnings: imported.warnings,
  };
}

export async function addPlansFromLibrary(userId: number, externalKeys: string[]) {
  const access = await requireSellerStorefront(userId);
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return addPlansFromLibraryWithDb(db, access.storefront.id, externalKeys);
}

// ---------------------------------------------------------------------------
// Phase 13 — Customers + Job Scheduler (Bingwa Auto port)
// ---------------------------------------------------------------------------
// Customers are keyed by the customer's Kenyan phone, normalised to
// +2547xxxxxxxx / +2541xxxxxxxx (see shared/phones.ts). That is the same
// canonical form the repo already stores in orders.payingPhone /
// receivingPhone, so a customer joins their orders and Daraja callbacks
// without a second normalisation step.
//
// Scheduled sales NEVER fabricate a payment. At due time promotion creates
// a real order in AWAITING_PAYMENT (idempotency key
// `scheduled-sale-<saleId>`) and asks Daraja to STK Push the customer.
// The order only becomes PAID through the verified Daraja STK callback or a
// C2B match, exactly like a shop checkout, and only then is the bundle
// queued for the executor. A sale marked EXECUTED means "order created +
// payment requested", not "bundle delivered".
// ---------------------------------------------------------------------------

export type CustomerStatus = "ACTIVE" | "AUTO_OFF" | "BLACKLISTED";

const CUSTOMER_STATUSES: CustomerStatus[] = ["ACTIVE", "AUTO_OFF", "BLACKLISTED"];

export type CustomerListItem = {
  /** Phase 49 — client-metrics bucket from the shop's thresholds; set by listCustomers. */
  insight?: CustomerInsight;
  id: number;
  phone: string;
  name: string | null;
  status: CustomerStatus;
  source: string | null;
  totalPurchases: number;
  totalSpentKes: number;
  lastPurchaseAt: Date | null;
  createdAt: Date;
};

export type ScheduledSaleStatus = "PENDING" | "EXECUTED" | "CANCELLED" | "FAILED";

export type ScheduledSaleListItem = {
  id: number;
  customerPhone: string;
  customerName: string | null;
  offerId: number;
  offerName: string | null;
  offerPriceKes: number | null;
  scheduledFor: Date;
  notes: string | null;
  status: ScheduledSaleStatus;
  blockedReason: string | null;
  failureReason: string | null;
  executedOrderId: number | null;
  executedOrderPublicId: string | null;
  lastCheckedAt: Date | null;
  createdAt: Date;
};

export type ContactsSyncResult = {
  /** Phase 29 — always 0 now: a contacts sync never creates customers. Kept so the executor's sync message keeps its shape. */
  created: number;
  updatedNames: number;
  skippedInvalid: number;
  /** Contacts with no matching customer row — skipped, never imported. */
  skippedUnknown: number;
  totalReceived: number;
  lastSyncedAt: Date;
};

function customerPhoneError() {
  return new Error("Enter a valid Kenyan mobile number (e.g. 0712345678).");
}

/** Create the customer row for a phone if missing; fill a missing name. Never throws for a missing name. */
export async function ensureCustomerWithDb(
  db: Database,
  storefrontId: number,
  phoneInput: string,
  name: string | null,
  source: "order" | "contacts",
): Promise<CustomerListItem> {
  const phone = normalizeKenyanPhoneInput(phoneInput);
  if (!phone) throw customerPhoneError();
  const trimmedName = name?.trim() ? name.trim().slice(0, 120) : null;
  const existing = await db.select().from(customers)
    .where(and(eq(customers.storefrontId, storefrontId), eq(customers.phone, phone)))
    .limit(1);
  if (existing[0]) {
    const row = existing[0];
    if (trimmedName && !row.name) {
      await db.update(customers).set({ name: trimmedName }).where(eq(customers.id, row.id));
      return { ...row, name: trimmedName };
    }
    return row;
  }
  const inserted = await db.insert(customers).values({
    storefrontId,
    phone,
    name: trimmedName,
    status: "ACTIVE",
    source,
    totalPurchases: 0,
    totalSpentKes: 0,
    lastPurchaseAt: null,
  });
  const id = Number(inserted[0].insertId);
  return {
    id,
    phone,
    name: trimmedName,
    status: "ACTIVE",
    source,
    totalPurchases: 0,
    totalSpentKes: 0,
    lastPurchaseAt: null,
    createdAt: new Date(),
  };
}

/** Record one completed purchase against a customer. Only call for PAID/FULFILLED orders.
 *
 * Customer numbers from purchases are always saved automatically;
 * `opts.autoSave` is accepted only for older callers and no longer gates
 * creation.
 * A blacklisted phone can never be newly created here: blacklisting
 * requires a row to already exist, so a blacklisted number always takes
 * the "existing customer" path and is never re-created or welcomed.
 * When a customer IS newly created and the shop has Welcome SMS on with
 * text set, one welcome SMS is queued (once per customer, ever — see
 * queueWelcomeSmsWithDb). Best-effort: a welcome failure never breaks
 * the purchase recording.
 */
export async function recordCustomerPurchaseWithDb(
  db: Database,
  storefrontId: number,
  phoneInput: string,
  amountKes: number,
  now = new Date(),
  opts: { autoSave?: boolean; welcomeSms?: boolean; welcomeSmsText?: string } = {},
): Promise<CustomerListItem | null> {
  const phone = normalizeKenyanPhoneInput(phoneInput);
  if (!phone) throw customerPhoneError();
  const existingRows = await db.select().from(customers)
    .where(and(eq(customers.storefrontId, storefrontId), eq(customers.phone, phone)))
    .limit(1);
  const wasNew = !existingRows[0];
  const customer = await ensureCustomerWithDb(db, storefrontId, phoneInput, null, "order");
  const rows = await db.select().from(customers).where(eq(customers.id, customer.id)).limit(1);
  const row = rows[0] ?? customer;
  const totalPurchases = Number(row.totalPurchases ?? 0) + 1;
  const totalSpentKes = Number(row.totalSpentKes ?? 0) + Math.max(0, Math.trunc(amountKes));
  await db.update(customers).set({ totalPurchases, totalSpentKes, lastPurchaseAt: now }).where(eq(customers.id, row.id));
  if (wasNew && opts.welcomeSms && opts.welcomeSmsText?.trim()) {
    try { await queueWelcomeSmsWithDb(db, storefrontId, phone, opts.welcomeSmsText); } catch (error) { console.error("[customers] welcome SMS queueing failed", error); }
  }
  return { ...row, totalPurchases, totalSpentKes, lastPurchaseAt: now };
}

export async function listCustomersWithDb(
  db: Database,
  storefrontId: number,
  input: { search?: string; status?: CustomerStatus | "ALL"; purchased?: boolean },
  opts: { resolveMasked?: boolean } = {},
): Promise<{ customers: CustomerListItem[]; counts: Record<CustomerStatus | "ALL", number>; purchaseCounts: { purchased: number; neverPurchased: number } }> {
  const rows = await db.select().from(customers).where(eq(customers.storefrontId, storefrontId));
  const counts: Record<CustomerStatus | "ALL", number> = { ALL: rows.length, ACTIVE: 0, AUTO_OFF: 0, BLACKLISTED: 0 };
  for (const row of rows) counts[row.status as CustomerStatus] += 1;
  // Phase 29 — how many rows are real buyers: the phone-book sync used
  // to import contacts with 0 purchases, so the list needs a Purchased
  // filter that shows buyers only.
  const purchaseCounts = {
    purchased: rows.filter(row => Number(row.totalPurchases ?? 0) > 0).length,
    neverPurchased: rows.filter(row => Number(row.totalPurchases ?? 0) === 0).length,
  };
  const search = input.search?.trim() ?? "";
  // Phase 18 — a masked query (07123***456) is resolved against the
  // whole customer list FIRST: only an unambiguous match (exactly one
  // customer fits the visible digits) may match, and only when the shop
  // has "Resolve Masked Numbers" on. A per-row check cannot do this —
  // two customers can share a prefix and a suffix, and matching both
  // would be a guess. With resolution off, a masked query matches nothing.
  const maskedPhone = search.includes("*")
    ? (opts.resolveMasked ? resolveMaskedPhone(search, rows)?.phone ?? null : null)
    : undefined;
  const filtered = rows.filter(row =>
    (input.status === undefined || input.status === "ALL" || row.status === input.status) &&
    (input.purchased === undefined || (input.purchased ? Number(row.totalPurchases ?? 0) > 0 : Number(row.totalPurchases ?? 0) === 0)) &&
    (maskedPhone === undefined
      ? matchesCustomerSearch(row, search)
      : maskedPhone !== null && row.phone === maskedPhone),
  );
  filtered.sort((a, b) => {
    const aTime = a.lastPurchaseAt ? new Date(a.lastPurchaseAt).getTime() : 0;
    const bTime = b.lastPurchaseAt ? new Date(b.lastPurchaseAt).getTime() : 0;
    if (aTime !== bTime) return bTime - aTime;
    return (a.name ?? a.phone).localeCompare(b.name ?? b.phone);
  });
  return { customers: filtered, counts, purchaseCounts };
}

export async function listCustomers(
  userId: number,
  input: { search?: string; status?: CustomerStatus | "ALL"; purchased?: boolean },
): Promise<{ customers: CustomerListItem[]; counts: Record<CustomerStatus | "ALL", number>; purchaseCounts: { purchased: number; neverPurchased: number }; contactsSync: { requestedAt: Date | null; lastSyncedAt: Date | null } }> {
  const access = await requireSellerStorefront(userId);
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const settings = await getSellerSettingsForStorefrontWithDb(db, access.storefront.id);
  // Keep Customers complete even for orders placed before automatic
  // saving was made unconditional. This is idempotent.
  await backfillCustomersWithDb(db, access.storefront.id);
  const [list, storefrontRows] = await Promise.all([
    listCustomersWithDb(db, access.storefront.id, input, { resolveMasked: settings.resolveMaskedNumbers }),
    db.select().from(storefronts).where(eq(storefronts.id, access.storefront.id)).limit(1),
  ]);
  const storefront = storefrontRows[0];
  // Phase 49 — client-metrics thresholds from Advanced Setup bucket each
  // customer (NEW / REGULAR / CHURN_RISK / NEVER_BOUGHT) for the
  // Customers page badges.
  const withInsight = list.customers.map(customer => ({
    ...customer,
    insight: customerInsight({
      totalPurchases: customer.totalPurchases,
      createdAt: customer.createdAt,
      lastPurchaseAt: customer.lastPurchaseAt,
      newClientDays: settings.newClientDays,
      churnClientDays: settings.churnClientDays,
    }),
  }));
  return {
    ...list,
    customers: withInsight,
    contactsSync: {
      requestedAt: storefront?.contactsSyncRequestedAt ?? null,
      lastSyncedAt: storefront?.contactsLastSyncedAt ?? null,
    },
  };
}

export async function updateCustomer(
  userId: number,
  input: { customerId: number; name?: string; status?: CustomerStatus },
): Promise<CustomerListItem> {
  const access = await requireSellerStorefront(userId);
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return updateCustomerWithDb(db, access.storefront.id, input);
}

export async function updateCustomerWithDb(
  db: Database,
  storefrontId: number,
  input: { customerId: number; name?: string; status?: CustomerStatus },
): Promise<CustomerListItem> {
  const rows = await db.select().from(customers)
    .where(and(eq(customers.id, input.customerId), eq(customers.storefrontId, storefrontId)))
    .limit(1);
  const row = rows[0];
  if (!row) throw new Error("Customer not found.");
  const patch: Partial<typeof customers.$inferInsert> = {};
  if (input.name !== undefined) {
    const trimmed = input.name.trim();
    if (trimmed.length > 120) throw new Error("Customer name is too long.");
    patch.name = trimmed ? trimmed : null;
  }
  if (input.status !== undefined) {
    if (!CUSTOMER_STATUSES.includes(input.status)) throw new Error("Invalid customer status.");
    patch.status = input.status;
  }
  if (Object.keys(patch).length === 0) return row;
  await db.update(customers).set(patch).where(eq(customers.id, row.id));
  return { ...row, ...patch } as CustomerListItem;
}

/** Backfill customers from existing orders. Idempotent: re-running only refreshes totals. */
export async function backfillCustomersWithDb(db: Database, storefrontId: number): Promise<{ customers: number; purchases: number; totalSpentKes: number }> {
  const orderRows = await db.select().from(orders).where(eq(orders.storefrontId, storefrontId));
  const paidStatuses = ["PAID", "FULFILLMENT_QUEUED", "FULFILLMENT_PROCESSING", "FULFILLED"];
  // A paid order can also sit in MANUAL_REVIEW (paid, fulfilment
  // unknown) or FAILED (paid, fulfilment failed): the money was
  // verified received, so it is still a purchase. The backfill used
  // to drop those orders and overwrite the totals the payment
  // callback had recorded, wiping a real buyer back to 0 purchases.
  // Count any order whose payment transaction verified SUCCESS.
  const paymentRows = await db.select().from(paymentTransactions);
  const paidOrderIds = new Set(
    paymentRows.filter((payment) => payment.state === "SUCCESS").map((payment) => payment.orderId),
  );
  const byPhone = new Map<string, { count: number; spent: number; lastAt: Date | null }>();
  for (const order of orderRows) {
    const receivingPhone = normalizeKenyanPhoneInput(order.receivingPhone ?? "");
    const payingPhone = normalizeKenyanPhoneInput(order.payingPhone ?? "");
    // Save every purchasing customer's number. Purchase totals stay on
    // the receiving number so one order is never counted twice.
    for (const phone of [receivingPhone, payingPhone]) {
      if (phone && !byPhone.has(phone)) byPhone.set(phone, { count: 0, spent: 0, lastAt: null });
    }
    if (!receivingPhone) continue;
    const agg = byPhone.get(receivingPhone)!;
    if (paidStatuses.includes(order.status) || paidOrderIds.has(order.id)) {
      agg.count += 1;
      agg.spent += Number(order.totalKes ?? 0);
      const at = order.createdAt ? new Date(order.createdAt) : null;
      if (at && (!agg.lastAt || at.getTime() > agg.lastAt.getTime())) agg.lastAt = at;
    }
  }
  let purchases = 0;
  let totalSpentKes = 0;
  for (const [phone, agg] of byPhone) {
    const customer = await ensureCustomerWithDb(db, storefrontId, phone, null, "order");
    await db.update(customers).set({
      totalPurchases: agg.count,
      totalSpentKes: agg.spent,
      lastPurchaseAt: agg.lastAt,
    }).where(eq(customers.id, customer.id));
    purchases += agg.count;
    totalSpentKes += agg.spent;
  }
  return { customers: byPhone.size, purchases, totalSpentKes };
}

export async function backfillCustomers(userId: number): Promise<{ customers: number; purchases: number; totalSpentKes: number }> {
  const access = await requireSellerStorefront(userId);
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return backfillCustomersWithDb(db, access.storefront.id);
}

/** Mark the seller's storefront as wanting a contacts sync; the executor picks it up on its next status poll. */
export async function requestContactsSync(userId: number): Promise<{ requestedAt: Date; lastSyncedAt: Date | null }> {
  const access = await requireSellerStorefront(userId);
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const requestedAt = new Date();
  await db.update(storefronts).set({ contactsSyncRequestedAt: requestedAt }).where(eq(storefronts.id, access.storefront.id));
  const rows = await db.select().from(storefronts).where(eq(storefronts.id, access.storefront.id)).limit(1);
  return { requestedAt, lastSyncedAt: rows[0]?.contactsLastSyncedAt ?? null };
}

/** Apply a contacts sync payload from the executor: fill missing names for customers who already exist.
 *
 * Phase 29 — a phone-book sync NEVER creates a Customer row. Before
 * this change it imported the whole phone book (2,000 contacts with
 * 0 purchases on the live shop), burying real buyers. Purchasers are
 * still saved automatically by recordCustomerPurchaseWithDb and by
 * backfillCustomersWithDb; a sync only enriches an existing
 * customer's missing name from the phone book, and nothing else. No
 * welcome SMS is queued for a sync any more, because no new customer
 * can come from one.
 */
export async function syncDeviceContactsWithDb(
  db: Database,
  storefrontId: number,
  contacts: { phone: string; name?: string | null }[],
  now = new Date(),
): Promise<ContactsSyncResult> {
  // Phase 18 — Cloud Sync gates uploads: when the seller has it off, the
  // phone must not upload contacts to the server at all, including a sync
  // the seller asked for from the web Customers page — the upload IS the
  // cloud sync. The executor also skips sending when it is off; this is
  // the server-side backstop, so a stale or modified executor cannot
  // upload past the switch.
  const settings = await getSellerSettingsForStorefrontWithDb(db, storefrontId);
  if (!settings.cloudSync) throw new Error("Cloud sync is off for this shop — turn it on in Advanced Setup to sync contacts.");
  let updatedNames = 0;
  let skippedInvalid = 0;
  let skippedUnknown = 0;
  const seen = new Set<string>();
  for (const contact of contacts.slice(0, 2000)) {
    const phone = normalizeKenyanPhoneInput(contact.phone);
    if (!phone || seen.has(phone)) {
      if (!phone) skippedInvalid += 1;
      continue;
    }
    seen.add(phone);
    const existing = await db.select().from(customers)
      .where(and(eq(customers.storefrontId, storefrontId), eq(customers.phone, phone)))
      .limit(1);
    // Phase 29 — no matching customer means the phone-book entry is
    // skipped, never imported. Only a missing name on an existing
    // customer is filled in.
    if (!existing[0]) {
      skippedUnknown += 1;
      continue;
    }
    if (!existing[0].name && contact.name?.trim()) {
      await db.update(customers).set({ name: contact.name.trim().slice(0, 120) }).where(eq(customers.id, existing[0].id));
      updatedNames += 1;
    }
  }
  await db.update(storefronts).set({ contactsLastSyncedAt: now, contactsSyncRequestedAt: null }).where(eq(storefronts.id, storefrontId));
  return { created: 0, updatedNames, skippedInvalid, skippedUnknown, totalReceived: contacts.length, lastSyncedAt: now };
}

export async function syncDeviceContacts(
  storefrontId: number,
  contacts: { phone: string; name?: string | null }[],
): Promise<ContactsSyncResult> {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return syncDeviceContactsWithDb(db, storefrontId, contacts);
}

export async function createScheduledSaleWithDb(
  db: Database,
  storefrontId: number,
  input: { customerPhone: string; customerName?: string | null; sellerOfferId: number; scheduledFor: string | Date; notes?: string | null },
  now = new Date(),
): Promise<ScheduledSaleListItem> {
  const phone = normalizeKenyanPhoneInput(input.customerPhone);
  if (!phone) throw customerPhoneError();
  const scheduledFor = input.scheduledFor instanceof Date ? input.scheduledFor : new Date(input.scheduledFor);
  if (Number.isNaN(scheduledFor.getTime())) throw new Error("Choose a valid date and time.");
  if (scheduledFor.getTime() <= now.getTime()) throw new Error("Choose a date and time in the future.");
  const offerRows = await db.select({ offer: sellerOffers, product: catalogueProducts })
    .from(sellerOffers)
    .innerJoin(catalogueProducts, eq(sellerOffers.productId, catalogueProducts.id))
    .where(and(eq(sellerOffers.id, input.sellerOfferId), eq(sellerOffers.storefrontId, storefrontId)))
    .limit(1);
  const offerRow = offerRows[0];
  if (!offerRow || !offerRow.offer.available || !offerRow.product.active) {
    throw new Error("That package is not available. Choose another package.");
  }
  const customerRows = await db.select().from(customers)
    .where(and(eq(customers.storefrontId, storefrontId), eq(customers.phone, phone)))
    .limit(1);
  if (customerRows[0]?.status === "BLACKLISTED") {
    throw new Error("This customer is blacklisted and cannot receive scheduled sales.");
  }
  const duplicate = await db.select().from(scheduledSales)
    .where(and(
      eq(scheduledSales.storefrontId, storefrontId),
      eq(scheduledSales.customerPhone, phone),
      eq(scheduledSales.sellerOfferId, input.sellerOfferId),
      eq(scheduledSales.scheduledFor, scheduledFor),
      eq(scheduledSales.status, "PENDING"),
    ))
    .limit(1);
  if (duplicate[0]) {
    throw new Error("A sale for this customer, package and time is already scheduled.");
  }
  const customerName = input.customerName?.trim() ? input.customerName.trim().slice(0, 120) : null;
  const notes = input.notes?.trim() ? input.notes.trim().slice(0, 500) : null;
  await ensureCustomerWithDb(db, storefrontId, phone, customerName, "order");
  const inserted = await db.insert(scheduledSales).values({
    storefrontId,
    customerPhone: phone,
    customerName,
    sellerOfferId: input.sellerOfferId,
    scheduledFor,
    notes,
    status: "PENDING",
    blockedReason: null,
    failureReason: null,
    executedOrderId: null,
    executedAt: null,
    lastCheckedAt: null,
  });
  const id = Number(inserted[0].insertId);
  try {
    await queueOutcomeSmsWithDb(db, storefrontId, "AUTO_SCHEDULED", `scheduled:${id}`, phone, {
      bundle: offerRow.product.name,
      amount: Number(offerRow.offer.priceKes),
      date: scheduledFor.toLocaleString("en-KE", { timeZone: "Africa/Nairobi" }),
    });
  } catch (error) {
    console.error("[auto-sms] auto-scheduled SMS queueing failed", error);
  }
  return {
    id,
    customerPhone: phone,
    customerName,
    offerId: input.sellerOfferId,
    offerName: offerRow.product.name,
    offerPriceKes: Number(offerRow.offer.priceKes),
    scheduledFor,
    notes,
    status: "PENDING",
    blockedReason: null,
    failureReason: null,
    executedOrderId: null,
    executedOrderPublicId: null,
    lastCheckedAt: null,
    createdAt: now,
  };
}

export async function createScheduledSale(
  userId: number,
  input: { customerPhone: string; customerName?: string | null; sellerOfferId: number; scheduledFor: string; notes?: string | null },
): Promise<ScheduledSaleListItem> {
  const access = await requireSellerStorefront(userId);
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return createScheduledSaleWithDb(db, access.storefront.id, input);
}

export async function listScheduledSalesWithDb(
  db: Database,
  storefrontId: number,
  tab: "pending" | "history",
): Promise<ScheduledSaleListItem[]> {
  const rows = await db.select().from(scheduledSales).where(eq(scheduledSales.storefrontId, storefrontId));
  const wanted = tab === "pending" ? ["PENDING"] : ["EXECUTED", "CANCELLED", "FAILED"];
  const filtered = rows.filter(row => wanted.includes(row.status));
  filtered.sort((a, b) => {
    const aTime = new Date(a.scheduledFor).getTime();
    const bTime = new Date(b.scheduledFor).getTime();
    return tab === "pending" ? aTime - bTime : bTime - aTime;
  });
  const offerIds = [...new Set(filtered.map(row => row.sellerOfferId))];
  const offerNames = new Map<number, { name: string | null; priceKes: number | null }>();
  for (const offerId of offerIds) {
    const offerRows = await db.select({ offer: sellerOffers, product: catalogueProducts })
      .from(sellerOffers)
      .innerJoin(catalogueProducts, eq(sellerOffers.productId, catalogueProducts.id))
      .where(and(eq(sellerOffers.id, offerId), eq(sellerOffers.storefrontId, storefrontId)))
      .limit(1);
    if (offerRows[0]) offerNames.set(offerId, { name: offerRows[0].product.name, priceKes: Number(offerRows[0].offer.priceKes) });
  }
  const orderPublicIds = new Map<number, string>();
  for (const row of filtered) {
    if (row.executedOrderId === null) continue;
    if (orderPublicIds.has(row.executedOrderId)) continue;
    const orderRows = await db.select().from(orders).where(eq(orders.id, row.executedOrderId)).limit(1);
    if (orderRows[0]) orderPublicIds.set(row.executedOrderId, orderRows[0].publicId);
  }
  return filtered.map(row => ({
    id: row.id,
    customerPhone: row.customerPhone,
    customerName: row.customerName,
    offerId: row.sellerOfferId,
    offerName: offerNames.get(row.sellerOfferId)?.name ?? null,
    offerPriceKes: offerNames.get(row.sellerOfferId)?.priceKes ?? null,
    scheduledFor: row.scheduledFor,
    notes: row.notes,
    status: row.status as ScheduledSaleStatus,
    blockedReason: row.blockedReason,
    failureReason: row.failureReason,
    executedOrderId: row.executedOrderId,
    executedOrderPublicId: row.executedOrderId !== null ? orderPublicIds.get(row.executedOrderId) ?? null : null,
    lastCheckedAt: row.lastCheckedAt,
    createdAt: row.createdAt,
  }));
}

export async function listScheduledSales(
  userId: number,
  input: { tab: "pending" | "history" },
): Promise<ScheduledSaleListItem[]> {
  const access = await requireSellerStorefront(userId);
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return listScheduledSalesWithDb(db, access.storefront.id, input.tab);
}

export async function cancelScheduledSale(userId: number, saleId: number): Promise<ScheduledSaleListItem> {
  const access = await requireSellerStorefront(userId);
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return cancelScheduledSaleWithDb(db, access.storefront.id, saleId);
}

export async function cancelScheduledSaleWithDb(db: Database, storefrontId: number, saleId: number): Promise<ScheduledSaleListItem> {
  const rows = await db.select().from(scheduledSales)
    .where(and(eq(scheduledSales.id, saleId), eq(scheduledSales.storefrontId, storefrontId)))
    .limit(1);
  const row = rows[0];
  if (!row) throw new Error("Scheduled sale not found.");
  if (row.status !== "PENDING") throw new Error("Only a pending sale can be cancelled.");
  await db.update(scheduledSales).set({ status: "CANCELLED" }).where(eq(scheduledSales.id, row.id));
  const history = await listScheduledSalesWithDb(db, storefrontId, "history");
  const updated = history.find(sale => sale.id === row.id);
  if (!updated) throw new Error("Scheduled sale not found.");
  return updated;
}

export type PromotionResult = {
  checked: number;
  promoted: number;
  blocked: number;
  failed: number;
  at: Date;
};

/**
 * Promote due PENDING scheduled sales. Called from the Phase 9 scheduler
 * heartbeat (server/_core/index.ts) and from seller.scheduler.promoteDue.
 * Each sale is handled independently: one failure never blocks the rest.
 */
export async function promoteDueScheduledSalesWithDb(
  db: Database,
  now = new Date(),
  deps: { initiatePayment?: (publicId: string) => Promise<{ status: string; message?: string }> } = {},
): Promise<PromotionResult> {
  const rows = await db.select().from(scheduledSales).where(eq(scheduledSales.status, "PENDING"));
  const due = rows
    .filter(row => new Date(row.scheduledFor).getTime() <= now.getTime())
    .sort((a, b) => new Date(a.scheduledFor).getTime() - new Date(b.scheduledFor).getTime())
    .slice(0, 20);
  const result: PromotionResult = { checked: due.length, promoted: 0, blocked: 0, failed: 0, at: now };
  for (const sale of due) {
    try {
      const customerRows = await db.select().from(customers)
        .where(and(eq(customers.storefrontId, sale.storefrontId), eq(customers.phone, sale.customerPhone)))
        .limit(1);
      if (customerRows[0]?.status === "BLACKLISTED") {
        await db.update(scheduledSales).set({ status: "FAILED", failureReason: "Customer is blacklisted.", lastCheckedAt: now }).where(eq(scheduledSales.id, sale.id));
        result.failed += 1;
        continue;
      }
      const offerRows = await db.select({ offer: sellerOffers, product: catalogueProducts })
        .from(sellerOffers)
        .innerJoin(catalogueProducts, eq(sellerOffers.productId, catalogueProducts.id))
        .where(and(eq(sellerOffers.id, sale.sellerOfferId), eq(sellerOffers.storefrontId, sale.storefrontId)))
        .limit(1);
      const offerRow = offerRows[0];
      if (!offerRow || !offerRow.offer.available || !offerRow.product.active) {
        await db.update(scheduledSales).set({ status: "FAILED", failureReason: "The package is no longer available.", lastCheckedAt: now }).where(eq(scheduledSales.id, sale.id));
        result.failed += 1;
        try {
          await queueOutcomeSmsWithDb(db, sale.storefrontId, "DISABLED", `scheduled:${sale.id}`, sale.customerPhone, {
            bundle: offerRow?.product.name ?? null,
          });
        } catch (error) {
          console.error("[auto-sms] disabled SMS queueing failed", error);
        }
        continue;
      }
      // Phase 17: automation paused means the sale waits, exactly like
      // the subscription gate — it is not failed, nothing is dialled,
      // and it promotes when the seller resumes automation.
      if (await isAutomationPausedEffectiveWithDb(db, sale.storefrontId)) {
        await db.update(scheduledSales).set({ blockedReason: "AUTOMATION_PAUSED", lastCheckedAt: now }).where(eq(scheduledSales.id, sale.id));
        result.blocked += 1;
        continue;
      }
      // Phase 12 gating: no USSD access means the sale waits, it is not failed and nothing is dialled.
      const access = await getUssdAccessForStorefrontWithDb(db, sale.storefrontId, now);
      if (!access.canUseUssd) {
        await db.update(scheduledSales).set({ blockedReason: "SUBSCRIPTION_REQUIRED", lastCheckedAt: now }).where(eq(scheduledSales.id, sale.id));
        result.blocked += 1;
        continue;
      }
      const priceKes = Number(offerRow.offer.priceKes);
      // Create the order in exactly the state a shop checkout reaches before
      // payment: AWAITING_PAYMENT with an INITIATED Daraja payment row.
      // Nothing is marked PAID here; that only happens on a verified callback.
      const publicId = `MB-${randomUUID().replace(/-/g, "").slice(0, 12).toUpperCase()}`;
      let orderId: number;
      try {
        const insertedOrder = await db.insert(orders).values({
          publicId,
          idempotencyKey: `scheduled-sale-${sale.id}`,
          userId: null,
          storefrontId: sale.storefrontId,
          payingPhone: sale.customerPhone,
          receivingPhone: sale.customerPhone,
          totalKes: priceKes,
          status: "AWAITING_PAYMENT",
          fulfillmentStatus: "NOT_STARTED",
        });
        orderId = Number(insertedOrder[0].insertId);
        await db.insert(orderItems).values({
          orderId,
          offerId: offerRow.offer.id,
          productNameSnapshot: offerRow.product.name,
          categorySnapshot: offerRow.product.category,
          valueSnapshot: offerRow.product.value,
          validitySnapshot: offerRow.product.validity,
          unitPriceKes: priceKes,
          quantity: 1,
        });
        await db.insert(paymentTransactions).values({
          orderId,
          provider: "daraja",
          state: "INITIATED",
          amountKes: priceKes,
        });
      } catch (error) {
        if (!isDuplicateKeyError(error)) throw error;
        const raced = await db.select().from(orders).where(eq(orders.idempotencyKey, `scheduled-sale-${sale.id}`)).limit(1);
        if (!raced[0]) throw error;
        orderId = raced[0].id;
      }
      const payment = deps.initiatePayment
        ? await deps.initiatePayment(publicId)
        : await initiateDarajaPayment(publicId);
      if (payment.status === "PENDING" || payment.status === "SUCCESS") {
        await db.update(scheduledSales).set({
          status: "EXECUTED",
          executedOrderId: orderId,
          executedAt: now,
          blockedReason: null,
          failureReason: null,
          lastCheckedAt: now,
        }).where(eq(scheduledSales.id, sale.id));
        result.promoted += 1;
      } else {
        await db.update(scheduledSales).set({
          status: "FAILED",
          failureReason: (payment.message ?? "Payment request could not be sent.").slice(0, 255),
          lastCheckedAt: now,
        }).where(eq(scheduledSales.id, sale.id));
        result.failed += 1;
      }
    } catch (error) {
      const message = error instanceof Error ? error.message.slice(0, 255) : "Promotion failed.";
      await db.update(scheduledSales).set({ status: "FAILED", failureReason: message, lastCheckedAt: now }).where(eq(scheduledSales.id, sale.id));
      result.failed += 1;
    }
  }
  return result;
}

export async function promoteDueScheduledSales(
  now = new Date(),
  deps: { initiatePayment?: (publicId: string) => Promise<{ status: string; message?: string }> } = {},
): Promise<PromotionResult> {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return promoteDueScheduledSalesWithDb(db, now, deps);
}


// ---------------------------------------------------------------------------
// Phase 14 — Bulk SMS (Bingwa Auto APK port).
//
// A campaign is one message queued for many customers. The server only
// queues recipients and records per-recipient outcomes; the actual send
// happens on the executor phone via Android SmsManager (see
// nextBulkSmsBatchWithDb / reportBulkSmsRecipientWithDb and
// android-executor BulkSmsSender). The executor polls
// GET /api/device/next-bulk-sms for the next batch (20 recipients) and
// reports each outcome to POST /api/device/bulk-sms-report.
//
// Deliberate decisions (see docs/phases/PHASE-14-BULK-SMS.md):
// - No server-side SMS provider. Africa's Talking keys are commented out
//   in .env.example and there are no credentials to verify, so the
//   executor phone — already sideloaded, like the USSD automation — sends.
// - No USSD token is debited for an SMS and no subscription is required
//   to send one. Tokens are 1 per USSD execution (Phase 12); SMS is
//   charged by the carrier, and the APK gates Quick Dial/automation on
//   a subscription, not Bulk SMS.
// - A BLACKLISTED customer is never a recipient. They are excluded at
//   creation and the exclusion is counted on the campaign, so the seller
//   can see it. AUTO_OFF customers are still sent to unless the seller
//   picks "Active Only" — AUTO_OFF pauses automation for a customer,
//   not messages from their seller.
// ---------------------------------------------------------------------------

export type BulkSmsRecipientFilter = "ALL" | "ACTIVE_ONLY" | "FILTERED" | "MANUAL";
export type BulkSmsSimSlot = "AUTO" | "SIM1" | "SIM2";
export type BulkSmsCampaignStatus = "DRAFT" | "QUEUED" | "RUNNING" | "COMPLETED" | "FAILED" | "CANCELLED";
export type BulkSmsRecipientStatus = "PENDING" | "SENT" | "FAILED" | "SKIPPED";

const BULK_SMS_FILTERS: BulkSmsRecipientFilter[] = ["ALL", "ACTIVE_ONLY", "FILTERED", "MANUAL"];
const BULK_SMS_SIM_SLOTS: BulkSmsSimSlot[] = ["AUTO", "SIM1", "SIM2"];

export type BulkSmsRecipientInput = { customerId: number | null; phone: string; name: string | null };

export type BulkSmsResolution = {
  recipients: BulkSmsRecipientInput[];
  totalCustomers: number;
  blacklistedExcluded: number;
  skippedInvalid: number;
};

export type BulkSmsCampaignListItem = {
  id: number;
  message: string;
  templateKey: string | null;
  recipientFilter: BulkSmsRecipientFilter;
  recipientCount: number;
  blacklistedExcluded: number;
  simSlot: BulkSmsSimSlot;
  status: BulkSmsCampaignStatus;
  sentCount: number;
  failedCount: number;
  pendingCount: number;
  createdAt: Date;
  updatedAt: Date;
};

export type BulkSmsRecipientItem = {
  id: number;
  customerId: number | null;
  phone: string;
  name: string | null;
  status: BulkSmsRecipientStatus;
  error: string | null;
  sentAt: Date | null;
};

export type BulkSmsCampaignDetail = BulkSmsCampaignListItem & { recipients: BulkSmsRecipientItem[] };

export type BulkSmsBatch = {
  campaign: { id: number; message: string; simSlot: BulkSmsSimSlot } | null;
  recipients: { id: number; phone: string }[];
};

export type BulkSmsCreateInput = {
  message: string;
  templateKey?: string | null;
  recipientFilter: BulkSmsRecipientFilter;
  search?: string;
  status?: CustomerStatus | "ALL";
  manualCustomerIds?: number[];
  manualPhones?: string[];
  simSlot: BulkSmsSimSlot;
};

/** Resolve a recipient filter to a deduped recipient list. Never includes a BLACKLISTED customer. */
export async function resolveBulkSmsRecipientsWithDb(
  db: Database,
  storefrontId: number,
  input: {
    recipientFilter: BulkSmsRecipientFilter;
    search?: string;
    status?: CustomerStatus | "ALL";
    manualCustomerIds?: number[];
    manualPhones?: string[];
  },
): Promise<BulkSmsResolution> {
  if (!BULK_SMS_FILTERS.includes(input.recipientFilter)) throw new Error("Invalid recipient filter.");
  const rows = await db.select().from(customers).where(eq(customers.storefrontId, storefrontId));
  const byId = new Map<number, (typeof rows)[number]>();
  const byPhone = new Map<string, (typeof rows)[number]>();
  for (const row of rows) {
    byId.set(row.id, row);
    byPhone.set(row.phone, row);
  }
  const blacklisted = rows.filter(row => row.status === "BLACKLISTED");
  const recipients: BulkSmsRecipientInput[] = [];
  const seenPhones = new Set<string>();
  const excludedPhones = new Set<string>();
  let blacklistedExcluded = 0;
  let skippedInvalid = 0;
  // Skip a blacklisted customer, counting their phone once.
  const noteBlacklisted = (phone: string) => {
    if (!excludedPhones.has(phone)) {
      excludedPhones.add(phone);
      blacklistedExcluded += 1;
    }
  };
  const add = (row: { id: number; phone: string; name: string | null; status: CustomerStatus }) => {
    if (row.status === "BLACKLISTED") {
      noteBlacklisted(row.phone);
      return;
    }
    if (seenPhones.has(row.phone)) return;
    seenPhones.add(row.phone);
    recipients.push({ customerId: row.id, phone: row.phone, name: row.name });
  };
  if (input.recipientFilter === "ALL") {
    for (const row of rows) add(row);
  } else if (input.recipientFilter === "ACTIVE_ONLY") {
    // Every blacklisted customer is excluded, even though only ACTIVE
    // rows are added — count them from the full customer list.
    for (const row of blacklisted) noteBlacklisted(row.phone);
    for (const row of rows) if (row.status === "ACTIVE") add(row);
  } else if (input.recipientFilter === "FILTERED") {
    const { customers: filtered } = await listCustomersWithDb(db, storefrontId, {
      search: input.search,
      status: input.status ?? "ALL",
    });
    for (const row of filtered) add(row);
  } else {
    for (const customerId of input.manualCustomerIds ?? []) {
      const row = byId.get(customerId);
      if (row) add(row);
    }
    for (const rawPhone of input.manualPhones ?? []) {
      const phone = normalizeKenyanPhoneInput(rawPhone);
      if (!phone) {
        skippedInvalid += 1;
        continue;
      }
      const row = byPhone.get(phone);
      if (row) {
        add(row);
        continue;
      }
      if (seenPhones.has(phone)) continue;
      seenPhones.add(phone);
      recipients.push({ customerId: null, phone, name: null });
    }
  }
  if (recipients.length > MAX_BULK_SMS_RECIPIENTS) {
    throw new Error(`Too many recipients: ${recipients.length.toLocaleString()} (maximum ${MAX_BULK_SMS_RECIPIENTS.toLocaleString()} per campaign). Narrow the filter or split the send.`);
  }
  return { recipients, totalCustomers: rows.length, blacklistedExcluded, skippedInvalid };
}

/** Preview what a filter resolves to, without creating a campaign. */
export async function previewBulkSmsRecipientsWithDb(
  db: Database,
  storefrontId: number,
  input: {
    recipientFilter: BulkSmsRecipientFilter;
    search?: string;
    status?: CustomerStatus | "ALL";
    manualCustomerIds?: number[];
    manualPhones?: string[];
  },
): Promise<BulkSmsResolution & { sample: BulkSmsRecipientInput[] }> {
  const resolved = await resolveBulkSmsRecipientsWithDb(db, storefrontId, input);
  return { ...resolved, sample: resolved.recipients.slice(0, 5) };
}

export async function previewBulkSmsRecipients(
  userId: number,
  input: {
    recipientFilter: BulkSmsRecipientFilter;
    search?: string;
    status?: CustomerStatus | "ALL";
    manualCustomerIds?: number[];
    manualPhones?: string[];
  },
): Promise<BulkSmsResolution & { sample: BulkSmsRecipientInput[] }> {
  const access = await requireSellerStorefront(userId);
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return previewBulkSmsRecipientsWithDb(db, access.storefront.id, input);
}

function toBulkSmsCampaignListItem(
  row: typeof bulkSmsCampaigns.$inferSelect,
  pendingCount: number,
): BulkSmsCampaignListItem {
  return {
    id: row.id,
    message: row.message,
    templateKey: row.templateKey,
    recipientFilter: row.recipientFilter as BulkSmsRecipientFilter,
    recipientCount: row.recipientCount,
    blacklistedExcluded: row.blacklistedExcluded,
    simSlot: row.simSlot as BulkSmsSimSlot,
    status: row.status as BulkSmsCampaignStatus,
    sentCount: row.sentCount,
    failedCount: row.failedCount,
    pendingCount,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export async function getBulkSmsCampaignWithDb(
  db: Database,
  storefrontId: number,
  campaignId: number,
): Promise<BulkSmsCampaignDetail> {
  const rows = await db.select().from(bulkSmsCampaigns)
    .where(and(eq(bulkSmsCampaigns.id, campaignId), eq(bulkSmsCampaigns.storefrontId, storefrontId)))
    .limit(1);
  const campaign = rows[0];
  if (!campaign) throw new Error("Bulk SMS campaign not found.");
  const recipientRows = await db.select().from(bulkSmsRecipients).where(eq(bulkSmsRecipients.campaignId, campaign.id));
  recipientRows.sort((a, b) => a.id - b.id);
  const customerRows = await db.select().from(customers).where(eq(customers.storefrontId, storefrontId));
  const names = new Map(customerRows.map(row => [row.id, row.name] as const));
  const pendingCount = recipientRows.filter(row => row.status === "PENDING").length;
  return {
    ...toBulkSmsCampaignListItem(campaign, pendingCount),
    recipients: recipientRows.map(row => ({
      id: row.id,
      customerId: row.customerId,
      phone: row.phone,
      name: row.customerId !== null ? names.get(row.customerId) ?? null : null,
      status: row.status as BulkSmsRecipientStatus,
      error: row.error,
      sentAt: row.sentAt,
    })),
  };
}

export async function createBulkSmsCampaignWithDb(
  db: Database,
  storefrontId: number,
  input: BulkSmsCreateInput,
): Promise<BulkSmsCampaignDetail> {
  const checked = validateBulkSmsMessage(input.message);
  if (!checked.ok) throw new Error(checked.error);
  if (input.templateKey && !smsTemplateByKey(input.templateKey)) throw new Error("Unknown SMS template.");
  if (!BULK_SMS_SIM_SLOTS.includes(input.simSlot)) throw new Error("Invalid SIM choice.");
  const resolved = await resolveBulkSmsRecipientsWithDb(db, storefrontId, input);
  if (resolved.recipients.length === 0) {
    throw new Error(
      resolved.blacklistedExcluded > 0
        ? `No recipients: every matching customer is blacklisted (${resolved.blacklistedExcluded} excluded).`
        : "No recipients match this filter. Pick a different filter or add customers first.",
    );
  }
  const inserted = await db.insert(bulkSmsCampaigns).values({
    storefrontId,
    message: checked.message,
    templateKey: input.templateKey ?? null,
    recipientFilter: input.recipientFilter,
    recipientCount: resolved.recipients.length,
    blacklistedExcluded: resolved.blacklistedExcluded,
    simSlot: input.simSlot,
    status: "QUEUED",
    sentCount: 0,
    failedCount: 0,
  });
  const campaignId = Number(inserted[0].insertId);
  await db.insert(bulkSmsRecipients).values(
    resolved.recipients.map(recipient => ({
      campaignId,
      customerId: recipient.customerId,
      phone: recipient.phone,
      status: "PENDING" as const,
    })),
  );
  return getBulkSmsCampaignWithDb(db, storefrontId, campaignId);
}

export async function createBulkSmsCampaign(userId: number, input: BulkSmsCreateInput): Promise<BulkSmsCampaignDetail> {
  const access = await requireSellerStorefront(userId);
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return createBulkSmsCampaignWithDb(db, access.storefront.id, input);
}

export async function listBulkSmsCampaignsWithDb(db: Database, storefrontId: number): Promise<BulkSmsCampaignListItem[]> {
  const rows = await db.select().from(bulkSmsCampaigns).where(eq(bulkSmsCampaigns.storefrontId, storefrontId));
  rows.sort((a, b) => b.id - a.id);
  const recipientRows = rows.length === 0 ? [] : await db.select().from(bulkSmsRecipients)
    .where(inArray(bulkSmsRecipients.campaignId, rows.map(row => row.id)));
  const pendingByCampaign = new Map<number, number>();
  for (const row of recipientRows) {
    if (row.status === "PENDING") pendingByCampaign.set(row.campaignId, (pendingByCampaign.get(row.campaignId) ?? 0) + 1);
  }
  return rows.map(row => toBulkSmsCampaignListItem(row, pendingByCampaign.get(row.id) ?? 0));
}

export async function listBulkSmsCampaigns(userId: number): Promise<BulkSmsCampaignListItem[]> {
  const access = await requireSellerStorefront(userId);
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return listBulkSmsCampaignsWithDb(db, access.storefront.id);
}

export async function getBulkSmsCampaign(userId: number, campaignId: number): Promise<BulkSmsCampaignDetail> {
  const access = await requireSellerStorefront(userId);
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return getBulkSmsCampaignWithDb(db, access.storefront.id, campaignId);
}

export async function cancelBulkSmsCampaignWithDb(
  db: Database,
  storefrontId: number,
  campaignId: number,
): Promise<BulkSmsCampaignDetail> {
  const rows = await db.select().from(bulkSmsCampaigns)
    .where(and(eq(bulkSmsCampaigns.id, campaignId), eq(bulkSmsCampaigns.storefrontId, storefrontId)))
    .limit(1);
  const campaign = rows[0];
  if (!campaign) throw new Error("Bulk SMS campaign not found.");
  if (campaign.status === "COMPLETED" || campaign.status === "CANCELLED") {
    throw new Error(`Campaign is already ${campaign.status.toLowerCase()}.`);
  }
  await db.update(bulkSmsCampaigns).set({ status: "CANCELLED" }).where(eq(bulkSmsCampaigns.id, campaign.id));
  await db.update(bulkSmsRecipients).set({ status: "SKIPPED" })
    .where(and(eq(bulkSmsRecipients.campaignId, campaign.id), eq(bulkSmsRecipients.status, "PENDING")));
  return getBulkSmsCampaignWithDb(db, storefrontId, campaign.id);
}

export async function cancelBulkSmsCampaign(userId: number, campaignId: number): Promise<BulkSmsCampaignDetail> {
  const access = await requireSellerStorefront(userId);
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return cancelBulkSmsCampaignWithDb(db, access.storefront.id, campaignId);
}

/**
 * The executor's work queue: the next batch (at most BULK_SMS_BATCH_SIZE
 * recipients) of the oldest QUEUED/RUNNING campaign. A QUEUED campaign
 * becomes RUNNING when its first batch is handed out. When a RUNNING
 * campaign has no PENDING recipients left it becomes COMPLETED here, so
 * a campaign whose last report arrived just before the final check still
 * closes. Returns an empty batch when nothing is queued.
 */
export async function nextBulkSmsBatchWithDb(
  db: Database,
  storefrontId: number,
  limit = BULK_SMS_BATCH_SIZE,
): Promise<BulkSmsBatch> {
  // Phase 17: automation paused from the Profile page means no batch —
  // the campaign stays QUEUED/RUNNING and resumes when the seller does.
  if (await isAutomationPausedEffectiveWithDb(db, storefrontId)) return { campaign: null, recipients: [] };
  const campaigns = await db.select().from(bulkSmsCampaigns)
    .where(and(eq(bulkSmsCampaigns.storefrontId, storefrontId), inArray(bulkSmsCampaigns.status, ["QUEUED", "RUNNING"])));
  campaigns.sort((a, b) => a.id - b.id);
  const campaign = campaigns[0];
  if (!campaign) return { campaign: null, recipients: [] };
  const pending = await db.select().from(bulkSmsRecipients)
    .where(and(eq(bulkSmsRecipients.campaignId, campaign.id), eq(bulkSmsRecipients.status, "PENDING")))
    .limit(limit);
  if (pending.length === 0) {
    if (campaign.status === "RUNNING") {
      await db.update(bulkSmsCampaigns).set({ status: "COMPLETED" }).where(eq(bulkSmsCampaigns.id, campaign.id));
    } else {
      // A QUEUED campaign with no recipients (e.g. cancelled recipients
      // were all skipped before sending started) closes the same way.
      await db.update(bulkSmsCampaigns).set({ status: "COMPLETED" }).where(eq(bulkSmsCampaigns.id, campaign.id));
    }
    return { campaign: null, recipients: [] };
  }
  if (campaign.status === "QUEUED") {
    await db.update(bulkSmsCampaigns).set({ status: "RUNNING" }).where(eq(bulkSmsCampaigns.id, campaign.id));
  }
  return {
    campaign: { id: campaign.id, message: campaign.message, simSlot: campaign.simSlot as BulkSmsSimSlot },
    recipients: pending.map(row => ({ id: row.id, phone: row.phone })),
  };
}

async function storefrontIdForDeviceLink(db: Database, deviceLinkId: number): Promise<number> {
  const rows = await db.select().from(deviceLinks).where(eq(deviceLinks.id, deviceLinkId)).limit(1);
  if (!rows[0]) throw new Error("Device link was not found.");
  return rows[0].storefrontId;
}

export async function nextBulkSmsBatch(deviceLinkId: number, limit = BULK_SMS_BATCH_SIZE): Promise<BulkSmsBatch> {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const storefrontId = await storefrontIdForDeviceLink(db, deviceLinkId);
  return nextBulkSmsBatchWithDb(db, storefrontId, limit);
}

/**
 * Record one recipient outcome from the executor. Idempotent: reporting
 * the same phone twice returns the existing outcome and never double
 * counts — the executor retries a report when its network drops, so a
 * duplicate report is expected, not an error. "SENT" means the message
 * was handed to the carrier on the phone (SmsManager accepted it), not
 * that the customer received it; delivery receipts are not collected.
 */
export async function reportBulkSmsRecipientWithDb(
  db: Database,
  storefrontId: number,
  input: { campaignId: number; phone: string; status: "SENT" | "FAILED"; error?: string | null },
  now = new Date(),
): Promise<{ campaign: BulkSmsCampaignDetail; recipient: BulkSmsRecipientItem; duplicate: boolean }> {
  const phone = normalizeKenyanPhoneInput(input.phone);
  if (!phone) throw new Error("Enter a valid Kenyan mobile number (e.g. 0712345678).");
  if (input.status !== "SENT" && input.status !== "FAILED") throw new Error("Invalid SMS outcome.");
  const campaignRows = await db.select().from(bulkSmsCampaigns)
    .where(and(eq(bulkSmsCampaigns.id, input.campaignId), eq(bulkSmsCampaigns.storefrontId, storefrontId)))
    .limit(1);
  const campaign = campaignRows[0];
  if (!campaign) throw new Error("Bulk SMS campaign not found.");
  const recipientRows = await db.select().from(bulkSmsRecipients)
    .where(and(eq(bulkSmsRecipients.campaignId, campaign.id), eq(bulkSmsRecipients.phone, phone)))
    .limit(1);
  const recipient = recipientRows[0];
  if (!recipient) throw new Error("Recipient not found for this campaign.");
  const detail = await getBulkSmsCampaignWithDb(db, storefrontId, campaign.id);
  const current = detail.recipients.find(row => row.id === recipient.id);
  if (!current) throw new Error("Recipient not found for this campaign.");
  if (recipient.status !== "PENDING") return { campaign: detail, recipient: current, duplicate: true };
  await db.update(bulkSmsRecipients).set({
    status: input.status,
    error: input.status === "FAILED" ? (input.error?.trim().slice(0, 255) || "Send failed.") : null,
    sentAt: input.status === "SENT" ? now : null,
  }).where(eq(bulkSmsRecipients.id, recipient.id));
  const sentCount = Number(campaign.sentCount ?? 0) + (input.status === "SENT" ? 1 : 0);
  const failedCount = Number(campaign.failedCount ?? 0) + (input.status === "FAILED" ? 1 : 0);
  await db.update(bulkSmsCampaigns).set({ sentCount, failedCount }).where(eq(bulkSmsCampaigns.id, campaign.id));
  const remaining = await db.select().from(bulkSmsRecipients)
    .where(and(eq(bulkSmsRecipients.campaignId, campaign.id), eq(bulkSmsRecipients.status, "PENDING")))
    .limit(1);
  if (remaining.length === 0 && (campaign.status === "RUNNING" || campaign.status === "QUEUED")) {
    await db.update(bulkSmsCampaigns).set({ status: "COMPLETED" }).where(eq(bulkSmsCampaigns.id, campaign.id));
  }
  return { campaign: await getBulkSmsCampaignWithDb(db, storefrontId, campaign.id), recipient: { ...current, status: input.status, error: input.status === "FAILED" ? (input.error?.trim().slice(0, 255) || "Send failed.") : null, sentAt: input.status === "SENT" ? now : null }, duplicate: false };
}

export async function reportBulkSmsRecipient(
  deviceLinkId: number,
  input: { campaignId: number; phone: string; status: "SENT" | "FAILED"; error?: string | null },
): Promise<{ campaign: BulkSmsCampaignDetail; recipient: BulkSmsRecipientItem; duplicate: boolean }> {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const storefrontId = await storefrontIdForDeviceLink(db, deviceLinkId);
  return reportBulkSmsRecipientWithDb(db, storefrontId, input);
}

export async function updateSellerStorefront(userId: number, input: { name: string; supportPhone: string; contactEmail?: string; tillNumber?: string; c2bShortcode?: string; organization?: string; status: "draft" | "open" | "paused" }) {
  const access = await requireSellerStorefront(userId);
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const patch: Partial<typeof storefronts.$inferInsert> = {
    name: input.name,
    supportPhone: normalizeKenyanPhone(input.supportPhone),
    tillNumber: input.tillNumber?.trim() || null,
    c2bShortcode: input.c2bShortcode?.trim() || null,
    status: input.status,
  };
  // Omitted email (till-only saves) must not clear an existing contact address.
  if (input.contactEmail !== undefined) patch.contactEmail = input.contactEmail.trim() || null;
  // Phase 49 — organisation name for the OFFERS reply header. Omitted
  // (till-only saves) must not clear it; empty clears it.
  if (input.organization !== undefined) patch.organization = input.organization.trim().slice(0, 160) || null;
  await db.update(storefronts).set(patch).where(eq(storefronts.id, access.storefront.id));
  return db.select().from(storefronts).where(eq(storefronts.id, access.storefront.id)).limit(1).then(rows => rows[0]);
}

export async function listSellerStorefrontCards(userId: number) {
  const access = await requireSellerStorefront(userId);
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return db.select().from(storefrontCards).where(eq(storefrontCards.storefrontId, access.storefront.id)).orderBy(storefrontCards.category);
}

export async function upsertSellerStorefrontCard(userId: number, input: { category: string; title: string; description?: string | null; active: boolean }) {
  const access = await requireSellerStorefront(userId);
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  await db.insert(storefrontCards).values({ storefrontId: access.storefront.id, category: input.category, title: input.title, description: input.description || null, active: input.active }).onDuplicateKeyUpdate({ set: { title: input.title, description: input.description || null, active: input.active } });
  return db.select().from(storefrontCards).where(and(eq(storefrontCards.storefrontId, access.storefront.id), eq(storefrontCards.category, input.category))).limit(1).then(rows => rows[0]);
}

export async function getSellerOperationsSummary(userId: number) {
  const access = await requireSellerStorefront(userId);
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const [orderCount, paymentCount, recentOrders, recentPayments] = await Promise.all([
    db.select({ count: count() }).from(orders).where(eq(orders.storefrontId, access.storefront.id)),
    db.select({ count: count() }).from(paymentTransactions).innerJoin(orders, eq(paymentTransactions.orderId, orders.id)).where(eq(orders.storefrontId, access.storefront.id)),
    db.select().from(orders).where(eq(orders.storefrontId, access.storefront.id)).orderBy(desc(orders.createdAt)).limit(8),
    db.select({ payment: paymentTransactions, order: orders }).from(paymentTransactions).innerJoin(orders, eq(paymentTransactions.orderId, orders.id)).where(eq(orders.storefrontId, access.storefront.id)).orderBy(desc(paymentTransactions.createdAt)).limit(8),
  ]);
  return {
    storefront: access.storefront,
    orderCount: Number(orderCount[0]?.count ?? 0),
    paymentCount: Number(paymentCount[0]?.count ?? 0),
    recentOrders,
    recentPayments,
    fulfilmentNote: "Fulfilment provider operations are deferred to the fulfilment phase.",
  };
}

export async function reviewSellerApplication(input: {
  applicationId: number;
  reviewedByUserId: number;
  decision: "approved" | "rejected" | "suspended";
}) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");

  return db.transaction(async tx => {
    const applicationRows = await tx.select().from(sellerApplications).where(eq(sellerApplications.id, input.applicationId)).limit(1);
    const application = applicationRows[0];
    if (!application) throw new Error("Seller application not found.");

    if (!canReviewSellerApplication(application.status, input.decision)) {
      throw new Error(`Cannot change a ${application.status} application to ${input.decision}.`);
    }

    const applicantRows = await tx.select().from(users).where(eq(users.id, application.userId)).limit(1);
    const applicant = applicantRows[0];
    if (!applicant) throw new Error("Seller applicant account not found.");

    await tx.update(sellerApplications).set({
      status: input.decision,
      reviewedByUserId: input.reviewedByUserId,
      reviewedAt: new Date(),
    }).where(eq(sellerApplications.id, input.applicationId));

    if (input.decision === "approved") {
      const existingStorefront = await tx.select().from(storefronts).where(eq(storefronts.ownerUserId, application.userId)).limit(1);
      let storefrontId = existingStorefront[0]?.id;
      if (!storefrontId) {
        const slugOwner = await tx.select().from(storefronts).where(eq(storefronts.slug, application.requestedSlug)).limit(1);
        if (slugOwner[0] && slugOwner[0].ownerUserId !== application.userId) {
          throw new Error("The requested storefront slug is already owned by another seller.");
        }
        const insertResult = await tx.insert(storefronts).values({
          ownerUserId: application.userId,
          slug: application.requestedSlug,
          name: application.storeName,
          supportPhone: application.supportPhone,
          status: "draft",
        });
        storefrontId = Number(insertResult[0].insertId);
      } else if (existingStorefront[0].slug === application.requestedSlug) {
        const storefront = existingStorefront[0];
        await tx.update(storefronts).set({
          name: application.storeName,
          supportPhone: application.supportPhone,
        }).where(eq(storefronts.id, storefront.id));
      }
      // If the applicant already owns a shop under another slug, approving
      // a later/rejected application keeps that existing shop instead of
      // failing or silently renaming it.
      await tx.insert(sellerMemberships).values({
        userId: application.userId,
        storefrontId,
        membershipRole: "owner",
        status: "active",
      }).onDuplicateKeyUpdate({ set: { status: "active", membershipRole: "owner" } });
      if (applicant.role !== "admin") {
        await tx.update(users).set({ role: "seller" }).where(eq(users.id, application.userId));
      }
    }

    if (input.decision === "suspended") {
      await tx.update(sellerMemberships).set({ status: "suspended" }).where(eq(sellerMemberships.userId, application.userId));
    }

    return application;
  });
}

export const DEVICE_USSD_PROVIDER = "device-ussd";
const C2B_MATCH_WINDOW_MINUTES = 30;

function affectedRowCount(result: unknown): number {
  return Number((result as any)?.[0]?.affectedRows ?? (result as any)?.affectedRows ?? 0);
}

function hashDeviceToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export async function applyDarajaC2bCallback(callback: DarajaC2bCallback) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return applyDarajaC2bCallbackWithDb(db, callback);
}

export async function applyDarajaC2bCallbackWithDb(db: Database, callback: DarajaC2bCallback) {
  const existing = await db.select().from(c2bCallbacks).where(eq(c2bCallbacks.transId, callback.transId)).limit(1);
  if (existing[0]) return { status: "DUPLICATE" as const, acknowledged: true };
  let msisdn: string;
  try { msisdn = normalizeKenyanPhone(callback.msisdn); } catch { msisdn = callback.msisdn; }
  const sellerRows = await db.select().from(storefronts).where(eq(storefronts.c2bShortcode, callback.businessShortCode)).limit(1);
  let matchState: "MATCHED" | "UNMATCHED" | "AMBIGUOUS" | "IGNORED" = "UNMATCHED";
  let matchedOrderId: number | null = null;
  if (!sellerRows[0]) {
    matchState = "IGNORED";
  } else if (!(await getSellerSettingsForStorefrontWithDb(db, sellerRows[0].id)).processPaybillSales) {
    // Phase 16 — the seller switched off "Process Paybill Sales" in
    // Advanced Setup. The payment is still recorded, but it is never
    // matched to an order and never marks anything PAID. Turning this
    // off stops till payments from completing orders; the UI says so.
    matchState = "IGNORED";
  } else {
    const cutoff = new Date(Date.now() - C2B_MATCH_WINDOW_MINUTES * 60_000);
    const candidates = await db.select().from(orders).where(and(
      eq(orders.storefrontId, sellerRows[0].id),
      eq(orders.status, "AWAITING_PAYMENT"),
      eq(orders.totalKes, callback.transAmount),
      eq(orders.payingPhone, msisdn),
      gte(orders.createdAt, cutoff),
    )).orderBy(desc(orders.createdAt)).limit(5);
    if (candidates.length === 1) {
      matchState = "MATCHED";
      matchedOrderId = candidates[0].id;
    } else if (candidates.length > 1) {
      matchState = "AMBIGUOUS";
    }
  }
  try {
    await db.insert(c2bCallbacks).values({
      transId: callback.transId,
      transTime: callback.transTime,
      transAmount: callback.transAmount,
      businessShortCode: callback.businessShortCode,
      billRefNumber: callback.billRefNumber,
      invoiceNumber: callback.invoiceNumber,
      msisdn,
      rawPayload: callback.raw,
      matchState,
      matchedOrderId,
    });
  } catch (error) {
    if (!isDuplicateKeyError(error)) throw error;
    return { status: "DUPLICATE" as const, acknowledged: true };
  }
  // Phase 47 — a till payment that matched no waiting order (amount
  // matches no package) or was ignored because till processing is off:
  // tell the payer, once per transaction, if the seller enabled it.
  if (sellerRows[0] && (matchState === "UNMATCHED" || matchState === "IGNORED")) {
    try {
      await queueOutcomeSmsWithDb(
        db, sellerRows[0].id,
        matchState === "UNMATCHED" ? "UNAVAILABLE" : "DISABLED",
        `c2b:${callback.transId}`, msisdn,
        { amount: callback.transAmount },
      );
    } catch (error) {
      console.error("[auto-sms] outcome SMS queueing failed after till payment", error);
    }
  }
  if (matchState === "MATCHED" && matchedOrderId) {
    const paymentRows = await db.select().from(paymentTransactions).where(eq(paymentTransactions.orderId, matchedOrderId)).orderBy(desc(paymentTransactions.createdAt)).limit(1);
    await db.transaction(async tx => {
      if (paymentRows[0]) {
        await tx.update(paymentTransactions).set({
          state: "SUCCESS",
          providerReference: callback.transId,
          resultDescription: "Matched verified M-Pesa till payment.",
          callbackReceivedAt: new Date(),
        }).where(eq(paymentTransactions.id, paymentRows[0].id));
      }
      await tx.update(orders).set({ status: "PAID" }).where(eq(orders.id, matchedOrderId));
    });
    try { await queueDeviceFulfilmentForOrderWithDb(db, matchedOrderId); } catch (error) { console.error("[Fulfilment] Device queueing after C2B match failed:", error instanceof Error ? error.message : error); }
    // Phase 13: a matched C2B payment is a completed purchase for the customer.
    // Customer numbers are always saved automatically. Phase 29: no
    // confirmation SMS here — a verified payment is not a delivery; it
    // is sent only when the executor later reports DELIVERED.
    const matchedOrderRows = await db.select().from(orders).where(eq(orders.id, matchedOrderId)).limit(1);
    const matchedOrder = matchedOrderRows[0];
    if (matchedOrder && matchedOrder.storefrontId !== null) {
      try {
        const settings = await getSellerSettingsForStorefrontWithDb(db, matchedOrder.storefrontId);
        await recordCustomerPurchaseWithDb(db, matchedOrder.storefrontId, matchedOrder.receivingPhone, matchedOrder.totalKes, new Date(), {
          autoSave: true,
          welcomeSms: settings.welcomeSms,
          welcomeSmsText: settings.welcomeSmsText,
        });
      } catch (error) { console.error("[customers] record purchase after C2B match failed", error); }
    }
  }
  return { status: matchState, acknowledged: true, orderId: matchedOrderId };
}

export async function queueDeviceFulfilmentForOrder(orderId: number) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return queueDeviceFulfilmentForOrderWithDb(db, orderId);
}

export async function queueDeviceFulfilmentForOrderWithDb(db: Database, orderId: number) {
  const orderRows = await db.select().from(orders).where(eq(orders.id, orderId)).limit(1);
  const order = orderRows[0];
  if (!order) throw new Error("Order not found.");
  if (order.status !== "PAID") throw new Error("Device fulfilment requires a verified paid order.");
  if (order.storefrontId == null) throw new Error("Order has no owning storefront.");
  const openAttempt = await db.select().from(fulfillmentAttempts)
    .where(and(eq(fulfillmentAttempts.orderId, orderId), eq(fulfillmentAttempts.provider, DEVICE_USSD_PROVIDER)))
    .orderBy(desc(fulfillmentAttempts.id)).limit(1);
  if (openAttempt[0] && (openAttempt[0].status === "PENDING" || openAttempt[0].status === "PROCESSING")) {
    return { queued: false, reused: true, attemptKey: openAttempt[0].attemptKey };
  }
  const itemRows = await db.select().from(orderItems).where(eq(orderItems.orderId, orderId)).limit(1);
  const item = itemRows[0];
  if (!item?.offerId) throw new Error("Order item snapshot has no offer.");
  const offerRows = await db.select().from(sellerOffers).where(eq(sellerOffers.id, item.offerId)).limit(1);
  const offer = offerRows[0];
  if (!offer?.ussdCode) {
    // Phase 29 — the failed marker uses the next attempt number, not a
    // hardcoded -1: a retry after an earlier attempt would otherwise
    // collide with the first attempt's unique key.
    const failedAttemptKey = `device-${orderId}-${(openAttempt[0] ? Number(openAttempt[0].attemptKey.split("-").pop()) || 1 : 0) + 1}`;
    await db.transaction(async tx => {
      await tx.insert(fulfillmentAttempts).values({
        orderId,
        storefrontId: order.storefrontId!,
        attemptKey: failedAttemptKey,
        provider: DEVICE_USSD_PROVIDER,
        status: "FAILED",
        errorCode: "NO_USSD_CODE",
        errorMessage: "This plan has no USSD fulfilment code configured.",
      });
      await tx.update(orders).set({ status: "MANUAL_REVIEW", fulfillmentStatus: "FAILED" }).where(eq(orders.id, orderId));
    });
    return { queued: false, reused: false, reason: "NO_USSD_CODE" as const };
  }
  const attemptCount = openAttempt[0] ? Number(openAttempt[0].attemptKey.split("-").pop()) || 1 : 0;
  const attemptKey = `device-${orderId}-${attemptCount + 1}`;
  await db.transaction(async tx => {
    await tx.insert(fulfillmentAttempts).values({
      orderId,
      storefrontId: order.storefrontId!,
      attemptKey,
      provider: DEVICE_USSD_PROVIDER,
      status: "PENDING",
    });
    await tx.update(orders).set({ status: "FULFILLMENT_QUEUED", fulfillmentStatus: "QUEUED" }).where(eq(orders.id, orderId));
  });
  return { queued: true, reused: false, attemptKey };
}

export type DeviceJob = {
  attemptKey: string;
  orderReference: string;
  planName: string;
  category: string;
  value: string;
  validity: string;
  receivingPhone: string;
  ussdCode: string;
  executeSim: "SIM1" | "SIM2";
  notificationSim: "SIM1" | "SIM2";
  paymentMode: "TILL_SIM" | "ALL";
  retryNumber: number;
  /** Phase 52 — effective points flag after the "For all plans" override. */
  pointsEnabled: boolean;
};

export async function authenticateDeviceToken(token: string) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const hash = hashDeviceToken(token);
  const rows = await db.select({ link: deviceLinks, storefront: storefronts })
    .from(deviceLinks)
    .innerJoin(storefronts, eq(deviceLinks.storefrontId, storefronts.id))
    .where(and(eq(deviceLinks.tokenHash, hash), eq(deviceLinks.status, "active")))
    .limit(1);
  if (!rows[0]) return null;
  await db.update(deviceLinks).set({ lastSeenAt: new Date() }).where(eq(deviceLinks.id, rows[0].link.id));
  return rows[0];
}

export async function claimNextDeviceJobWithDb(db: Database, deviceLinkId: number): Promise<{ job: DeviceJob | null; blockedReason: "SUBSCRIPTION_REQUIRED" | "AUTOMATION_PAUSED" | null; ussdAccess: UssdAccess }> {
  const linkRows = await db.select().from(deviceLinks).where(and(eq(deviceLinks.id, deviceLinkId), eq(deviceLinks.status, "active"))).limit(1);
  const link = linkRows[0];
  if (!link) throw new Error("Device link is not active.");
  // Phase 17: automation paused from the Profile page means no job at
  // all — the executor must not dial while the seller has paused it.
  // Checked before the subscription gate so a paused shop stays paused
  // even with an active plan; the caller surfaces AUTOMATION_PAUSED.
  // Phase 18 — the pause is only effective while Remote Control is on:
  // with it off, the website cannot pause the phone.
  if (await isAutomationPausedEffectiveWithDb(db, link.storefrontId)) {
    const ussdAccess = await getUssdAccessForStorefrontWithDb(db, link.storefrontId);
    return { job: null, blockedReason: "AUTOMATION_PAUSED", ussdAccess };
  }
  // Phase 12: no active subscription and no tokens means no job at all —
  // the executor must not dial a USSD it cannot pay for. The caller
  // surfaces blockedReason (SUBSCRIPTION_REQUIRED) instead of a job.
  const ussdAccess = await getUssdAccessForStorefrontWithDb(db, link.storefrontId);
  if (!ussdAccess.canUseUssd) return { job: null, blockedReason: "SUBSCRIPTION_REQUIRED", ussdAccess };
  return db.transaction(async tx => {
    const candidates = await tx.select({ attempt: fulfillmentAttempts, order: orders })
      .from(fulfillmentAttempts)
      .innerJoin(orders, eq(fulfillmentAttempts.orderId, orders.id))
      .where(and(
        eq(fulfillmentAttempts.provider, DEVICE_USSD_PROVIDER),
        eq(fulfillmentAttempts.status, "PENDING"),
        isNull(fulfillmentAttempts.claimedAt),
        eq(orders.storefrontId, link.storefrontId),
      ))
      .orderBy(asc(fulfillmentAttempts.id))
      .limit(1);
    const candidate = candidates[0];
    if (!candidate) return { job: null, blockedReason: null, ussdAccess };
    const claimed = await tx.update(fulfillmentAttempts).set({
      status: "PROCESSING",
      deviceLinkId: link.id,
      claimedAt: new Date(),
    }).where(and(
      eq(fulfillmentAttempts.id, candidate.attempt.id),
      eq(fulfillmentAttempts.status, "PENDING"),
      isNull(fulfillmentAttempts.claimedAt),
    ));
    if (affectedRowCount(claimed) !== 1) return { job: null, blockedReason: null, ussdAccess };
    await tx.update(orders).set({ status: "FULFILLMENT_PROCESSING", fulfillmentStatus: "PROCESSING" }).where(eq(orders.id, candidate.order.id));
    // Phase 28 — token-funded jobs hold their token from claim time.
    // A job covered by an active time subscription never reserves
    // (its delivery is chargedVia SUBSCRIPTION). If the reservation
    // fails — another claim just took the last token — throw so this
    // transaction rolls back and the attempt stays PENDING; the catch
    // below reports SUBSCRIPTION_REQUIRED instead of executing a
    // delivery nobody paid for.
    if (ussdAccess.accessReason === "TOKENS_AVAILABLE") {
      const reservation = await reserveTokensForAttempt(tx, link.storefrontId, candidate.attempt.attemptKey);
      if (!reservation.ok) throw new Error("TOKEN_RESERVATION_UNAVAILABLE");
    }
    const itemRows = await tx.select({ item: orderItems, offer: sellerOffers, product: catalogueProducts })
      .from(orderItems)
      .innerJoin(sellerOffers, eq(orderItems.offerId, sellerOffers.id))
      .innerJoin(catalogueProducts, eq(sellerOffers.productId, catalogueProducts.id))
      .where(eq(orderItems.orderId, candidate.order.id))
      .limit(1);
    const row = itemRows[0];
    if (!row) throw new Error("Order item snapshot not found.");
    // Phase 11: if the ordered offer is outside its schedule window (or
    // unavailable), fall back to its alternative-offer chain. When no offer
    // in the chain is active, keep the ordered offer (previous behaviour)
    // rather than failing fulfilment on schedule configuration.
    const chain: SchedulableOffer[] = [];
    const seenOfferIds = new Set<number>();
    let chainOffer: typeof row.offer | null = row.offer;
    while (chainOffer && !seenOfferIds.has(chainOffer.id)) {
      seenOfferIds.add(chainOffer.id);
      const schedules = await tx.select().from(offerSchedules).where(eq(offerSchedules.sellerOfferId, chainOffer.id));
      chain.push({
        id: chainOffer.id,
        available: chainOffer.available,
        alternativeOfferId: chainOffer.alternativeOfferId,
        schedules: schedules.map(schedule => ({ startTime: schedule.startTime, endTime: schedule.endTime })),
      });
      if (!chainOffer.alternativeOfferId) break;
      const nextRows = await tx.select().from(sellerOffers)
        .where(and(eq(sellerOffers.id, chainOffer.alternativeOfferId), eq(sellerOffers.storefrontId, link.storefrontId)))
        .limit(1);
      chainOffer = nextRows[0] ?? null;
    }
    const activeOffer = resolveActiveOffer(chain, row.offer.id, new Date());
    const fulfilmentOffer = activeOffer && activeOffer.id !== row.offer.id
      ? (await tx.select().from(sellerOffers).where(eq(sellerOffers.id, activeOffer.id)).limit(1))[0] ?? row.offer
      : row.offer;
    const retryNumber = Math.max(0, (Number(candidate.attempt.attemptKey.split("-").pop()) || 1) - 1);
    // Phase 52 — "For all plans" overrides: the executor dials/messages
    // on the SIM the server puts in the job, so a global SIM wins over
    // the plan's own SIM here; PLAN keeps the plan's setting.
    const shopSettings = await getSellerSettingsForStorefrontWithDb(tx as unknown as Database, link.storefrontId);
    return {
      job: {
        attemptKey: candidate.attempt.attemptKey,
        orderReference: candidate.order.publicId,
        planName: row.item.productNameSnapshot,
        category: row.item.categorySnapshot,
        value: row.item.valueSnapshot,
        validity: row.item.validitySnapshot,
        receivingPhone: candidate.order.receivingPhone,
        ussdCode: renderUssdCode(fulfilmentOffer.ussdCode!, candidate.order.receivingPhone),
        executeSim: resolveGlobalSim(shopSettings.globalExecuteSim, fulfilmentOffer.executeSim),
        notificationSim: resolveGlobalSim(shopSettings.globalMessageSim, fulfilmentOffer.notificationSim),
        paymentMode: fulfilmentOffer.paymentMode,
        retryNumber,
        pointsEnabled: resolveGlobalSwitch(shopSettings.globalPoints, fulfilmentOffer.pointsEnabled),
      },
      blockedReason: null,
      ussdAccess,
    };
  }).catch((error: unknown) => {
    // Phase 28 — the reservation failed inside the claim transaction,
    // which rolled the claim itself back, so the attempt is still
    // PENDING for the next poll. Report it as "no USSD access" rather
    // than an error: every spendable token is already held by another
    // claimed job.
    if (error instanceof Error && error.message === "TOKEN_RESERVATION_UNAVAILABLE") {
      return { job: null, blockedReason: "SUBSCRIPTION_REQUIRED" as const, ussdAccess: { ...ussdAccess, canUseUssd: false, accessReason: "SUBSCRIPTION_REQUIRED" as const } };
    }
    throw error;
  });
}

export async function claimNextDeviceJob(deviceLinkId: number): Promise<{ job: DeviceJob | null; blockedReason: "SUBSCRIPTION_REQUIRED" | "AUTOMATION_PAUSED" | null; ussdAccess: UssdAccess }> {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return claimNextDeviceJobWithDb(db, deviceLinkId);
}


// ---------------------------------------------------------------------------
// Phase 16 — Permissions + Advanced Setup (Bingwa Auto APK port).
//
// sellerSettings holds one row per storefront; a shop with no row yet
// behaves exactly as the defaults in shared/sellerSettings.ts, so every
// default was chosen to preserve current behaviour (see that file).
// Device permission states are reported by the executor phone itself
// (POST /api/device/permissions-report) and stored on deviceLinks; the
// web Permissions page only ever shows the last reported state, and
// "Unknown" when the phone has never reported — it never guesses.
// ---------------------------------------------------------------------------

function settingsBool(value: unknown, fallback: boolean): boolean {
  if (value === undefined || value === null) return fallback;
  if (typeof value === "number") return value !== 0;
  return Boolean(value);
}

function settingsInt(value: unknown, fallback: number): number {
  if (value === undefined || value === null) return fallback;
  const n = Number(value);
  return Number.isFinite(n) ? Math.trunc(n) : fallback;
}

function settingsString(value: unknown, fallback: string): string {
  return typeof value === "string" ? value : fallback;
}

/** Coerce a stored sellerSettings row (or nothing) into clean settings. */
export function sellerSettingsFromRow(storefrontId: number, row: Record<string, unknown> | null | undefined): SellerSettings {
  const d = DEFAULT_SELLER_SETTINGS;
  return {
    storefrontId,
    ussdSim: row?.ussdSim === "SIM1" || row?.ussdSim === "SIM2" ? row.ussdSim : d.ussdSim,
    ussdTimeoutSeconds: settingsInt(row?.ussdTimeoutSeconds, d.ussdTimeoutSeconds),
    senderFilter: settingsString(row?.senderFilter, d.senderFilter),
    processPaybillSales: settingsBool(row?.processPaybillSales, d.processPaybillSales),
    delayAfterPaymentSeconds: settingsInt(row?.delayAfterPaymentSeconds, d.delayAfterPaymentSeconds),
    autoRetry: settingsBool(row?.autoRetry, d.autoRetry),
    autoRetryMax: settingsInt(row?.autoRetryMax, d.autoRetryMax),
    speedMode: row?.speedMode === "SLOW" || row?.speedMode === "FAST" || row?.speedMode === "ULTRA" ? row.speedMode : d.speedMode,
    remoteControl: settingsBool(row?.remoteControl, d.remoteControl),
    cloudSync: settingsBool(row?.cloudSync, d.cloudSync),
    keepScreenOn: settingsBool(row?.keepScreenOn, d.keepScreenOn),
    autoSaveContacts: true,
    resolveMaskedNumbers: settingsBool(row?.resolveMaskedNumbers, d.resolveMaskedNumbers),
    welcomeSms: settingsBool(row?.welcomeSms, d.welcomeSms),
    welcomeSmsText: settingsString(row?.welcomeSmsText, d.welcomeSmsText),
    globalAutoConfirmationSms: settingsBool(row?.globalAutoConfirmationSms, d.globalAutoConfirmationSms),
    failedSms: settingsBool(row?.failedSms, d.failedSms),
    failedSmsText: settingsString(row?.failedSmsText, "") || d.failedSmsText,
    unavailableSms: settingsBool(row?.unavailableSms, d.unavailableSms),
    unavailableSmsText: settingsString(row?.unavailableSmsText, "") || d.unavailableSmsText,
    disabledSms: settingsBool(row?.disabledSms, d.disabledSms),
    disabledSmsText: settingsString(row?.disabledSmsText, "") || d.disabledSmsText,
    alreadyRecommendedSms: settingsBool(row?.alreadyRecommendedSms, d.alreadyRecommendedSms),
    alreadyRecommendedSmsText: settingsString(row?.alreadyRecommendedSmsText, "") || d.alreadyRecommendedSmsText,
    autoScheduledSms: settingsBool(row?.autoScheduledSms, d.autoScheduledSms),
    autoScheduledSmsText: settingsString(row?.autoScheduledSmsText, "") || d.autoScheduledSmsText,
    mpesaInboxSync: settingsBool(row?.mpesaInboxSync, d.mpesaInboxSync),
    scanMissedSmsOnLaunch: settingsBool(row?.scanMissedSmsOnLaunch, d.scanMissedSmsOnLaunch),
    offersAutoReply: settingsBool(row?.offersAutoReply, d.offersAutoReply),
    retryDelaySeconds: settingsInt(row?.retryDelaySeconds, d.retryDelaySeconds),
    keyInputDelayMs: settingsInt(row?.keyInputDelayMs, d.keyInputDelayMs),
    autoCloseDialogs: settingsBool(row?.autoCloseDialogs, d.autoCloseDialogs),
    notifyOnFailed: settingsBool(row?.notifyOnFailed, d.notifyOnFailed),
    notifyOnProcessing: settingsBool(row?.notifyOnProcessing, d.notifyOnProcessing),
    hapticFeedback: settingsBool(row?.hapticFeedback, d.hapticFeedback),
    theme: row?.theme === "LIGHT" || row?.theme === "DARK" ? row.theme : d.theme,
    weekStart: row?.weekStart === "SUNDAY" ? row.weekStart : d.weekStart,
    homeDataRange:
      row?.homeDataRange === "TODAY" || row?.homeDataRange === "LAST_30_DAYS" || row?.homeDataRange === "ALL_TIME"
        ? row.homeDataRange
        : d.homeDataRange,
    autoDeleteDays: settingsInt(row?.autoDeleteDays, d.autoDeleteDays),
    newClientDays: settingsInt(row?.newClientDays, d.newClientDays),
    churnClientDays: settingsInt(row?.churnClientDays, d.churnClientDays),
    signatureLearningNumber: settingsString(row?.signatureLearningNumber, d.signatureLearningNumber),
    clientToContactsSync: settingsBool(row?.clientToContactsSync, d.clientToContactsSync),
    pushNotifications: settingsBool(row?.pushNotifications, d.pushNotifications),
    // Phase 49 — the Eddy Pay token is write-only: only its masked form
    // ever leaves the server (settings page, device status, backup).
    eddyPayApiToken: maskSecret(settingsString(row?.eddyPayApiToken, "")),
    globalExecuteSim: row?.globalExecuteSim === "SIM1" || row?.globalExecuteSim === "SIM2" ? row.globalExecuteSim : d.globalExecuteSim,
    globalMessageSim: row?.globalMessageSim === "SIM1" || row?.globalMessageSim === "SIM2" ? row.globalMessageSim : d.globalMessageSim,
    globalAutoRetry: row?.globalAutoRetry === "ON" || row?.globalAutoRetry === "OFF" ? row.globalAutoRetry : d.globalAutoRetry,
    globalPoints: row?.globalPoints === "ON" || row?.globalPoints === "OFF" ? row.globalPoints : d.globalPoints,
  };
}

export async function getSellerSettingsForStorefrontWithDb(db: Database, storefrontId: number): Promise<SellerSettings> {
  const rows = await db.select().from(sellerSettings).where(eq(sellerSettings.storefrontId, storefrontId)).limit(1);
  return sellerSettingsFromRow(storefrontId, (rows[0] as Record<string, unknown> | undefined) ?? null);
}

/** Settings for a storefront id (used by device endpoints, which authenticate by pairing token, not user). */
export async function getSellerSettingsForStorefront(storefrontId: number): Promise<SellerSettings> {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return getSellerSettingsForStorefrontWithDb(db, storefrontId);
}

export async function getSellerSettings(userId: number): Promise<SellerSettings> {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const access = await requireSellerStorefront(userId);
  return getSellerSettingsForStorefrontWithDb(db, access.storefront.id);
}

export async function updateSellerSettingsWithDb(db: Database, storefrontId: number, input: unknown): Promise<SellerSettings> {
  const validated = validateSellerSettingsInput(input);
  if (!validated.ok) throw new Error(validated.error);
  // Purchasing customers are always saved automatically; older clients
  // may still send this setting, but it can no longer turn saving off.
  validated.value.autoSaveContacts = true;
  // Phase 49 — a masked Eddy Pay token coming back means "keep the
  // saved one" (the full value is never sent out, so it cannot be
  // re-saved). An empty string is an explicit clear.
  if (validated.value.eddyPayApiToken !== undefined && isMaskedSecret(validated.value.eddyPayApiToken)) {
    delete validated.value.eddyPayApiToken;
  }
  const existing = await db.select().from(sellerSettings).where(eq(sellerSettings.storefrontId, storefrontId)).limit(1);
  if (existing[0]) {
    await db.update(sellerSettings).set({ ...validated.value }).where(eq(sellerSettings.storefrontId, storefrontId));
  } else {
    await db.insert(sellerSettings).values({ storefrontId, ...validated.value });
  }
  const rows = await db.select().from(sellerSettings).where(eq(sellerSettings.storefrontId, storefrontId)).limit(1);
  return sellerSettingsFromRow(storefrontId, (rows[0] as Record<string, unknown> | undefined) ?? null);
}

export async function updateSellerSettings(userId: number, input: unknown): Promise<SellerSettings> {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const access = await requireSellerStorefront(userId);
  return updateSellerSettingsWithDb(db, access.storefront.id, input);
}

// Phase 23 — the executor app edits the same settings the website edits
// (Advanced Setup). The pairing token scopes the write to the linked
// storefront, and the exact same server-side validation runs as for the
// website form, so a bad value from the phone is rejected the same way.
// A change made in the app shows on the website immediately (same row),
// and a change on the website is picked up by the phone on its next
// settings refresh — settings are settable from anywhere.
export async function updateSellerSettingsForDevice(storefrontId: number, input: unknown): Promise<SellerSettings> {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return updateSellerSettingsWithDb(db, storefrontId, input);
}

// ---------------------------------------------------------------------------
// Phase 49 — M-PESA inbox (executor SMS sync + Rerun + OFFERS reply).
//
// The executor phone syncs payment SMS from verified senders only
// (sellerSettings.senderFilter — checked on the phone and again here, so
// a tampered client cannot inject messages from other senders). A synced
// SMS is evidence for the seller to read, never a verified payment: SMS
// text can be forged, so sync and Rerun never mark an order paid, never
// credit tokens and never queue delivery. Rerun only links a message to
// an order whose payment the server already verified with the same
// receipt code (stored C2B callback / SUCCESS payment row — the same
// verified path applyDarajaC2bCallbackWithDb uses), or flags a matching
// waiting order for the seller's manual review. See
// docs/phases/PHASE-49-MPESA-INBOX-EXECUTOR-SETTINGS.md.
// ---------------------------------------------------------------------------

export type MpesaInboxSyncMessage = {
  sender: string;
  body: string;
  receivedAt: string;
};

export type MpesaInboxSyncResult = {
  received: number;
  inserted: number;
  duplicates: number;
  rejectedSender: number;
  matched: number;
  deletedExpired: number;
};

/** Order already verified as paid with this receipt code, or null. */
async function verifiedOrderIdForReceiptWithDb(
  db: Database,
  storefrontId: number,
  receiptCode: string | null,
): Promise<number | null> {
  if (!receiptCode) return null;
  const c2bRows = await db.select().from(c2bCallbacks)
    .where(eq(c2bCallbacks.transId, receiptCode)).limit(1);
  const c2bOrderId = c2bRows[0]?.matchedOrderId ?? null;
  if (c2bOrderId) {
    const orderRows = await db.select().from(orders)
      .where(and(eq(orders.id, c2bOrderId), eq(orders.storefrontId, storefrontId))).limit(1);
    if (orderRows[0]) return c2bOrderId;
  }
  const paymentRows = await db.select().from(paymentTransactions)
    .where(and(
      eq(paymentTransactions.providerReference, receiptCode),
      eq(paymentTransactions.state, "SUCCESS"),
    )).limit(1);
  const paymentOrderId = paymentRows[0]?.orderId ?? null;
  if (paymentOrderId) {
    const orderRows = await db.select().from(orders)
      .where(and(eq(orders.id, paymentOrderId), eq(orders.storefrontId, storefrontId))).limit(1);
    if (orderRows[0]) return paymentOrderId;
  }
  return null;
}

export async function syncMpesaInboxWithDb(
  db: Database,
  storefrontId: number,
  deviceLinkId: number | null,
  messages: MpesaInboxSyncMessage[],
  now = new Date(),
): Promise<MpesaInboxSyncResult> {
  const settings = await getSellerSettingsForStorefrontWithDb(db, storefrontId);
  const result: MpesaInboxSyncResult = {
    received: messages.length, inserted: 0, duplicates: 0,
    rejectedSender: 0, matched: 0, deletedExpired: 0,
  };
  for (const message of messages.slice(0, 200)) {
    const sender = typeof message?.sender === "string" ? message.sender.trim().slice(0, 64) : "";
    const body = typeof message?.body === "string" ? message.body.trim().slice(0, 2000) : "";
    const receivedAt = new Date(message?.receivedAt ?? "");
    if (!sender || !body || Number.isNaN(receivedAt.getTime())) {
      result.rejectedSender += 1;
      continue;
    }
    // Verified Senders, enforced server-side as well as on the phone.
    if (!senderMatchesFilter(sender, settings.senderFilter)) {
      result.rejectedSender += 1;
      continue;
    }
    const parsed = parseMpesaSms(body);
    const dedupeHash = createHash("sha256")
      .update(inboxDedupeKey({ sender, body, receiptCode: parsed.receiptCode, receivedAt }))
      .digest("hex");
    const existing = await db.select().from(mpesaInboxMessages)
      .where(and(
        eq(mpesaInboxMessages.storefrontId, storefrontId),
        eq(mpesaInboxMessages.dedupeHash, dedupeHash),
      )).limit(1);
    if (existing[0]) {
      result.duplicates += 1;
      continue;
    }
    const verifiedOrderId = await verifiedOrderIdForReceiptWithDb(db, storefrontId, parsed.receiptCode);
    const outgoing = parsed.kind === "SENT" || parsed.kind === "PAID";
    try {
      await db.insert(mpesaInboxMessages).values({
        storefrontId,
        deviceLinkId,
        sender,
        body,
        receiptCode: parsed.receiptCode,
        amountKes: parsed.amountKes,
        phone: parsed.phone,
        receivedAt,
        dedupeHash,
        status: verifiedOrderId ? "MATCHED" : outgoing ? "IGNORED" : "NEW",
        matchedOrderId: verifiedOrderId,
        rerunNote: verifiedOrderId
          ? "Receipt code matches a payment the server already verified."
          : outgoing
            ? "Money going out, not a payment received."
            : null,
      });
      result.inserted += 1;
      if (verifiedOrderId) result.matched += 1;
    } catch (error) {
      if (!isDuplicateKeyError(error)) throw error;
      result.duplicates += 1;
    }
  }
  // Auto-delete retention (Advanced Setup): inbox rows only, and only
  // when the seller set a window. 0 = keep forever.
  const cutoff = retentionCutoff(settings.autoDeleteDays, now);
  if (cutoff) {
    const deleted = await db.delete(mpesaInboxMessages)
      .where(and(
        eq(mpesaInboxMessages.storefrontId, storefrontId),
        lt(mpesaInboxMessages.receivedAt, cutoff),
      ));
    result.deletedExpired = affectedRowCount(deleted);
  }
  return result;
}

export async function syncMpesaInbox(deviceLinkId: number, messages: MpesaInboxSyncMessage[]) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const storefrontId = await storefrontIdForDeviceLink(db, deviceLinkId);
  return syncMpesaInboxWithDb(db, storefrontId, deviceLinkId, messages);
}

export type MpesaInboxListItem = {
  id: number;
  sender: string;
  body: string;
  receiptCode: string | null;
  amountKes: number | null;
  phone: string | null;
  receivedAt: Date;
  status: "NEW" | "MATCHED" | "IGNORED" | "RERUN_QUEUED";
  matchedOrderId: number | null;
  matchedOrderReference: string | null;
  rerunNote: string | null;
  createdAt: Date;
};

export async function listMpesaInboxWithDb(
  db: Database,
  storefrontId: number,
  input: { search?: string; limit?: number } = {},
): Promise<MpesaInboxListItem[]> {
  const limit = Math.min(200, Math.max(1, input.limit ?? 100));
  const rows = await db.select().from(mpesaInboxMessages)
    .where(eq(mpesaInboxMessages.storefrontId, storefrontId))
    .orderBy(desc(mpesaInboxMessages.receivedAt))
    .limit(500);
  const search = (input.search ?? "").trim().toLowerCase();
  const filtered = rows.filter(row => {
    if (!search) return true;
    return [row.sender, row.body, row.receiptCode ?? "", row.phone ?? "", String(row.amountKes ?? "")]
      .some(field => field.toLowerCase().includes(search));
  }).slice(0, limit);
  const orderIds = [...new Set(filtered.map(row => row.matchedOrderId).filter((id): id is number => id !== null))];
  const orderRows = orderIds.length === 0 ? [] : await db.select().from(orders)
    .where(and(eq(orders.storefrontId, storefrontId), inArray(orders.id, orderIds)));
  const referenceById = new Map(orderRows.map(order => [order.id, order.publicId]));
  return filtered.map(row => ({
    id: row.id,
    sender: row.sender,
    body: row.body,
    receiptCode: row.receiptCode,
    amountKes: row.amountKes,
    phone: row.phone,
    receivedAt: row.receivedAt,
    status: row.status,
    matchedOrderId: row.matchedOrderId,
    matchedOrderReference: row.matchedOrderId ? referenceById.get(row.matchedOrderId) ?? null : null,
    rerunNote: row.rerunNote,
    createdAt: row.createdAt,
  }));
}

export async function listMpesaInbox(userId: number, input: { search?: string; limit?: number } = {}) {
  const access = await requireSellerStorefront(userId);
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return listMpesaInboxWithDb(db, access.storefront.id, input);
}

/**
 * Rerun one inbox message. Idempotent and money-safe: it never marks an
 * order paid (an SMS can be forged). It links to an already-verified
 * payment by receipt code, or flags a matching waiting order for the
 * seller's manual review, and says plainly which happened.
 */
export async function rerunMpesaInboxMessageWithDb(
  db: Database,
  storefrontId: number,
  messageId: number,
  actorUserId?: number,
) {
  const rows = await db.select().from(mpesaInboxMessages)
    .where(and(
      eq(mpesaInboxMessages.id, messageId),
      eq(mpesaInboxMessages.storefrontId, storefrontId),
    )).limit(1);
  const message = rows[0];
  if (!message) throw new Error("That message was not found in your M-PESA inbox.");
  const parsed = parseMpesaSms(message.body);
  const verifiedOrderId = await verifiedOrderIdForReceiptWithDb(db, storefrontId, message.receiptCode);
  let candidateOrderIds: number[] = [];
  if (verifiedOrderId === null && message.amountKes !== null && message.phone) {
    // Same amount + payer match the till-payment path uses, with a wider
    // window: Rerun is the seller re-checking later, not a live callback.
    const cutoff = new Date(new Date(message.receivedAt).getTime() - 7 * 86_400_000);
    const candidates = await db.select().from(orders).where(and(
      eq(orders.storefrontId, storefrontId),
      eq(orders.status, "AWAITING_PAYMENT"),
      eq(orders.totalKes, message.amountKes),
      eq(orders.payingPhone, message.phone),
      gte(orders.createdAt, cutoff),
    )).orderBy(desc(orders.createdAt)).limit(5);
    candidateOrderIds = candidates.map(order => order.id);
  }
  const decision = decideInboxRerun({
    status: message.status,
    matchedOrderId: message.matchedOrderId,
    kind: parsed.kind,
    amountKes: message.amountKes,
    phone: message.phone,
    verifiedOrderId,
    candidateOrderIds,
  });
  if (decision.action !== "ALREADY_MATCHED") {
    const nextStatus =
      decision.action === "MATCH_VERIFIED" ? "MATCHED"
      : decision.action === "FLAG_MANUAL_REVIEW" || decision.action === "FLAG_AMBIGUOUS" ? "RERUN_QUEUED"
      : decision.action === "NOT_A_PAYMENT" ? "IGNORED"
      : "NEW";
    await db.update(mpesaInboxMessages).set({
      status: nextStatus,
      matchedOrderId: decision.matchedOrderId,
      rerunNote: decision.note,
    }).where(and(
      eq(mpesaInboxMessages.id, message.id),
      eq(mpesaInboxMessages.storefrontId, storefrontId),
    ));
    if (actorUserId) {
      try {
        await db.insert(auditEvents).values({
          actorUserId,
          action: "mpesa_inbox_rerun",
          targetType: "mpesaInboxMessage",
          targetReference: String(message.id),
          storefrontId,
          detail: `${decision.action}: ${decision.note}`,
        });
      } catch (error) {
        console.error("[mpesa-inbox] rerun audit failed", error);
      }
    }
  }
  const updated = await listMpesaInboxWithDb(db, storefrontId, { limit: 500 });
  return {
    decision: decision.action,
    note: decision.note,
    message: updated.find(row => row.id === message.id) ?? null,
  };
}

export async function rerunMpesaInboxMessage(userId: number, messageId: number) {
  const access = await requireSellerStorefront(userId);
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return rerunMpesaInboxMessageWithDb(db, access.storefront.id, messageId, userId);
}

/**
 * The OFFERS auto-reply for this shop, built from published plans. The
 * executor caches the last text it fetched (device status) so a reply
 * still goes out when the phone is briefly offline.
 */
export async function getOffersReplyForStorefrontWithDb(db: Database, storefrontId: number) {
  const settings = await getSellerSettingsForStorefrontWithDb(db, storefrontId);
  if (!settings.offersAutoReply) return { enabled: false, text: null as string | null };
  const storefrontRows = await db.select().from(storefronts)
    .where(eq(storefronts.id, storefrontId)).limit(1);
  const storefront = storefrontRows[0];
  if (!storefront) return { enabled: false, text: null as string | null };
  const rows = await db.select({ offer: sellerOffers, product: catalogueProducts })
    .from(sellerOffers)
    .innerJoin(catalogueProducts, eq(sellerOffers.productId, catalogueProducts.id))
    .where(and(
      eq(sellerOffers.storefrontId, storefrontId),
      eq(catalogueProducts.ownerStorefrontId, storefrontId),
      eq(sellerOffers.available, true),
    ));
  const text = buildOffersReply({
    shopName: storefront.name,
    organization: storefront.organization,
    plans: rows.map(row => ({ name: row.product.name, priceKes: Number(row.offer.priceKes) })),
    tillNumber: storefront.tillNumber,
    c2bShortcode: storefront.c2bShortcode,
    supportPhone: storefront.supportPhone,
  });
  return { enabled: true, text };
}

// ---------------------------------------------------------------------------
// Phase 48 — Encrypted Backup & Restore.
//
// The browser encrypts/decrypts the backup file with a seller-chosen
// password (shared/backup.ts); the server only ever sees plaintext JSON
// for the seller's own storefront, scoped by requireSellerStorefront
// like every other seller function. Tokens, balances, subscriptions,
// orders and payments are never exported and a restore payload that
// mentions them is rejected in validateBackupPayload. Restore writes no
// SMS: restoring schedules/customers must not message anyone.
// ---------------------------------------------------------------------------

export async function exportSellerBackupWithDb(
  db: Database,
  storefrontId: number,
  collections: BackupCollection[],
): Promise<BackupPayload> {
  const wanted = new Set(collections);
  const payload: BackupPayload = {
    version: 1,
    exportedAt: new Date().toISOString(),
    collections: {},
  };

  if (wanted.has("offers") || wanted.has("schedules")) {
    const rows = await db.select({ offer: sellerOffers, product: catalogueProducts })
      .from(sellerOffers)
      .innerJoin(catalogueProducts, eq(sellerOffers.productId, catalogueProducts.id))
      .where(and(
        eq(sellerOffers.storefrontId, storefrontId),
        eq(catalogueProducts.ownerStorefrontId, storefrontId),
      ));
    const byOfferId = new Map(rows.map(row => [row.offer.id, row]));
    if (wanted.has("offers")) {
      if (rows.length > BACKUP_CAPS.offers) {
        throw new Error(`Your shop has more than ${BACKUP_CAPS.offers} plans, which is more than one backup can hold. Nothing was exported.`);
      }
      const windows = rows.length === 0 ? [] : await db.select().from(offerSchedules)
        .where(inArray(offerSchedules.sellerOfferId, rows.map(row => row.offer.id)));
      const windowsByOffer = new Map<number, { startTime: string; endTime: string }[]>();
      for (const window of windows) {
        const list = windowsByOffer.get(window.sellerOfferId) ?? [];
        list.push({ startTime: window.startTime, endTime: window.endTime });
        windowsByOffer.set(window.sellerOfferId, list);
      }
      payload.collections.offers = rows.map((row): BackupOffer => {
        const alternative = row.offer.alternativeOfferId ? byOfferId.get(row.offer.alternativeOfferId) : undefined;
        return {
          name: row.product.name,
          category: row.product.category,
          value: row.product.value,
          validity: row.product.validity,
          description: row.product.description,
          priceKes: Number(row.offer.priceKes),
          available: row.offer.available,
          ussdCode: row.offer.ussdCode,
          referencePriceKes: row.offer.referencePriceKes === null ? null : Number(row.offer.referencePriceKes),
          paymentMode: row.offer.paymentMode,
          executeSim: row.offer.executeSim,
          notificationSim: row.offer.notificationSim,
          autoRetry: row.offer.autoRetry,
          autoRetryMax: Number(row.offer.autoRetryMax),
          pointsEnabled: row.offer.pointsEnabled,
          isTunukiwa: row.offer.isTunukiwa,
          confirmationSmsEnabled: row.offer.confirmationSmsEnabled,
          confirmationSmsTemplate: row.offer.confirmationSmsTemplate,
          confirmationSmsSimSlot: row.offer.confirmationSmsSimSlot,
          schedules: windowsByOffer.get(row.offer.id) ?? [],
          alternativeOffer: alternative
            ? { name: alternative.product.name, category: alternative.product.category }
            : null,
        };
      });
    }
    if (wanted.has("schedules")) {
      // Only pending sales: executed/cancelled ones are order history.
      const sales = await db.select().from(scheduledSales)
        .where(and(eq(scheduledSales.storefrontId, storefrontId), eq(scheduledSales.status, "PENDING")));
      const exportable = sales.filter(sale => byOfferId.has(sale.sellerOfferId));
      if (exportable.length > BACKUP_CAPS.schedules) {
        throw new Error(`Your shop has more than ${BACKUP_CAPS.schedules} pending schedules, which is more than one backup can hold. Nothing was exported.`);
      }
      payload.collections.schedules = exportable.map(sale => {
        const row = byOfferId.get(sale.sellerOfferId)!;
        return {
          customerPhone: sale.customerPhone,
          customerName: sale.customerName,
          offerName: row.product.name,
          offerCategory: row.product.category,
          scheduledFor: new Date(sale.scheduledFor).toISOString(),
          notes: sale.notes,
        };
      });
    }
  }

  if (wanted.has("settings")) {
    const settings = await getSellerSettingsForStorefrontWithDb(db, storefrontId);
    // Phase 49 — the Eddy Pay token is a secret: never in a backup,
    // not even masked.
    const { storefrontId: _ignored, eddyPayApiToken: _secret, ...rest } = settings;
    payload.collections.settings = rest;
  }

  if (wanted.has("customers")) {
    const rows = await db.select().from(customers).where(eq(customers.storefrontId, storefrontId));
    if (rows.length > BACKUP_CAPS.customers) {
      throw new Error(`Your shop has more than ${BACKUP_CAPS.customers} customers, which is more than one backup can hold. Nothing was exported.`);
    }
    // Purchase totals are derived from orders and are never backed up.
    payload.collections.customers = rows.map(row => ({
      phone: row.phone,
      name: row.name,
      status: row.status,
    }));
  }

  return payload;
}

export async function exportSellerBackup(userId: number, collections: BackupCollection[]): Promise<BackupPayload> {
  const access = await requireSellerStorefront(userId);
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return exportSellerBackupWithDb(db, access.storefront.id, collections);
}

export async function restoreSellerBackupWithDb(
  db: Database,
  storefrontId: number,
  input: unknown,
  now = new Date(),
): Promise<BackupRestoreResult> {
  const validated = validateBackupPayload(input);
  if (!validated.ok) throw new Error(validated.error);
  const { collections } = validated.value;
  const result: BackupRestoreResult = {
    offersCreated: 0,
    offersUpdated: 0,
    customersCreated: 0,
    customersUpdated: 0,
    settingsApplied: false,
    schedulesCreated: 0,
    schedulesSkipped: 0,
  };

  // Plans first, so schedules from the same file can match them.
  if (collections.offers) {
    const existingRows = await db.select({ offer: sellerOffers, product: catalogueProducts })
      .from(sellerOffers)
      .innerJoin(catalogueProducts, eq(sellerOffers.productId, catalogueProducts.id))
      .where(and(
        eq(sellerOffers.storefrontId, storefrontId),
        eq(catalogueProducts.ownerStorefrontId, storefrontId),
      ));
    const existing = existingRows.map(row => ({
      id: row.offer.id,
      productId: row.product.id,
      name: row.product.name,
      category: row.product.category,
    }));
    const plan = planOfferRestore(existing, collections.offers);
    // A shop cannot hold two plans with the same name (catalogue unique
    // index): refuse up front, before any write, rather than failing
    // half-way through the restore.
    const existingNames = new Set(existing.map(row => row.name.trim().toLowerCase()));
    for (const offer of plan.create) {
      if (existingNames.has(offer.name.trim().toLowerCase())) {
        throw new Error(`Your shop already has a plan named "${offer.name}" in a different type. Rename one of them, then restore again. Nothing was restored.`);
      }
    }
    const offerValues = (offer: BackupOffer) => ({
      priceKes: offer.priceKes,
      available: offer.available,
      ussdCode: offer.ussdCode,
      referencePriceKes: offer.referencePriceKes,
      paymentMode: offer.paymentMode,
      executeSim: offer.executeSim,
      notificationSim: offer.notificationSim,
      autoRetry: offer.autoRetry,
      autoRetryMax: offer.autoRetryMax,
      pointsEnabled: offer.pointsEnabled,
      isTunukiwa: offer.isTunukiwa,
      confirmationSmsEnabled: offer.confirmationSmsEnabled,
      confirmationSmsTemplate: offer.confirmationSmsTemplate,
      confirmationSmsSimSlot: offer.confirmationSmsSimSlot,
    });
    const keyToOfferId = new Map(existing.map(row => [offerBackupKey(row.name, row.category), row.id]));
    for (const { existing: match, incoming } of plan.update) {
      await db.transaction(async tx => {
        await tx.update(catalogueProducts).set({
          category: incoming.category,
          name: incoming.name,
          value: incoming.value,
          validity: incoming.validity,
          description: incoming.description,
          active: true,
        }).where(eq(catalogueProducts.id, match.productId));
        await tx.update(sellerOffers).set(offerValues(incoming))
          .where(and(eq(sellerOffers.id, match.id), eq(sellerOffers.storefrontId, storefrontId)));
        await tx.delete(offerSchedules).where(eq(offerSchedules.sellerOfferId, match.id));
        if (incoming.schedules.length > 0) {
          await tx.insert(offerSchedules).values(
            incoming.schedules.map(window => ({ sellerOfferId: match.id, ...window })),
          );
        }
      });
      result.offersUpdated += 1;
    }
    for (const offer of plan.create) {
      const offerId = await db.transaction(async tx => {
        const productInsert = await tx.insert(catalogueProducts).values({
          ownerStorefrontId: storefrontId,
          category: offer.category,
          name: offer.name,
          value: offer.value,
          validity: offer.validity,
          description: offer.description,
          active: true,
        });
        const productId = Number(productInsert[0].insertId);
        const offerInsert = await tx.insert(sellerOffers).values({
          storefrontId,
          productId,
          ...offerValues(offer),
        });
        const newOfferId = Number(offerInsert[0].insertId);
        if (offer.schedules.length > 0) {
          await tx.insert(offerSchedules).values(
            offer.schedules.map(window => ({ sellerOfferId: newOfferId, ...window })),
          );
        }
        return newOfferId;
      });
      keyToOfferId.set(offerBackupKey(offer.name, offer.category), offerId);
      result.offersCreated += 1;
    }
    // Fallback links resolve by name + type once every plan exists; an
    // unresolved or self link becomes no fallback, never a guess.
    for (const offer of collections.offers) {
      const offerId = keyToOfferId.get(offerBackupKey(offer.name, offer.category));
      if (!offerId) continue;
      const alternativeId = offer.alternativeOffer
        ? keyToOfferId.get(offerBackupKey(offer.alternativeOffer.name, offer.alternativeOffer.category)) ?? null
        : null;
      await db.update(sellerOffers)
        .set({ alternativeOfferId: alternativeId === offerId ? null : alternativeId })
        .where(and(eq(sellerOffers.id, offerId), eq(sellerOffers.storefrontId, storefrontId)));
    }
  }

  if (collections.settings && Object.keys(collections.settings).length > 0) {
    await updateSellerSettingsWithDb(db, storefrontId, collections.settings);
    result.settingsApplied = true;
  }

  if (collections.customers) {
    const existingRows = await db.select().from(customers).where(eq(customers.storefrontId, storefrontId));
    const plan = planCustomerRestore(existingRows, collections.customers);
    for (let i = 0; i < plan.create.length; i += 500) {
      await db.insert(customers).values(plan.create.slice(i, i + 500).map(customer => ({
        storefrontId,
        phone: customer.phone,
        name: customer.name,
        status: customer.status,
        // An imported list, not a purchase: totals stay 0 until a real
        // order records one.
        source: "contacts" as const,
        totalPurchases: 0,
        totalSpentKes: 0,
        lastPurchaseAt: null,
      })));
    }
    result.customersCreated = plan.create.length;
    for (let i = 0; i < plan.update.length; i += 50) {
      await Promise.all(plan.update.slice(i, i + 50).map(({ existing: match, incoming }) =>
        db.update(customers).set({
          // Never erase a name the shop already has with a blank from
          // the backup; status (incl. blacklist) always restores.
          ...(incoming.name ? { name: incoming.name } : {}),
          status: incoming.status,
        }).where(and(eq(customers.id, match.id), eq(customers.storefrontId, storefrontId))),
      ));
    }
    result.customersUpdated = plan.update.length;
  }

  if (collections.schedules) {
    const offerRows = await db.select({ offer: sellerOffers, product: catalogueProducts })
      .from(sellerOffers)
      .innerJoin(catalogueProducts, eq(sellerOffers.productId, catalogueProducts.id))
      .where(and(
        eq(sellerOffers.storefrontId, storefrontId),
        eq(catalogueProducts.ownerStorefrontId, storefrontId),
      ));
    const offerIdByKey = new Map(offerRows.map(row => [offerBackupKey(row.product.name, row.product.category), row.offer.id]));
    const pending = await db.select().from(scheduledSales)
      .where(and(eq(scheduledSales.storefrontId, storefrontId), eq(scheduledSales.status, "PENDING")));
    const offerKeyById = new Map(offerRows.map(row => [row.offer.id, offerBackupKey(row.product.name, row.product.category)]));
    const pendingKeys = new Set(pending.flatMap(sale => {
      const key = offerKeyById.get(sale.sellerOfferId);
      return key ? [`${sale.customerPhone}\n${key}\n${new Date(sale.scheduledFor).toISOString()}`] : [];
    }));
    const customerRows = await db.select().from(customers).where(eq(customers.storefrontId, storefrontId));
    const blacklistedPhones = new Set(customerRows.filter(row => row.status === "BLACKLISTED").map(row => row.phone));
    const plan = planScheduleRestore(collections.schedules, {
      offerKeys: new Set(offerIdByKey.keys()),
      pendingKeys,
      blacklistedPhones,
      now,
    });
    for (const schedule of plan.insert) {
      // Same as scheduling by hand, the customer joins the shop's list —
      // but no auto-scheduled SMS is sent for a restore.
      await ensureCustomerWithDb(db, storefrontId, schedule.customerPhone, schedule.customerName, "contacts");
    }
    for (let i = 0; i < plan.insert.length; i += 500) {
      await db.insert(scheduledSales).values(plan.insert.slice(i, i + 500).map(schedule => ({
        storefrontId,
        customerPhone: schedule.customerPhone,
        customerName: schedule.customerName,
        sellerOfferId: offerIdByKey.get(offerBackupKey(schedule.offerName, schedule.offerCategory))!,
        scheduledFor: new Date(schedule.scheduledFor),
        notes: schedule.notes,
        status: "PENDING" as const,
        blockedReason: null,
        failureReason: null,
        executedOrderId: null,
        executedAt: null,
        lastCheckedAt: null,
      })));
    }
    result.schedulesCreated = plan.insert.length;
    result.schedulesSkipped = plan.skipped.length;
  }

  return result;
}

export async function restoreSellerBackup(userId: number, input: unknown): Promise<BackupRestoreResult> {
  const access = await requireSellerStorefront(userId);
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return restoreSellerBackupWithDb(db, access.storefront.id, input);
}

/** Parse a stored permissionState JSON blob; a corrupt blob is Unknown, never an error. */
export function parseDevicePermissionState(raw: unknown): DevicePermissionState | null {
  if (typeof raw !== "string" || raw.trim() === "") return null;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object") return null;
    const validated = validateDevicePermissions(parsed);
    return validated.ok ? validated.value : null;
  } catch {
    return null;
  }
}

export async function reportDevicePermissionsWithDb(db: Database, deviceLinkId: number, input: unknown): Promise<{ success: true }> {
  const validated = validateDevicePermissions(input);
  if (!validated.ok) throw new Error(validated.error);
  // Phase 18 — Cloud Sync gates uploads: when the seller has it off, the
  // phone must not upload its permission state. The executor also skips
  // sending; this is the server-side backstop.
  const linkRows = await db.select().from(deviceLinks).where(eq(deviceLinks.id, deviceLinkId)).limit(1);
  if (!linkRows[0]) throw new Error("Device link was not found.");
  const settings = await getSellerSettingsForStorefrontWithDb(db, linkRows[0].storefrontId);
  if (!settings.cloudSync) throw new Error("Cloud sync is off for this shop — turn it on in Advanced Setup to upload permission reports.");
  const result = await db.update(deviceLinks).set({
    permissionState: JSON.stringify(validated.value),
    permissionStateUpdatedAt: new Date(),
  }).where(eq(deviceLinks.id, deviceLinkId));
  if (affectedRowCount(result) !== 1) throw new Error("Device link was not found.");
  return { success: true as const };
}

export async function reportDevicePermissions(deviceLinkId: number, input: unknown): Promise<{ success: true }> {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return reportDevicePermissionsWithDb(db, deviceLinkId, input);
}

// ---------------------------------------------------------------------------
// Phase 22 — Executor download on the dashboard + update notice (Bingwa Auto
// APK port).
//
// The executor reports the version it runs (BuildConfig.VERSION_NAME /
// VERSION_CODE) on every GET /api/device/next-job poll. The server stores
// it on the device link so the seller dashboard can compare each phone
// against the published build and show "Update available" when a phone is
// behind. This is poll metadata like lastSeenAt, not an upload: it is
// recorded even when Cloud Sync is off, because the phone still needs
// update alerts to function. A version is a pair — both parts must be
// sane or neither is stored. The row is rewritten only when the version
// actually changed, so a poll every 15s does not touch the database.
// Phones on 0.4.0 and older never report, so their version stays null
// and the dashboard shows "Unknown" instead of guessing.
// ---------------------------------------------------------------------------

export function getExecutorBuildInfo(): { versionName: string; versionCode: number } {
  const versionCode = Number.parseInt(process.env.EXECUTOR_VERSION_CODE ?? "", 10);
  return {
    versionName: (process.env.EXECUTOR_VERSION_NAME ?? "").trim() || "0.2.9",
    versionCode: Number.isSafeInteger(versionCode) && versionCode > 0 ? versionCode : 11,
  };
}

export async function reportDeviceAppVersionWithDb(
  db: Database,
  deviceLinkId: number,
  input: { versionName?: unknown; versionCode?: unknown },
): Promise<{ changed: boolean }> {
  const versionName = typeof input.versionName === "string" ? input.versionName.trim() : "";
  const versionCode = typeof input.versionCode === "number" ? input.versionCode
    : typeof input.versionCode === "string" ? Number.parseInt(input.versionCode, 10) : NaN;
  if (!versionName || versionName.length > 32 || !Number.isSafeInteger(versionCode) || versionCode < 1 || versionCode > 999999) {
    throw new Error("A valid executor version (name up to 32 characters, positive version code) is required.");
  }
  const linkRows = await db.select().from(deviceLinks).where(eq(deviceLinks.id, deviceLinkId)).limit(1);
  if (!linkRows[0]) throw new Error("Device link was not found.");
  if (linkRows[0].appVersionName === versionName && linkRows[0].appVersionCode === versionCode) {
    return { changed: false };
  }
  const result = await db.update(deviceLinks).set({
    appVersionName: versionName,
    appVersionCode: versionCode,
    appVersionUpdatedAt: new Date(),
  }).where(eq(deviceLinks.id, deviceLinkId));
  if (affectedRowCount(result) !== 1) throw new Error("Device link was not found.");
  return { changed: true };
}

export async function reportDeviceAppVersion(
  deviceLinkId: number,
  input: { versionName?: unknown; versionCode?: unknown },
): Promise<{ changed: boolean }> {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return reportDeviceAppVersionWithDb(db, deviceLinkId, input);
}

export const REVOKED_DEVICE_RETENTION_MS = 72 * 60 * 60 * 1000;

export function isExpiredRevokedDevice(row: { status: string; revokedAt?: Date | string | null; updatedAt?: Date | string | null }, now = new Date()) {
  if (row.status !== "revoked") return false;
  const revokedAt = row.revokedAt ?? row.updatedAt;
  if (!revokedAt) return false;
  const at = revokedAt instanceof Date ? revokedAt.getTime() : new Date(revokedAt).getTime();
  return Number.isFinite(at) && at <= now.getTime() - REVOKED_DEVICE_RETENTION_MS;
}

export async function purgeExpiredRevokedDeviceLinksWithDb(db: Database, storefrontId: number, now = new Date()) {
  const rows = await db.select().from(deviceLinks).where(eq(deviceLinks.storefrontId, storefrontId));
  const expired = rows.filter(row => isExpiredRevokedDevice(row, now));
  const deleteFn = (db as any).delete;
  if (typeof deleteFn === "function") {
    for (const row of expired) {
      try { await deleteFn.call(db, deviceLinks).where(eq(deviceLinks.id, row.id)); } catch { /* filtered from every list even if purge fails */ }
    }
  }
  return expired.map(row => row.id);
}

export async function getSellerExecutorStatusWithDb(db: Database, storefrontId: number) {
  await purgeExpiredRevokedDeviceLinksWithDb(db, storefrontId);
  const allRows = await db.select().from(deviceLinks).where(eq(deviceLinks.storefrontId, storefrontId)).orderBy(desc(deviceLinks.createdAt));
  const rows = allRows.filter(row => !isExpiredRevokedDevice(row));
  return {
    latest: getExecutorBuildInfo(),
    devices: rows.map(row => ({
      id: row.id,
      label: row.label,
      status: row.status,
      phoneNumber: row.phoneNumber ?? null,
      lastSeenAt: row.lastSeenAt ?? null,
      appVersionName: row.appVersionName ?? null,
      appVersionCode: row.appVersionCode ?? null,
      appVersionUpdatedAt: row.appVersionUpdatedAt ?? null,
    })),
  };
}

export async function getSellerExecutorStatus(userId: number) {
  const access = await requireSellerStorefront(userId);
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return getSellerExecutorStatusWithDb(db, access.storefront.id);
}

export async function listDevicePermissionStatesWithDb(db: Database, storefrontId: number) {
  await purgeExpiredRevokedDeviceLinksWithDb(db, storefrontId);
  const allRows = await db.select().from(deviceLinks).where(eq(deviceLinks.storefrontId, storefrontId)).orderBy(desc(deviceLinks.createdAt));
  const rows = allRows.filter(row => !isExpiredRevokedDevice(row));
  return rows.map(row => ({
    id: row.id,
    label: row.label,
    status: row.status,
    phoneNumber: row.phoneNumber ?? null,
    simLabel: row.simLabel ?? null,
    lastSeenAt: row.lastSeenAt ?? null,
    permissionState: parseDevicePermissionState(row.permissionState),
    permissionStateUpdatedAt: row.permissionStateUpdatedAt ?? null,
  }));
}

export async function listDevicePermissionStates(userId: number) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const access = await requireSellerStorefront(userId);
  return listDevicePermissionStatesWithDb(db, access.storefront.id);
}

// ---------------------------------------------------------------------------
// Phase 18 — Stored-only Advanced Setup features, made real (Bingwa Auto
// APK port).
//
// Phase 16 stored seven settings with no machinery behind them. This
// phase wires six of them up; only the sender filter stays stored-only
// (see the note at the end of this section).
//
//   Remote Control — the website drives the phone remotely (pause from
//     the Profile page, Advanced Setup settings pushed in device status).
//     When the seller turns it OFF, the website cannot control the phone:
//     the pause flag is ignored everywhere automation is handed out and
//     device status reports automationPaused=false, so the executor keeps
//     working on its own settings. Defaults to ON, which preserves the
//     behaviour sellers already have.
//   Cloud Sync — the phone's uploads to the server (contacts sync and
//     permission reports). When OFF, the server rejects both uploads
//     (and the executor skips sending). Defaults to ON, preserving
//     current behaviour. Phase 29 — a contacts sync only fills in a
//     missing name for a customer who has already bought; it never
//     creates Customer rows from the phone book.
//   Customer saving — purchasing customers' numbers are always saved
//     automatically at order creation and purchase completion. The old
//     autoSaveContacts field is retained for compatibility and forced on.
//   Resolve Masked Numbers — a masked query (07123***456) in customer or
//     transaction search resolves against the shop's customers by visible
//     prefix AND suffix, only when exactly one customer matches.
//   Welcome SMS — one SMS per new customer, ever, queued through the
//     Phase 14 Bulk SMS machinery when a customer is first created by a
//     completed purchase. Phase 29 — a contacts sync never creates a
//     customer, so it never triggers a welcome SMS either.
//   Global Auto-Confirmation SMS — one SMS per order, ever, queued only
//     after DELIVERY is confirmed (executor reports DELIVERED, or the
//     seller marks the order delivered by hand). Never on payment alone:
//     on 2026-12-11 a verified payment queued "Confirmed! You have
//     received 250MB" while the bundle was never delivered. When the
//     executor reports UNKNOWN, the customer instead gets one plain
//     "we're checking your order" SMS (kind CHECKING, also once per
//     order) — it never claims a delivery. Both messages are gated by
//     the shop's globalAutoConfirmationSms switch.
//   Sender filter — STILL STORED-ONLY. Payments arrive as Daraja C2B
//     callbacks, which carry no sender ID, and the executor does not
//     observe SMS (no RECEIVE_SMS receiver, no SMS intake endpoint), so
//     there is no sender to filter. Building an SMS payment-detection
//     path would be a new payment-confirmation channel that cannot be
//     verified here (no real SMS, Kotlin uncompiled); the filter stays
//     labelled until that path exists.
// ---------------------------------------------------------------------------

export type AutoSmsKind = "WELCOME" | "CONFIRMATION" | "CHECKING" | "FAILED" | "UNAVAILABLE" | "DISABLED" | "ALREADY_RECOMMENDED" | "AUTO_SCHEDULED";

/** The APK's standard confirmation text (offers__4.json), with {bundle} filled in from the order. Sent only after delivery is confirmed. */
export const CONFIRMATION_SMS_TEMPLATE = "Confirmed! You have received {bundle}. Thank you for choosing us.";

/**
 * Phase 29 — the honest message for an UNKNOWN fulfilment outcome.
 * The payment was verified but the executor could not confirm the
 * bundle arrived, so this says only that the order is being checked.
 * It never claims a delivery. {bundle} is filled in from the order.
 */
export const ORDER_CHECKING_SMS_TEMPLATE = "We have received your payment for {bundle}. We are checking your order and will confirm once your bundle is sent. Thank you for choosing us.";

/** Whether the website may control this shop's executor phone remotely. */
export async function isRemoteControlEnabledWithDb(db: Database, storefrontId: number): Promise<boolean> {
  return (await getSellerSettingsForStorefrontWithDb(db, storefrontId)).remoteControl;
}

/**
 * Whether automation is effectively paused for this shop: the seller
 * paused it (Phase 17) AND Remote Control is on. With Remote Control
 * off, the website cannot pause the phone — the flag is ignored and the
 * executor keeps working on local control.
 */
export async function isAutomationPausedEffectiveWithDb(db: Database, storefrontId: number): Promise<boolean> {
  if (!(await isAutomationPausedWithDb(db, storefrontId))) return false;
  return isRemoteControlEnabledWithDb(db, storefrontId);
}

/**
 * Queue one automatic SMS through the Phase 14 Bulk SMS machinery: a
 * QUEUED campaign with a single recipient, which the executor sends on
 * its next idle poll (SIM Auto, no subscription gate — same as Bulk SMS;
 * a paused shop's batch is withheld by nextBulkSmsBatchWithDb until it
 * resumes). Idempotent per (storefront, kind, targetKey): a second call
 * for the same target returns the existing campaign instead of queueing
 * a duplicate. A blacklisted customer never receives an automatic SMS.
 * Returns the campaign id, or null when nothing was queued.
 */
export async function queueAutoSmsWithDb(
  db: Database,
  storefrontId: number,
  kind: AutoSmsKind,
  targetKey: string,
  phoneInput: string,
  message: string,
  // Phase 52 — SIM customer messages are sent from ("For all plans"
  // override resolved by callers; AUTO = executor's default line).
  simSlot: BulkSmsSimSlot = "AUTO",
): Promise<{ queued: boolean; campaignId: number | null }> {
  const phone = normalizeKenyanPhoneInput(phoneInput);
  if (!phone) return { queued: false, campaignId: null };
  const existing = await db.select().from(sellerAutoSms)
    .where(and(
      eq(sellerAutoSms.storefrontId, storefrontId),
      eq(sellerAutoSms.kind, kind),
      eq(sellerAutoSms.targetKey, targetKey),
    ))
    .limit(1);
  if (existing[0]) return { queued: false, campaignId: Number(existing[0].campaignId) };
  const customerRows = await db.select().from(customers)
    .where(and(eq(customers.storefrontId, storefrontId), eq(customers.phone, phone)))
    .limit(1);
  if (customerRows[0]?.status === "BLACKLISTED") return { queued: false, campaignId: null };
  const checked = validateBulkSmsMessage(message);
  if (!checked.ok) return { queued: false, campaignId: null };
  const insertedCampaign = await db.insert(bulkSmsCampaigns).values({
    storefrontId,
    message: checked.message,
    templateKey: kind,
    recipientFilter: "MANUAL",
    recipientCount: 1,
    blacklistedExcluded: 0,
    simSlot,
    status: "QUEUED",
    sentCount: 0,
    failedCount: 0,
  });
  const campaignId = Number(insertedCampaign[0].insertId);
  try {
    await db.insert(bulkSmsRecipients).values({
      campaignId,
      customerId: customerRows[0]?.id ?? null,
      phone,
      status: "PENDING",
    });
    await db.insert(sellerAutoSms).values({
      storefrontId,
      kind,
      targetKey,
      campaignId,
      phone,
    });
  } catch (error) {
    // A duplicate key means a concurrent caller queued the same SMS
    // first — the unique index is the backstop, so treat it as done.
    if (!isDuplicateKeyError(error)) throw error;
    return { queued: false, campaignId };
  }
  return { queued: true, campaignId };
}

/** Queue the Welcome SMS for a customer — once per customer, ever. */
export async function queueWelcomeSmsWithDb(
  db: Database,
  storefrontId: number,
  phone: string,
  text: string,
): Promise<{ queued: boolean; campaignId: number | null }> {
  const canonical = normalizeKenyanPhoneInput(phone);
  if (!canonical) return { queued: false, campaignId: null };
  const settings = await getSellerSettingsForStorefrontWithDb(db, storefrontId);
  const simSlot = settings.globalMessageSim === "PLAN" ? "AUTO" : settings.globalMessageSim;
  return queueAutoSmsWithDb(db, storefrontId, "WELCOME", canonical, canonical, text, simSlot);
}

/**
 * Queue the global auto-confirmation SMS for an order — once per order,
 * ever. Only call after DELIVERY is confirmed (executor reports
 * DELIVERED, or the seller marks the order delivered by hand); the
 * caller is responsible for that, this function only checks the shop's
 * toggle. A verified payment alone must never call this — see Phase 29.
 * The message uses the offer's own confirmation template when the
 * offer has one enabled, otherwise the APK's standard confirmation
 * text, with {bundle} filled in from the order.
 */
export async function queueOrderConfirmationSmsWithDb(
  db: Database,
  storefrontId: number,
  orderId: number,
): Promise<{ queued: boolean; campaignId: number | null }> {
  const settings = await getSellerSettingsForStorefrontWithDb(db, storefrontId);
  if (!settings.globalAutoConfirmationSms) return { queued: false, campaignId: null };
  const orderRows = await db.select().from(orders).where(and(eq(orders.id, orderId), eq(orders.storefrontId, storefrontId))).limit(1);
  const order = orderRows[0];
  if (!order) return { queued: false, campaignId: null };
  const itemRows = await db.select().from(orderItems).where(eq(orderItems.orderId, orderId)).limit(1);
  const item = itemRows[0];
  const bundleName = item?.productNameSnapshot?.trim() || "your bundle";
  let template = CONFIRMATION_SMS_TEMPLATE;
  if (item?.offerId) {
    const offerRows = await db.select().from(sellerOffers).where(eq(sellerOffers.id, item.offerId)).limit(1);
    const offer = offerRows[0];
    if (offer?.confirmationSmsEnabled && offer.confirmationSmsTemplate?.trim()) {
      template = offer.confirmationSmsTemplate;
    }
  }
  const message = renderSmsTemplate(template, { bundle: bundleName });
  // Phase 52 — customer-messages SIM: global override wins, else the
  // plan's confirmation SIM, else AUTO.
  let planSim: "SIM1" | "SIM2" | null = null;
  if (item?.offerId) {
    const offerRows = await db.select().from(sellerOffers).where(eq(sellerOffers.id, item.offerId)).limit(1);
    planSim = offerRows[0]?.confirmationSmsSimSlot ?? null;
  }
  const simSlot = settings.globalMessageSim !== "PLAN" ? settings.globalMessageSim : (planSim ?? "AUTO");
  return queueAutoSmsWithDb(db, storefrontId, "CONFIRMATION", `order:${orderId}`, order.receivingPhone, message, simSlot);
}

/**
 * Phase 29 — queue the honest "we're checking your order" SMS for an
 * order whose fulfilment outcome came back UNKNOWN — once per order,
 * ever, and only while the shop's global auto-confirmation SMS switch
 * is on. It uses its own CHECKING kind (and the migration-0026 enum
 * value) so it can never consume the CONFIRMATION guard: when the
 * order is later delivered, the delivery confirmation still goes out.
 */
export async function queueOrderCheckingSmsWithDb(
  db: Database,
  storefrontId: number,
  orderId: number,
): Promise<{ queued: boolean; campaignId: number | null }> {
  const settings = await getSellerSettingsForStorefrontWithDb(db, storefrontId);
  if (!settings.globalAutoConfirmationSms) return { queued: false, campaignId: null };
  const orderRows = await db.select().from(orders).where(and(eq(orders.id, orderId), eq(orders.storefrontId, storefrontId))).limit(1);
  const order = orderRows[0];
  if (!order) return { queued: false, campaignId: null };
  const itemRows = await db.select().from(orderItems).where(eq(orderItems.orderId, orderId)).limit(1);
  const bundleName = itemRows[0]?.productNameSnapshot?.trim() || "your bundle";
  const message = renderSmsTemplate(ORDER_CHECKING_SMS_TEMPLATE, { bundle: bundleName });
  const simSlot = settings.globalMessageSim === "PLAN" ? "AUTO" : settings.globalMessageSim;
  return queueAutoSmsWithDb(db, storefrontId, "CHECKING", `order:${orderId}`, order.receivingPhone, message, simSlot);
}

export type OutcomeSmsKind = "FAILED" | "UNAVAILABLE" | "DISABLED" | "ALREADY_RECOMMENDED" | "AUTO_SCHEDULED";

/**
 * Phase 47 — queue a customer outcome message (failed / unavailable /
 * disabled / already-recommended / auto-scheduled), once per target,
 * only when the seller enabled that outcome. Defaults are off, so this
 * changes nothing until a seller opts in. Never claims a delivery.
 */
export async function queueOutcomeSmsWithDb(
  db: Database,
  storefrontId: number,
  kind: OutcomeSmsKind,
  targetKey: string,
  phone: string,
  vars: { bundle?: string | null; amount?: string | number | null; date?: string | null } = {},
): Promise<{ queued: boolean; campaignId: number | null }> {
  const settings = await getSellerSettingsForStorefrontWithDb(db, storefrontId);
  const config = {
    FAILED: [settings.failedSms, settings.failedSmsText],
    UNAVAILABLE: [settings.unavailableSms, settings.unavailableSmsText],
    DISABLED: [settings.disabledSms, settings.disabledSmsText],
    ALREADY_RECOMMENDED: [settings.alreadyRecommendedSms, settings.alreadyRecommendedSmsText],
    AUTO_SCHEDULED: [settings.autoScheduledSms, settings.autoScheduledSmsText],
  }[kind] as [boolean, string];
  if (!config[0] || !config[1].trim()) return { queued: false, campaignId: null };
  const shopRows = await db.select().from(storefronts).where(eq(storefronts.id, storefrontId)).limit(1);
  const message = renderSmsTemplate(config[1], {
    bundle: vars.bundle ?? "your bundle",
    amount: vars.amount ?? null,
    phone,
    date: vars.date ?? null,
    shopName: shopRows[0]?.name ?? null,
  });
  const simSlot = settings.globalMessageSim === "PLAN" ? "AUTO" : settings.globalMessageSim;
  return queueAutoSmsWithDb(db, storefrontId, kind, targetKey, phone, message, simSlot);
}

// ---------------------------------------------------------------------------
// Phase 17 — Support & Help + Profile (Bingwa Auto APK port).
//
// The APK's Profile screen signs out and pauses automation; the repo's
// sign-out used to end only the web session while the executor kept
// dialling on its pairing token. The pause is a persisted flag on the
// storefront, checked everywhere automation is handed out:
// claimNextDeviceJob (USSD), nextBulkSmsBatchWithDb (Bulk SMS) and
// promoteDueScheduledSalesWithDb (scheduled sales stay PENDING while
// paused — they are never failed or cancelled by a pause). Resuming is
// an explicit action on the Profile page (or the Dashboard banner);
// signing back in alone never re-enables automation, so a seller who
// signed out on a shared computer does not silently restart dialling.
// The header's generic "Sign out" still ends only the session; only the
// Profile page's "Sign out & pause automation" sets the flag — see
// docs/phases/PHASE-17-SUPPORT-PROFILE.md.
// ---------------------------------------------------------------------------

export async function isAutomationPausedWithDb(db: Database, storefrontId: number): Promise<boolean> {
  const rows = await db.select().from(storefronts).where(eq(storefronts.id, storefrontId)).limit(1);
  return Boolean(rows[0]?.automationPaused);
}

export type SellerProfile = {
  user: { name: string | null; email: string | null };
  storefront: {
    id: number;
    name: string;
    organization: string | null;
    slug: string;
    contactEmail: string | null;
    supportPhone: string | null;
    tillNumber: string | null;
    c2bShortcode: string | null;
    status: string;
    automationPaused: boolean;
    automationPausedAt: Date | null;
  };
  activeDeviceCount: number;
};

export async function getSellerProfileWithDb(db: Database, storefrontId: number, userId: number): Promise<SellerProfile> {
  const [storefrontRows, userRows, links] = await Promise.all([
    db.select().from(storefronts).where(eq(storefronts.id, storefrontId)).limit(1),
    db.select().from(users).where(eq(users.id, userId)).limit(1),
    db.select().from(deviceLinks).where(eq(deviceLinks.storefrontId, storefrontId)),
  ]);
  const storefront = storefrontRows[0];
  if (!storefront) throw new Error("Storefront was not found.");
  const user = userRows[0];
  return {
    user: { name: user?.name ?? null, email: user?.email ?? null },
    storefront: {
      id: storefront.id,
      name: storefront.name,
      organization: storefront.organization ?? null,
      slug: storefront.slug,
      contactEmail: storefront.contactEmail ?? null,
      supportPhone: storefront.supportPhone ?? null,
      tillNumber: storefront.tillNumber ?? null,
      c2bShortcode: storefront.c2bShortcode ?? null,
      status: storefront.status,
      automationPaused: Boolean(storefront.automationPaused),
      automationPausedAt: storefront.automationPausedAt ?? null,
    },
    activeDeviceCount: links.filter(link => link.status === "active").length,
  };
}

export async function getSellerProfile(userId: number): Promise<SellerProfile> {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const access = await requireSellerStorefront(userId);
  return getSellerProfileWithDb(db, access.storefront.id, userId);
}

export async function setAutomationPausedWithDb(
  db: Database,
  storefrontId: number,
  paused: boolean,
  now = new Date(),
): Promise<{ automationPaused: boolean; automationPausedAt: Date | null }> {
  await db.update(storefronts).set({
    automationPaused: paused,
    automationPausedAt: paused ? now : null,
  }).where(eq(storefronts.id, storefrontId));
  return { automationPaused: paused, automationPausedAt: paused ? now : null };
}

export async function setAutomationPaused(userId: number, paused: boolean): Promise<{ automationPaused: boolean; automationPausedAt: Date | null }> {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const access = await requireSellerStorefront(userId);
  return setAutomationPausedWithDb(db, access.storefront.id, paused);
}

export async function getSetupGuideWithDb(db: Database, storefrontId: number): Promise<SetupGuide> {
  const [storefrontRows, links, offers, ussdAccess] = await Promise.all([
    db.select().from(storefronts).where(eq(storefronts.id, storefrontId)).limit(1),
    db.select().from(deviceLinks).where(eq(deviceLinks.storefrontId, storefrontId)),
    db.select().from(sellerOffers).where(eq(sellerOffers.storefrontId, storefrontId)),
    getUssdAccessForStorefrontWithDb(db, storefrontId),
  ]);
  const storefront = storefrontRows[0];
  if (!storefront) throw new Error("Storefront was not found.");
  const reported = links
    .filter(link => link.permissionStateUpdatedAt)
    .sort((a, b) => new Date(b.permissionStateUpdatedAt!).getTime() - new Date(a.permissionStateUpdatedAt!).getTime());
  const latestState = reported.length > 0 ? parseDevicePermissionState(reported[0].permissionState) : null;
  return computeSetupGuide({
    executorPaired: links.some(link => link.status === "active"),
    permissionsReported: reported.length > 0,
    accessibilityGranted: latestState?.accessibility ?? null,
    catalogueCount: offers.length,
    canUseUssd: ussdAccess.canUseUssd,
    c2bShortcodeSet: Boolean(storefront.c2bShortcode?.trim()),
    tillSet: Boolean(storefront.tillNumber?.trim()),
  });
}

export async function getSetupGuide(userId: number): Promise<SetupGuide> {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const access = await requireSellerStorefront(userId);
  return getSetupGuideWithDb(db, access.storefront.id);
}

export type DeviceJobReport = {
  status: "DELIVERED" | "FAILED" | "UNKNOWN";
  message: string | null;
  receipt: string | null;
};

export async function reportDeviceJob(deviceLinkId: number, attemptKey: string, report: DeviceJobReport) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return reportDeviceJobWithDb(db, deviceLinkId, attemptKey, report);
}

export async function reportDeviceJobWithDb(db: Database, deviceLinkId: number, attemptKey: string, report: DeviceJobReport) {
  const linkRows = await db.select().from(deviceLinks).where(and(eq(deviceLinks.id, deviceLinkId), eq(deviceLinks.status, "active"))).limit(1);
  if (!linkRows[0]) throw new Error("Device link is not active.");
  const attemptRows = await db.select().from(fulfillmentAttempts).where(eq(fulfillmentAttempts.attemptKey, attemptKey)).limit(1);
  const attempt = attemptRows[0];
  if (!attempt || attempt.deviceLinkId !== deviceLinkId) throw new Error("Attempt was not claimed by this device.");
  if (attempt.status === "DELIVERED" || attempt.status === "FAILED" || attempt.status === "MANUAL_REVIEW") {
    return { reused: true as const, status: attempt.status };
  }
  const orderRows = await db.select().from(orders).where(eq(orders.id, attempt.orderId)).limit(1);
  const order = orderRows[0];
  if (!order) throw new Error("Order not found.");
  const itemRows = await db.select().from(orderItems).where(eq(orderItems.orderId, order.id)).limit(1);
  const offerRows = itemRows[0]?.offerId ? await db.select().from(sellerOffers).where(eq(sellerOffers.id, itemRows[0].offerId)).limit(1) : [];
  const offer = offerRows[0];
  const attemptCountRows = await db.select({ count: count() }).from(fulfillmentAttempts).where(eq(fulfillmentAttempts.orderId, order.id));
  const attemptsSoFar = Number(attemptCountRows[0]?.count ?? 1);

  if (report.status === "DELIVERED") {
    await db.transaction(async tx => {
      await tx.update(fulfillmentAttempts).set({ status: "DELIVERED", providerReference: report.receipt ?? attempt.providerReference, errorMessage: report.message }).where(eq(fulfillmentAttempts.id, attempt.id));
      await tx.update(orders).set({ status: "FULFILLED", fulfillmentStatus: "SUCCESS" }).where(eq(orders.id, order.id));
    });
    // Phase 28 — consume the reservation this job held (if any), so
    // the token leaves the wallet exactly once. A settle failure must
    // never un-deliver the order; the debit below settles a HELD
    // reservation itself as a backstop.
    try {
      await settleReservation(db, attempt.storefrontId, attemptKey);
    } catch (error) {
      console.error("[USSD tokens] Reservation settlement failed after delivery:", error instanceof Error ? error.message : error);
    }
    // Phase 12: one USSD token per delivered execution, unless a time
    // subscription covered it. A debit failure must never un-deliver the
    // order, so it is logged and the delivery still stands.
    try {
      await debitUssdTokenForAttemptWithDb(db, attempt.storefrontId, attemptKey);
    } catch (error) {
      console.error("[USSD tokens] Token debit failed after delivery:", error instanceof Error ? error.message : error);
    }
    // Phase 29 — delivery is confirmed, so now (and only now) the
    // customer gets the confirmation SMS, once per order, when the
    // shop has the global auto-confirmation SMS switch on. An SMS
    // failure must never un-deliver the order.
    try {
      await queueOrderConfirmationSmsWithDb(db, attempt.storefrontId, order.id);
    } catch (error) {
      console.error("[auto-sms] confirmation SMS queueing failed after delivery", error);
    }
    return { reused: false as const, status: "DELIVERED" as const };
  }

  if (report.status === "UNKNOWN") {
    await db.transaction(async tx => {
      await tx.update(fulfillmentAttempts).set({ status: "UNKNOWN", errorMessage: report.message ?? "USSD outcome could not be confirmed." }).where(eq(fulfillmentAttempts.id, attempt.id));
      await tx.update(orders).set({ status: "MANUAL_REVIEW", fulfillmentStatus: "UNKNOWN" }).where(eq(orders.id, order.id));
    });
    // Phase 28 — the outcome is unknown, so the held token goes back:
    // the seller is never charged for a delivery that did not happen.
    // A release failure is logged; the Phase 2 recovery job releases
    // reservations whose lease has expired.
    try {
      await releaseReservation(db, attempt.storefrontId, attemptKey);
    } catch (error) {
      console.error("[USSD tokens] Reservation release failed after unknown outcome:", error instanceof Error ? error.message : error);
    }
    // Phase 29 — the customer was told nothing yet, and must not be
    // told the bundle arrived: send the plain "we're checking your
    // order" SMS instead, once per order, when the shop has the global
    // auto-confirmation SMS switch on. It never claims a delivery.
    try {
      await queueOrderCheckingSmsWithDb(db, attempt.storefrontId, order.id);
    } catch (error) {
      console.error("[auto-sms] checking SMS queueing failed after unknown outcome", error);
    }
    return { reused: false as const, status: "UNKNOWN" as const };
  }

  // Phase 16 — the shop's Advanced Setup auto-retry switch and cap apply
  // on top of the per-offer limit: retries happen only when the offer
  // allows them AND the shop allows them, and never more than the
  // smaller of the two limits. Defaults (on, cap 5) preserve the old
  // behaviour exactly.
  const shopSettings = await getSellerSettingsForStorefrontWithDb(db, attempt.storefrontId);
  // Phase 52 — "For all plans" auto-retry overrides the plan's switch
  // (ON retries even if the plan is off, OFF never retries); the shop
  // master switch/cap still applies on top. PLAN = previous behaviour.
  const maxRetries = resolveRetryCap({
    globalAutoRetry: shopSettings.globalAutoRetry,
    planAutoRetry: offer?.autoRetry ?? false,
    planAutoRetryMax: offer?.autoRetryMax ?? 0,
    shopAutoRetry: shopSettings.autoRetry,
    shopAutoRetryMax: shopSettings.autoRetryMax,
  });
  const willRetry = attemptsSoFar <= maxRetries;
  await db.transaction(async tx => {
    await tx.update(fulfillmentAttempts).set({ status: "FAILED", errorMessage: report.message ?? "USSD execution failed." }).where(eq(fulfillmentAttempts.id, attempt.id));
    if (willRetry) {
      await tx.insert(fulfillmentAttempts).values({
        orderId: order.id,
        storefrontId: attempt.storefrontId,
        attemptKey: `device-${order.id}-${attemptsSoFar + 1}`,
        provider: DEVICE_USSD_PROVIDER,
        status: "PENDING",
        retryCount: attemptsSoFar,
      });
      await tx.update(orders).set({ status: "FULFILLMENT_QUEUED", fulfillmentStatus: "QUEUED" }).where(eq(orders.id, order.id));
    } else {
      await tx.update(orders).set({ status: "FAILED", fulfillmentStatus: "FAILED" }).where(eq(orders.id, order.id));
    }
  });
  // Phase 28 — a failed execution gives its held token back, whether
  // or not a retry is queued (the retry is a new attempt with its own
  // reservation when it is claimed).
  try {
    await releaseReservation(db, attempt.storefrontId, attemptKey);
  } catch (error) {
    console.error("[USSD tokens] Reservation release failed after failure:", error instanceof Error ? error.message : error);
  }
  // Phase 47 — final failure (no retry left): tell the customer, once
  // per order, if the seller enabled outcome messages. An executor
  // report that the bundle is already active/recommended today gets
  // the already-recommended message instead of the generic failure.
  if (!willRetry) {
    try {
      const alreadyActive = /already\s+(recommended|subscribed|active|has)/i.test(report.message ?? "");
      await queueOutcomeSmsWithDb(
        db, attempt.storefrontId,
        alreadyActive ? "ALREADY_RECOMMENDED" : "FAILED",
        `order:${order.id}`, order.receivingPhone,
        { bundle: itemRows[0]?.productNameSnapshot ?? null, amount: order.totalKes },
      );
    } catch (error) {
      console.error("[auto-sms] outcome SMS queueing failed after final failure", error);
    }
  }
  return { reused: false as const, status: "FAILED" as const, retried: willRetry };
}

// ---------------------------------------------------------------------------
// Phase 29 — Manual-review resolution.
//
// Until now an order in MANUAL_REVIEW had no way out: the seller could
// only watch it. Two explicit seller actions resolve it, both gated on
// a VERIFIED (SUCCESS) payment — an order whose payment was never
// verified can neither be retried nor marked delivered, so no bundle
// is ever sent for money that did not arrive. There is no refund
// mechanism: the money sits in the seller's Till, and neither action
// touches it.
// ---------------------------------------------------------------------------

async function loadResolvableOrderWithDb(db: Database, storefrontId: number, orderId: number) {
  const orderRows = await db.select().from(orders)
    .where(and(eq(orders.id, orderId), eq(orders.storefrontId, storefrontId))).limit(1);
  const order = orderRows[0];
  if (!order) throw new Error("Order not found.");
  if (order.status !== "MANUAL_REVIEW" && order.status !== "FAILED") {
    throw new Error("Only an order in manual review or failed can be resolved.");
  }
  const paymentRows = await db.select().from(paymentTransactions)
    .where(eq(paymentTransactions.orderId, orderId)).orderBy(desc(paymentTransactions.createdAt));
  const paid = paymentRows.find(row => row.state === "SUCCESS");
  if (!paid) throw new Error("This order has no verified payment, so it cannot be resolved yet.");
  return order;
}

/**
 * Retry fulfilment for a MANUAL_REVIEW / FAILED order: the order goes
 * back to PAID and a fresh device attempt is queued. The new attempt
 * reserves its own token when the executor claims it, exactly like a
 * first attempt — the previous reservation was already released when
 * the outcome came back unknown or failed, so the seller is never
 * charged twice for the same delivery. The customer is never charged
 * again: this re-queues fulfilment, it does not start a new payment.
 */
export async function retryManualReviewOrderWithDb(
  db: Database,
  storefrontId: number,
  orderId: number,
): Promise<{ orderId: number; publicId: string; queued: boolean; reused: boolean; attemptKey: string | null; reason?: string }> {
  const order = await loadResolvableOrderWithDb(db, storefrontId, orderId);
  const previousStatus = order.status;
  const previousFulfillment = order.fulfillmentStatus;
  await db.update(orders).set({ status: "PAID" }).where(eq(orders.id, orderId));
  try {
    const queued = await queueDeviceFulfilmentForOrderWithDb(db, orderId);
    if ("reason" in queued) {
      return { orderId, publicId: order.publicId, queued: false, reused: false, attemptKey: null, reason: queued.reason };
    }
    return { orderId, publicId: order.publicId, queued: queued.queued, reused: queued.reused, attemptKey: queued.attemptKey };
  } catch (error) {
    // Nothing was queued: put the order back where it was instead of
    // leaving it PAID with no attempt behind it.
    await db.update(orders).set({ status: previousStatus, fulfillmentStatus: previousFulfillment }).where(eq(orders.id, orderId));
    throw error;
  }
}

export async function retryManualReviewOrder(userId: number, orderId: number) {
  const access = await requireSellerStorefront(userId);
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return retryManualReviewOrderWithDb(db, access.storefront.id, orderId);
}

/**
 * Mark a MANUAL_REVIEW / FAILED order delivered by hand: the seller
 * has confirmed themselves that the bundle reached the customer. No
 * token is charged — the held reservation was already released when
 * the outcome came back unknown or failed — and the delivery
 * confirmation SMS goes out now (once per order, toggle-gated), since
 * delivery is finally confirmed. Who marked it and when is recorded
 * on the order. Any still-open attempt for the order is closed as
 * MANUAL_REVIEW so a late executor report for it cannot un-deliver
 * the order or dial it again.
 */
export async function markOrderDeliveredWithDb(
  db: Database,
  storefrontId: number,
  userId: number,
  orderId: number,
  now = new Date(),
): Promise<{ orderId: number; publicId: string; status: string; fulfillmentStatus: string; manualDeliveredAt: Date }> {
  const order = await loadResolvableOrderWithDb(db, storefrontId, orderId);
  const attemptRows = await db.select().from(fulfillmentAttempts)
    .where(eq(fulfillmentAttempts.orderId, orderId)).orderBy(desc(fulfillmentAttempts.id)).limit(1);
  const attempt = attemptRows[0];
  await db.transaction(async tx => {
    await tx.update(orders).set({
      status: "FULFILLED",
      fulfillmentStatus: "SUCCESS",
      manualDeliveredByUserId: userId,
      manualDeliveredAt: now,
    }).where(eq(orders.id, orderId));
    if (attempt && (attempt.status === "UNKNOWN" || attempt.status === "FAILED" || attempt.status === "PENDING" || attempt.status === "PROCESSING")) {
      await tx.update(fulfillmentAttempts).set({
        status: "MANUAL_REVIEW",
        errorMessage: `Seller confirmed delivery on ${now.toISOString()}.`,
      }).where(eq(fulfillmentAttempts.id, attempt.id));
    }
  });
  try {
    await queueOrderConfirmationSmsWithDb(db, storefrontId, orderId);
  } catch (error) {
    console.error("[auto-sms] confirmation SMS queueing failed after manual delivery", error);
  }
  return { orderId, publicId: order.publicId, status: "FULFILLED", fulfillmentStatus: "SUCCESS", manualDeliveredAt: now };
}

export async function markOrderDelivered(userId: number, orderId: number) {
  const access = await requireSellerStorefront(userId);
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return markOrderDeliveredWithDb(db, access.storefront.id, userId, orderId);
}

/** The order detail a seller needs to resolve it from the track-order view: the public status plus the seller-only resolution fields. */
export async function getSellerOrderForResolutionWithDb(db: Database, storefrontId: number, publicId: string) {
  const orderRows = await db.select().from(orders)
    .where(and(eq(orders.publicId, publicId), eq(orders.storefrontId, storefrontId))).limit(1);
  const order = orderRows[0];
  if (!order) throw new Error("Order not found.");
  const [items, payments, attempts] = await Promise.all([
    db.select().from(orderItems).where(eq(orderItems.orderId, order.id)),
    db.select().from(paymentTransactions).where(eq(paymentTransactions.orderId, order.id)).orderBy(desc(paymentTransactions.createdAt)).limit(1),
    db.select().from(fulfillmentAttempts).where(eq(fulfillmentAttempts.orderId, order.id)),
  ]);
  const latestAttempt = latestFulfillmentAttempt(attempts);
  return {
    id: order.id,
    publicId: order.publicId,
    status: order.status,
    fulfillmentStatus: order.fulfillmentStatus,
    totalKes: order.totalKes,
    createdAt: order.createdAt,
    manualDeliveredByUserId: order.manualDeliveredByUserId ?? null,
    manualDeliveredAt: order.manualDeliveredAt ?? null,
    paymentState: payments[0]?.state ?? null,
    // Phase 29 — the exact screen the executor phone last saw, so the
    // seller can see why fulfilment failed before deciding.
    latestAttempt: latestAttempt ? { attemptKey: latestAttempt.attemptKey, status: latestAttempt.status, errorMessage: latestAttempt.errorMessage ?? null } : null,
    items: items.map(item => ({ productName: item.productNameSnapshot, quantity: item.quantity })),
  };
}

export async function getSellerOrderForResolution(userId: number, publicId: string) {
  const access = await requireSellerStorefront(userId);
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return getSellerOrderForResolutionWithDb(db, access.storefront.id, publicId);
}

export async function getDeviceStatus(deviceLinkId: number) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return getDeviceStatusWithDb(db, deviceLinkId);
}

export async function getDeviceStatusWithDb(db: Database, deviceLinkId: number) {
  const linkRows = await db.select().from(deviceLinks).where(eq(deviceLinks.id, deviceLinkId)).limit(1);
  const link = linkRows[0];
  if (!link) throw new Error("Device link was not found.");
  const storefrontRows = await db.select().from(storefronts).where(eq(storefronts.id, link.storefrontId)).limit(1);
  const storefront = storefrontRows[0];
  if (!storefront) throw new Error("Storefront was not found.");
  const scope = and(
    eq(fulfillmentAttempts.storefrontId, link.storefrontId),
    eq(fulfillmentAttempts.provider, DEVICE_USSD_PROVIDER),
  );
  const [pending, processing, delivered, failed, recentRows] = await Promise.all([
    db.select({ count: count() }).from(fulfillmentAttempts).where(and(scope, eq(fulfillmentAttempts.status, "PENDING"))),
    db.select({ count: count() }).from(fulfillmentAttempts).where(and(scope, eq(fulfillmentAttempts.status, "PROCESSING"))),
    db.select({ count: count() }).from(fulfillmentAttempts).where(and(scope, eq(fulfillmentAttempts.status, "DELIVERED"))),
    db.select({ count: count() }).from(fulfillmentAttempts).where(and(scope, eq(fulfillmentAttempts.status, "FAILED"))),
    db.select({ attempt: fulfillmentAttempts, order: orders })
      .from(fulfillmentAttempts)
      .innerJoin(orders, eq(fulfillmentAttempts.orderId, orders.id))
      .where(scope)
      .orderBy(desc(fulfillmentAttempts.id))
      .limit(6),
  ]);
  const ussdAccess = await getUssdAccessForStorefrontWithDb(db, link.storefrontId);
  // Phase 29 — the executor token card shows available vs held, so the
  // seller can see at a glance what is spendable right now.
  const tokenAvailability = await getTokenAvailability(db, link.storefrontId);
  const settings = await getSellerSettingsForStorefrontWithDb(db, link.storefrontId);
  return {
    storefront: { name: storefront.name, slug: storefront.slug, status: storefront.status },
    device: { label: link.label, phoneNumber: link.phoneNumber, simLabel: link.simLabel, lastSeenAt: link.lastSeenAt },
    ussdAccess: {
      canUseUssd: ussdAccess.canUseUssd,
      accessReason: ussdAccess.accessReason,
      tokenBalance: ussdAccess.tokenBalance,
      reservedTokens: tokenAvailability.reserved,
      availableTokens: tokenAvailability.available,
      activeSubscription: ussdAccess.activeSubscription ? { planCode: ussdAccess.activeSubscription.planCode, expiresAt: ussdAccess.activeSubscription.expiresAt } : null,
    },
    counts: {
      pending: Number(pending[0]?.count ?? 0),
      processing: Number(processing[0]?.count ?? 0),
      delivered: Number(delivered[0]?.count ?? 0),
      failed: Number(failed[0]?.count ?? 0),
    },
    recent: recentRows.map(row => ({
      orderReference: row.order.publicId,
      status: row.attempt.status,
      updatedAt: row.attempt.updatedAt,
    })),
    // Phase 13: the executor polls this status; a pending contacts-sync
    // request tells it to read device contacts and POST them to
    // /api/device/contacts-sync.
    contactsSyncRequested: Boolean(storefront.contactsSyncRequestedAt),
    contactsLastSyncedAt: storefront.contactsLastSyncedAt ?? null,
    // Phase 17 — the executor shows "Automation paused" and stops
    // claiming jobs while the seller has paused automation from the
    // Profile page; sign-in alone never clears this.
    // Phase 18 — only effective while Remote Control is on: with it off,
    // the website cannot pause the phone, so the executor is told it is
    // not paused.
    automationPaused: Boolean(storefront.automationPaused) && settings.remoteControl,
    // Phase 16 — the executor reads its shop's Advanced Setup settings
    // from this status (USSD timeout, SIM, speed, delay after payment,
    // keep screen on) and applies them on the phone.
    settings,
    // Phase 49 — OFFERS auto-reply text (published plans + how to pay),
    // or disabled. The phone caches the last text so a reply still goes
    // out while it is briefly offline. The Eddy Pay token inside
    // settings is masked; the full value never reaches the phone.
    offersReply: await getOffersReplyForStorefrontWithDb(db, link.storefrontId),
  };
}

export async function updateDeviceLinkLine(deviceLinkId: number, input: { phoneNumber: string; simLabel?: string | null }) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const result = await db.update(deviceLinks)
    .set({ phoneNumber: input.phoneNumber.trim(), simLabel: input.simLabel?.trim() || null })
    .where(and(eq(deviceLinks.id, deviceLinkId), eq(deviceLinks.status, "active")));
  if (affectedRowCount(result) !== 1) throw new Error("Device link is not active.");
  return { success: true } as const;
}

export type DeviceSecurityConfirmation = {
  password?: string;
  emailCode?: string;
  passkey?: {
    credentialId: string;
    challenge: string;
    clientDataJSON: string;
    authenticatorData: string;
    signature: string;
  };
};

export type PasskeyRequestContext = { origin: string; rpId: string };

async function verifyDeviceSecurityConfirmation(
  db: Database,
  userId: number,
  confirmation: DeviceSecurityConfirmation,
  context?: PasskeyRequestContext,
) {
  if (confirmation.password) {
    const rows = await db.select({ passwordHash: users.passwordHash }).from(users).where(eq(users.id, userId)).limit(1);
    const passwordHash = rows[0]?.passwordHash ?? null;
    if (!passwordHash || !verifyPassword(confirmation.password, passwordHash)) {
      throw new Error("Password is incorrect. Nothing was changed.");
    }
    return "password" as const;
  }
  if (confirmation.emailCode) {
    const code = confirmation.emailCode.trim();
    const rows = await db.select().from(accountVerificationCodes)
      .where(and(eq(accountVerificationCodes.userId, userId), eq(accountVerificationCodes.purpose, "device_security")))
      .orderBy(desc(accountVerificationCodes.createdAt)).limit(1);
    const row = rows[0];
    if (!row || row.consumedAt || new Date(row.expiresAt).getTime() <= Date.now() || row.attempts >= 5) {
      throw new Error("That email code has expired. Request a new code.");
    }
    if (!verificationCodeMatches(userId, code, row.codeHash)) {
      await db.update(accountVerificationCodes).set({ attempts: row.attempts + 1 }).where(eq(accountVerificationCodes.id, row.id));
      throw new Error("Email code is incorrect. Nothing was changed.");
    }
    await db.update(accountVerificationCodes).set({ consumedAt: new Date() }).where(eq(accountVerificationCodes.id, row.id));
    return "email" as const;
  }
  if (confirmation.passkey) {
    if (!context?.origin || !context.rpId) throw new Error("Passkey confirmation could not be verified.");
    const assertion = confirmation.passkey;
    const challenges = await db.select().from(passkeyChallenges)
      .where(and(
        eq(passkeyChallenges.userId, userId),
        eq(passkeyChallenges.purpose, "authentication"),
        eq(passkeyChallenges.challengeHash, hashPasskeyChallenge(assertion.challenge)),
      )).orderBy(desc(passkeyChallenges.createdAt)).limit(1);
    const challenge = challenges[0];
    if (!challenge || challenge.consumedAt || new Date(challenge.expiresAt).getTime() <= Date.now()) {
      throw new Error("Passkey confirmation expired. Try again.");
    }
    const credentials = await db.select().from(passkeyCredentials)
      .where(and(eq(passkeyCredentials.userId, userId), eq(passkeyCredentials.credentialId, assertion.credentialId)))
      .limit(1);
    const credential = credentials[0];
    if (!credential) throw new Error("Passkey confirmation could not be verified.");
    const verified = verifyPasskeyAssertion({
      publicKey: credential.publicKey,
      storedSignCount: credential.signCount,
      clientDataJSON: assertion.clientDataJSON,
      authenticatorData: assertion.authenticatorData,
      signature: assertion.signature,
      expectedChallenge: assertion.challenge,
      expectedOrigin: context.origin,
      expectedRpId: context.rpId,
    });
    await db.update(passkeyChallenges).set({ consumedAt: new Date() }).where(eq(passkeyChallenges.id, challenge.id));
    await db.update(passkeyCredentials)
      .set({ signCount: verified.signCount, lastUsedAt: new Date() })
      .where(eq(passkeyCredentials.id, credential.id));
    return "passkey" as const;
  }
  throw new Error("Confirm with your passkey, password or email code.");
}

export async function createDeviceLink(userId: number, label: string) {
  const access = await requireSellerStorefront(userId);
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  await purgeExpiredRevokedDeviceLinksWithDb(db, access.storefront.id);
  const trimmed = label.trim().slice(0, 64);
  if (!trimmed) throw new Error("Give this device a label, e.g. Shop phone 1.");
  const token = `bwd_${randomBytes(24).toString("base64url")}`;
  const inserted = await db.insert(deviceLinks).values({
    storefrontId: access.storefront.id,
    label: trimmed,
    tokenHash: hashDeviceToken(token),
    tokenPrefix: token.slice(0, 10),
    tokenCiphertext: encryptDeviceToken(token),
  });
  return { id: Number(inserted[0].insertId), label: trimmed, token };
}

export async function listDeviceLinks(userId: number) {
  const access = await requireSellerStorefront(userId);
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  await purgeExpiredRevokedDeviceLinksWithDb(db, access.storefront.id);
  // Never ship the token hash, ciphertext or storefront id to the browser.
  const rows = await db.select({
    id: deviceLinks.id,
    label: deviceLinks.label,
    tokenPrefix: deviceLinks.tokenPrefix,
    status: deviceLinks.status,
    revokedAt: deviceLinks.revokedAt,
    updatedAt: deviceLinks.updatedAt,
    createdAt: deviceLinks.createdAt,
    lastSeenAt: deviceLinks.lastSeenAt,
    tokenCiphertext: deviceLinks.tokenCiphertext,
  }).from(deviceLinks).where(eq(deviceLinks.storefrontId, access.storefront.id)).orderBy(desc(deviceLinks.createdAt));
  return rows
    .filter(row => !isExpiredRevokedDevice(row))
    .map(({ tokenCiphertext, updatedAt: _updatedAt, ...row }) => ({
      ...row,
      canReveal: row.status === "active" && Boolean(tokenCiphertext),
      removeAfter: row.status === "revoked" && row.revokedAt
        ? new Date(new Date(row.revokedAt).getTime() + REVOKED_DEVICE_RETENTION_MS)
        : null,
    }));
}

export async function revealDeviceLinkToken(
  userId: number,
  deviceLinkId: number,
  confirmation: DeviceSecurityConfirmation,
  context?: PasskeyRequestContext,
) {
  const access = await requireSellerStorefront(userId);
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const rows = await db.select().from(deviceLinks)
    .where(and(eq(deviceLinks.id, deviceLinkId), eq(deviceLinks.storefrontId, access.storefront.id)))
    .limit(1);
  const link = rows[0];
  if (!link || link.status !== "active") throw new Error("Device link not found for your storefront.");
  if (!link.tokenCiphertext) {
    throw new Error("This older pairing key was created before secure reveal and cannot be shown. Generate a new key for this phone.");
  }
  await verifyDeviceSecurityConfirmation(db, userId, confirmation, context);
  const token = decryptDeviceToken(link.tokenCiphertext);
  if (hashDeviceToken(token) !== link.tokenHash) throw new Error("This pairing key cannot be shown. Generate a new key.");
  return { id: link.id, label: link.label, token };
}

export async function revokeDeviceLink(
  userId: number,
  deviceLinkId: number,
  confirmation: DeviceSecurityConfirmation,
  context?: PasskeyRequestContext,
) {
  const access = await requireSellerStorefront(userId);
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const rows = await db.select({ label: deviceLinks.label, status: deviceLinks.status })
    .from(deviceLinks)
    .where(and(eq(deviceLinks.id, deviceLinkId), eq(deviceLinks.storefrontId, access.storefront.id)))
    .limit(1);
  const link = rows[0];
  if (!link || link.status !== "active") throw new Error("Device link not found for your storefront.");
  await verifyDeviceSecurityConfirmation(db, userId, confirmation, context);
  const revokedAt = new Date();
  const result = await db.update(deviceLinks)
    .set({ status: "revoked", revokedAt, tokenCiphertext: null })
    .where(and(eq(deviceLinks.id, deviceLinkId), eq(deviceLinks.storefrontId, access.storefront.id), eq(deviceLinks.status, "active")));
  if (affectedRowCount(result) !== 1) throw new Error("Device link not found for your storefront.");
  return { success: true, revokedAt, removeAfter: new Date(revokedAt.getTime() + REVOKED_DEVICE_RETENTION_MS) } as const;
}

/** Tells the security dialog which confirmations this account can use. */
export async function deviceSecurityStatus(userId: number) {
  await requireSellerStorefront(userId);
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const [accountRows, passkeys] = await Promise.all([
    db.select({ passwordHash: users.passwordHash, email: users.email }).from(users).where(eq(users.id, userId)).limit(1),
    db.select({ id: passkeyCredentials.id }).from(passkeyCredentials).where(eq(passkeyCredentials.userId, userId)),
  ]);
  return {
    hasPassword: Boolean(accountRows[0]?.passwordHash),
    email: accountRows[0]?.email ?? null,
    emailCodeAvailable: Boolean(accountRows[0]?.email) && emailCodesConfigured(),
    passkeyCount: passkeys.length,
  };
}

export async function deviceRevokeRequirement(userId: number) {
  return deviceSecurityStatus(userId);
}

/** Kit-style verification email (Email Verification Hencill Style): Bingwa
 * brand header, big spaced code, expiry and support footer. The text part
 * is always included alongside. */
export function verificationEmailHtml(code: string, purposeLabel: string, name?: string | null) {
  const spaced = code.split("").join(" ");
  const greeting = name?.trim() ? `Hi ${name.trim().split(" ")[0]},` : "Hello,";
  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${purposeLabel} — Bingwa</title></head>
<body style="margin:0;padding:0;background:#eef2f5;font-family:Arial,Helvetica,sans-serif">
<div style="display:none;max-height:0;overflow:hidden">Your Bingwa verification code is ${code}. It expires in 10 minutes.</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#eef2f5;padding:28px 16px">
<tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#10181f;border-radius:24px;overflow:hidden">
<tr><td style="padding:30px 32px 0">
<table role="presentation" cellpadding="0" cellspacing="0"><tr>
<td style="width:46px;height:46px;background:#087e58;border-radius:13px;text-align:center;vertical-align:middle;font-size:24px;font-weight:bold;color:#ffffff">B</td>
<td style="padding-left:13px;vertical-align:middle">
<div style="font-size:20px;font-weight:bold;letter-spacing:1px;color:#ffffff">BINGWA</div>
<div style="font-size:11px;letter-spacing:2px;color:#7ee2b8">SELLER PLATFORM</div>
</td></tr></table>
</td></tr>
<tr><td style="padding:26px 32px 0">
<h1 style="margin:0;font-size:24px;line-height:1.25;color:#ffffff">${purposeLabel}</h1>
<p style="margin:14px 0 0;font-size:15px;line-height:1.65;color:#c8d4dc">${greeting}<br>Use the code below to confirm this email address belongs to you. It expires in <strong style="color:#ffffff">10 minutes</strong>.</p>
</td></tr>
<tr><td style="padding:24px 32px 0">
<div style="background:#1b2833;border:1px solid #2b3d4b;border-radius:16px;padding:22px 16px;text-align:center">
<div style="font-size:11px;letter-spacing:3px;color:#7ee2b8;font-weight:bold">YOUR CODE</div>
<div style="margin-top:8px;font-size:38px;font-weight:bold;letter-spacing:8px;color:#ffffff">${spaced}</div>
</div>
</td></tr>
<tr><td style="padding:22px 32px 0">
<p style="margin:0;font-size:13px;line-height:1.65;color:#8fa3b0">Enter it on Bingwa to finish. If you did not request this code, ignore this email — your account stays safe. Never share the code with anyone; Bingwa will never ask for it.</p>
</td></tr>
<tr><td style="padding:26px 32px 30px">
<div style="border-top:1px solid #24333f;padding-top:18px;font-size:12px;line-height:1.7;color:#8fa3b0">
<strong style="color:#c8d4dc">Bingwa</strong> · <a href="https://bingwa.hencill.com" style="color:#7ee2b8;text-decoration:none">bingwa.hencill.com</a><br>
Support: <a href="tel:+254769365617" style="color:#c8d4dc;text-decoration:none">+254 769 365 617</a> · <a href="mailto:info@hencill.com" style="color:#c8d4dc;text-decoration:none">info@hencill.com</a>
</div>
</td></tr>
</table>
<p style="margin:16px 0 0;font-size:11px;color:#7b8a85">You received this because this email was used on Bingwa.</p>
</td></tr></table>
</body></html>`;
}

/** Branded Bingwa message email (admin replies): same shell as the
 * verification email, body text instead of a code. */
export function brandedMessageHtml(title: string, bodyText: string, name?: string | null) {
  const greeting = name?.trim() ? `Hi ${name.trim().split(" ")[0]},` : "Hello,";
  const body = bodyText.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\n/g, "<br>");
  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title} — Bingwa</title></head>
<body style="margin:0;padding:0;background:#eef2f5;font-family:Arial,Helvetica,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#eef2f5;padding:28px 16px">
<tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#10181f;border-radius:24px;overflow:hidden">
<tr><td style="padding:30px 32px 0">
<table role="presentation" cellpadding="0" cellspacing="0"><tr>
<td style="width:46px;height:46px;background:#087e58;border-radius:13px;text-align:center;vertical-align:middle;font-size:24px;font-weight:bold;color:#ffffff">B</td>
<td style="padding-left:13px;vertical-align:middle">
<div style="font-size:20px;font-weight:bold;letter-spacing:1px;color:#ffffff">BINGWA</div>
<div style="font-size:11px;letter-spacing:2px;color:#7ee2b8">SELLER PLATFORM</div>
</td></tr></table>
</td></tr>
<tr><td style="padding:26px 32px 0">
<h1 style="margin:0;font-size:24px;line-height:1.25;color:#ffffff">${title}</h1>
<p style="margin:14px 0 0;font-size:15px;line-height:1.65;color:#c8d4dc">${greeting}</p>
<p style="margin:12px 0 0;font-size:15px;line-height:1.65;color:#e6edf2">${body}</p>
</td></tr>
<tr><td style="padding:26px 32px 30px">
<div style="border-top:1px solid #24333f;padding-top:18px;font-size:12px;line-height:1.7;color:#8fa3b0">
<strong style="color:#c8d4dc">Bingwa</strong> · <a href="https://bingwa.hencill.com" style="color:#7ee2b8;text-decoration:none">bingwa.hencill.com</a><br>
Support: <a href="tel:+254769365617" style="color:#c8d4dc;text-decoration:none">+254 769 365 617</a> · <a href="mailto:info@hencill.com" style="color:#c8d4dc;text-decoration:none">info@hencill.com</a>
</div>
</td></tr>
</table>
</td></tr></table>
</body></html>`;
}

/**
 * Email verification (Phase 37, from Osijo's Email Verification Hencill
 * Style kit): 6-digit code, hashed at rest, 10-minute expiry, one request
 * per minute, five attempts — the same protections as device-security
 * codes, purpose "email_signup".
 */
export async function requestEmailVerificationCode(userId: number) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const rows = await db.select({ email: users.email, name: users.name, emailVerifiedAt: users.emailVerifiedAt })
    .from(users).where(eq(users.id, userId)).limit(1);
  const email = rows[0]?.email?.trim();
  if (!email) throw new Error("Add an email address to your account first.");
  if (rows[0]?.emailVerifiedAt) return { alreadyVerified: true as const };
  if (!emailCodesConfigured()) throw new Error("Email verification is not set up yet.");
  const recent = await db.select().from(accountVerificationCodes)
    .where(and(eq(accountVerificationCodes.userId, userId), eq(accountVerificationCodes.purpose, "email_signup")))
    .orderBy(desc(accountVerificationCodes.createdAt)).limit(1);
  if (recent[0] && Date.now() - new Date(recent[0].createdAt).getTime() < 60_000) {
    throw new Error("Wait one minute before requesting another code.");
  }
  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  const expiresAt = new Date(Date.now() + 10 * 60_000);
  const inserted = await db.insert(accountVerificationCodes).values({
    userId,
    purpose: "email_signup",
    codeHash: hashVerificationCode(userId, code),
    expiresAt,
  });
  try {
    await sendEmail({
      to: email,
      subject: "Verify your Bingwa email",
      text: `Your Bingwa verification code is ${code}. It expires in 10 minutes.\n\nEnter it on Bingwa to verify your email address. If you did not request it, ignore this email.`,
      html: verificationEmailHtml(code, "Verify your email", rows[0]?.name),
    });
  } catch (error) {
    await db.update(accountVerificationCodes)
      .set({ consumedAt: new Date() })
      .where(eq(accountVerificationCodes.id, Number(inserted[0].insertId)));
    throw error;
  }
  const [name, domain] = email.split("@");
  return { sentTo: `${name.slice(0, 2)}***@${domain}`, expiresAt };
}

export async function verifyEmailVerificationCode(userId: number, codeInput: string) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const code = codeInput.trim();
  const rows = await db.select().from(accountVerificationCodes)
    .where(and(eq(accountVerificationCodes.userId, userId), eq(accountVerificationCodes.purpose, "email_signup")))
    .orderBy(desc(accountVerificationCodes.createdAt)).limit(1);
  const row = rows[0];
  if (!row || row.consumedAt || new Date(row.expiresAt).getTime() <= Date.now() || row.attempts >= 5) {
    throw new Error("That code has expired. Request a new code.");
  }
  if (!verificationCodeMatches(userId, code, row.codeHash)) {
    await db.update(accountVerificationCodes).set({ attempts: row.attempts + 1 }).where(eq(accountVerificationCodes.id, row.id));
    throw new Error("That code is incorrect. Check the email and try again.");
  }
  await db.update(accountVerificationCodes).set({ consumedAt: new Date() }).where(eq(accountVerificationCodes.id, row.id));
  const verifiedAt = new Date();
  await db.update(users).set({ emailVerifiedAt: verifiedAt }).where(eq(users.id, userId));
  const accountRows = await db.select({ email: users.email, role: users.role })
    .from(users).where(eq(users.id, userId)).limit(1);
  if (accountRows[0]) {
    await promoteConfiguredOwner(
      { id: userId, email: accountRows[0].email, role: accountRows[0].role },
      { emailVerified: true },
    );
  }
  return { verified: true as const, emailVerifiedAt: verifiedAt };
}

/** Google already verified the address; record that on the account. */
export async function markEmailVerified(userId: number) {
  const db = await getDb();
  if (!db) return;
  await db.update(users).set({ emailVerifiedAt: new Date() })
    .where(and(eq(users.id, userId), isNull(users.emailVerifiedAt)));
}

/**
 * Admin offers (Phase 42): the admin sets the offers and publishes them
 * to sellers. Published offers are what a seller receives from Insert
 * Default Catalog; unpublished ones stay hidden. Seeding loads the
 * current bundled default catalog so the admin starts from today's list.
 */
export async function listAdminOffers() {
  const db = await getDb();
  if (!db) return [];
  return db.select().from(adminOffers).orderBy(adminOffers.sortOrder, adminOffers.id);
}

export async function saveAdminOffer(input: {
  id?: number;
  name: string;
  type: "data" | "minutes" | "sms";
  category?: string | null;
  priceKes: number;
  safPriceKes?: number | null;
  ussdCode: string;
  isTunukiwa?: boolean;
  published?: boolean;
}) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const values = {
    name: input.name.trim(),
    type: input.type,
    category: input.category?.trim() ? input.category.trim().slice(0, 64) : null,
    priceKes: input.priceKes,
    safPriceKes: input.safPriceKes ?? null,
    ussdCode: input.ussdCode.trim(),
    isTunukiwa: input.isTunukiwa ?? false,
    published: input.published ?? false,
  };
  if (input.id) {
    await db.update(adminOffers).set(values).where(eq(adminOffers.id, input.id));
    return { id: input.id };
  }
  const slug = values.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "offer";
  const externalKey = `admin-${slug}-${Date.now().toString(36)}`;
  const inserted = await db.insert(adminOffers).values({ ...values, externalKey });
  return { id: Number(inserted[0].insertId) };
}

export async function setAdminOfferPublished(input: { id: number; published: boolean }) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  await db.update(adminOffers).set({ published: input.published }).where(eq(adminOffers.id, input.id));
  return { success: true as const };
}

export async function deleteAdminOffer(id: number) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  await db.delete(adminOffers).where(eq(adminOffers.id, id));
  return { success: true as const };
}

export async function seedAdminOffersFromDefault() {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const existing = await db.select({ id: adminOffers.id }).from(adminOffers).limit(1);
  if (existing.length > 0) return { seeded: 0, alreadySeeded: true as const };
  const rows = (defaultOffers as Array<Record<string, unknown>>)
    .filter(offer => typeof offer.id === "string" && typeof offer.name === "string"
      && typeof offer.priceKes === "number" && typeof offer.ussdCode === "string"
      && !String(offer.ussdCode).includes("**"))
    .map((offer, index) => ({
      externalKey: String(offer.id),
      name: String(offer.name),
      type: (["data", "minutes", "sms"].includes(String(offer.type)) ? String(offer.type) : "data") as "data" | "minutes" | "sms",
      category: categoryForAdminOffer({
        type: (["data", "minutes", "sms"].includes(String(offer.type)) ? String(offer.type) : "data") as "data" | "minutes" | "sms",
        name: String(offer.name),
      }),
      priceKes: Number(offer.priceKes),
      safPriceKes: typeof offer.safPriceKes === "number" ? offer.safPriceKes : null,
      ussdCode: String(offer.ussdCode),
      isTunukiwa: Boolean(offer.isTunukiwa),
      published: true,
      sortOrder: index,
    }));
  await db.insert(adminOffers).values(rows);
  return { seeded: rows.length, alreadySeeded: false as const };
}

/**
 * Support inbox (Phase 39): sellers write a contact message or a
 * suggestion from Support & Help. It is stored for the admin panel and
 * emailed to the owner's Gmail; admin replies are stored and emailed
 * back to the seller.
 */
function supportInboxEmail() {
  const explicit = process.env.SUPPORT_INBOX_EMAIL?.trim();
  if (explicit) return explicit;
  const owner = (process.env.OWNER_EMAILS ?? "").split(",").map(v => v.trim()).filter(Boolean)[0];
  return owner || "info@hencill.com";
}

export async function createSupportMessage(input: {
  userId: number;
  kind: "contact" | "suggestion";
  subject?: string;
  message: string;
}) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const access = await getActiveSellerMembership(input.userId);
  const accountRows = await db.select({ name: users.name, email: users.email })
    .from(users).where(eq(users.id, input.userId)).limit(1);
  const account = accountRows[0];
  const subject = input.subject?.trim() || null;
  const inserted = await db.insert(supportMessages).values({
    userId: input.userId,
    storefrontId: access?.storefront.id ?? null,
    kind: input.kind,
    subject,
    message: input.message.trim(),
  });
  const id = Number(inserted[0].insertId);
  if (emailCodesConfigured()) {
    const kindLabel = input.kind === "suggestion" ? "Suggestion" : "Contact message";
    await sendEmail({
      to: supportInboxEmail(),
      subject: `[Bingwa ${kindLabel}] ${subject || "New message from a seller"}`,
      text: [
        `${kindLabel} from ${account?.name || "a Bingwa seller"} (${account?.email || "no email on account"})`,
        access ? `Shop: ${access.storefront.name} (/store/${access.storefront.slug})` : "Shop: none",
        "",
        input.message.trim(),
        "",
        "Reply from the Bingwa admin panel: https://bingwa.hencill.com/admin",
      ].join("\n"),
    }).catch(() => undefined);
  }
  return { id, sent: true as const };
}

export async function listSupportMessages() {
  const db = await getDb();
  if (!db) return [];
  return db.select({ message: supportMessages, sender: users, storefront: storefronts })
    .from(supportMessages)
    .leftJoin(users, eq(supportMessages.userId, users.id))
    .leftJoin(storefronts, eq(supportMessages.storefrontId, storefronts.id))
    .orderBy(desc(supportMessages.createdAt))
    .limit(200);
}

export async function replySupportMessage(input: { messageId: number; reply: string; adminUserId: number }) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const rows = await db.select({ message: supportMessages, sender: users })
    .from(supportMessages)
    .leftJoin(users, eq(supportMessages.userId, users.id))
    .where(eq(supportMessages.id, input.messageId)).limit(1);
  const row = rows[0];
  if (!row) throw new Error("That message no longer exists.");
  await db.update(supportMessages).set({
    adminReply: input.reply.trim(),
    repliedAt: new Date(),
    repliedByUserId: input.adminUserId,
    status: "replied",
  }).where(eq(supportMessages.id, input.messageId));
  const email = row.sender?.email?.trim();
  if (email && emailCodesConfigured()) {
    await sendEmail({
      to: email,
      subject: `Re: ${row.message.subject || "your message to Bingwa"}`,
      text: [
        `Hi ${row.sender?.name?.split(" ")[0] || "there"},`,
        "",
        input.reply.trim(),
        "",
        "— Bingwa support",
        "https://bingwa.hencill.com/seller/support",
      ].join("\n"),
      html: brandedMessageHtml("Reply from Bingwa support", input.reply.trim(), row.sender?.name),
    }).catch(() => undefined);
  }
  return { replied: true as const, emailed: Boolean(email) };
}

export async function setSupportMessageStatus(input: { messageId: number; status: "new" | "read" | "replied" | "closed" }) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  await db.update(supportMessages).set({ status: input.status })
    .where(eq(supportMessages.id, input.messageId));
  return { success: true as const };
}

export async function requestDeviceSecurityEmailCode(userId: number) {
  await requireSellerStorefront(userId);
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const rows = await db.select({ email: users.email }).from(users).where(eq(users.id, userId)).limit(1);
  const email = rows[0]?.email?.trim();
  if (!email) throw new Error("Add an email address to your account first, or use your password or passkey.");
  if (!emailCodesConfigured()) throw new Error("Email codes are not set up yet. Use your password or passkey.");
  const recent = await db.select().from(accountVerificationCodes)
    .where(and(eq(accountVerificationCodes.userId, userId), eq(accountVerificationCodes.purpose, "device_security")))
    .orderBy(desc(accountVerificationCodes.createdAt)).limit(1);
  if (recent[0] && Date.now() - new Date(recent[0].createdAt).getTime() < 60_000) {
    throw new Error("Wait one minute before requesting another email code.");
  }
  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  const expiresAt = new Date(Date.now() + 10 * 60_000);
  const inserted = await db.insert(accountVerificationCodes).values({
    userId,
    purpose: "device_security",
    codeHash: hashVerificationCode(userId, code),
    expiresAt,
  });
  try {
    await sendEmail({
      to: email,
      subject: "Your Bingwa security code",
      text: `Your Bingwa security code is ${code}. It expires in 10 minutes.\n\nUse it only to show or revoke an executor pairing key. If you did not request it, ignore this email.`,
      html: verificationEmailHtml(code, "Your security code"),
    });
  } catch (error) {
    await db.update(accountVerificationCodes)
      .set({ consumedAt: new Date() })
      .where(eq(accountVerificationCodes.id, Number(inserted[0].insertId)));
    throw error;
  }
  const [name, domain] = email.split("@");
  return { sentTo: `${name.slice(0, 2)}***@${domain}`, expiresAt };
}

async function createPasskeyChallenge(db: Database, userId: number, purpose: "registration" | "authentication") {
  const challenge = randomBytes(32).toString("base64url");
  await db.insert(passkeyChallenges).values({
    userId,
    purpose,
    challengeHash: hashPasskeyChallenge(challenge),
    expiresAt: new Date(Date.now() + 5 * 60_000),
  });
  return challenge;
}

export async function beginPasskeyRegistration(userId: number, context: PasskeyRequestContext) {
  await requireSellerStorefront(userId);
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const [accountRows, credentials] = await Promise.all([
    db.select({ email: users.email, name: users.name }).from(users).where(eq(users.id, userId)).limit(1),
    db.select({ credentialId: passkeyCredentials.credentialId }).from(passkeyCredentials).where(eq(passkeyCredentials.userId, userId)),
  ]);
  const challenge = await createPasskeyChallenge(db, userId, "registration");
  return {
    challenge,
    rpId: context.rpId,
    userId: String(userId),
    userName: accountRows[0]?.email || `bingwa-user-${userId}`,
    displayName: accountRows[0]?.name || "Bingwa seller",
    excludeCredentialIds: credentials.map(row => row.credentialId),
  };
}

export async function finishPasskeyRegistration(
  userId: number,
  input: {
    credentialId: string;
    publicKey: string;
    algorithm: number;
    transports?: string[];
    challenge: string;
    clientDataJSON: string;
    confirmation: DeviceSecurityConfirmation;
  },
  context: PasskeyRequestContext,
) {
  await requireSellerStorefront(userId);
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const challenges = await db.select().from(passkeyChallenges)
    .where(and(
      eq(passkeyChallenges.userId, userId),
      eq(passkeyChallenges.purpose, "registration"),
      eq(passkeyChallenges.challengeHash, hashPasskeyChallenge(input.challenge)),
    )).orderBy(desc(passkeyChallenges.createdAt)).limit(1);
  const challenge = challenges[0];
  if (!challenge || challenge.consumedAt || new Date(challenge.expiresAt).getTime() <= Date.now()) {
    throw new Error("Passkey setup expired. Try again.");
  }
  verifyPasskeyClientData({
    clientDataJSON: input.clientDataJSON,
    expectedType: "webauthn.create",
    expectedChallenge: input.challenge,
    expectedOrigin: context.origin,
  });
  validatePasskeyPublicKey(input.publicKey, input.algorithm);
  await verifyDeviceSecurityConfirmation(db, userId, input.confirmation, context);
  await db.insert(passkeyCredentials).values({
    userId,
    credentialId: input.credentialId,
    publicKey: input.publicKey,
    signCount: 0,
    transports: input.transports?.join(",").slice(0, 255) || null,
  });
  await db.update(passkeyChallenges).set({ consumedAt: new Date() }).where(eq(passkeyChallenges.id, challenge.id));
  return { success: true } as const;
}

export async function beginPasskeyAuthentication(userId: number, context: PasskeyRequestContext) {
  await requireSellerStorefront(userId);
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const credentials = await db.select({ credentialId: passkeyCredentials.credentialId, transports: passkeyCredentials.transports })
    .from(passkeyCredentials).where(eq(passkeyCredentials.userId, userId));
  if (credentials.length === 0) throw new Error("No passkey is set up for this account yet.");
  const challenge = await createPasskeyChallenge(db, userId, "authentication");
  return {
    challenge,
    rpId: context.rpId,
    allowCredentials: credentials.map(row => ({
      credentialId: row.credentialId,
      transports: row.transports ? row.transports.split(",") : [],
    })),
  };
}

export async function accountSecurityStatus(userId: number) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const [rows, passkeys] = await Promise.all([
    db.select({ passwordHash: users.passwordHash, email: users.email }).from(users).where(eq(users.id, userId)).limit(1),
    db.select({ id: passkeyCredentials.id }).from(passkeyCredentials).where(eq(passkeyCredentials.userId, userId)),
  ]);
  const row = rows[0];
  return {
    hasPassword: Boolean(row?.passwordHash),
    email: row?.email ?? null,
    emailCodeAvailable: Boolean(row?.email) && emailCodesConfigured(),
    passkeyCount: passkeys.length,
  };
}

/** Sets or replaces the account password; an existing password must be supplied first. */
export async function setAccountPassword(userId: number, currentPassword: string, newPassword: string) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  if (newPassword.length < 8) throw new Error("Use at least 8 characters.");
  const rows = await db.select({ passwordHash: users.passwordHash }).from(users).where(eq(users.id, userId)).limit(1);
  const existing = rows[0]?.passwordHash ?? null;
  if (existing && !verifyPassword(currentPassword, existing)) throw new Error("Current password is incorrect.");
  await db.update(users).set({ passwordHash: hashPassword(newPassword) }).where(eq(users.id, userId));
  return { success: true } as const;
}
