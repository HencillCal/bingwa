import { boolean, index, int, mysqlEnum, mysqlTable, text, timestamp, uniqueIndex, varchar } from "drizzle-orm/mysql-core";

export const users = mysqlTable("users", {
  id: int("id").autoincrement().primaryKey(),
  openId: varchar("openId", { length: 64 }).notNull().unique(),
  username: varchar("username", { length: 32 }),
  name: text("name"),
  email: varchar("email", { length: 320 }),
  passwordHash: varchar("passwordHash", { length: 255 }),
  loginMethod: varchar("loginMethod", { length: 64 }),
  emailVerifiedAt: timestamp("emailVerifiedAt"),
  role: mysqlEnum("role", ["user", "seller", "admin"]).default("user").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  lastSignedIn: timestamp("lastSignedIn").defaultNow().notNull(),
}, table => ({
  usernameUnique: uniqueIndex("users_username_unique").on(table.username),
  emailUnique: uniqueIndex("users_email_unique").on(table.email),
}));

export const storefronts = mysqlTable("storefronts", {
  id: int("id").autoincrement().primaryKey(),
  ownerUserId: int("ownerUserId"),
  slug: varchar("slug", { length: 96 }).notNull().unique(),
  name: varchar("name", { length: 160 }).notNull(),
  // Phase 49 — organisation name shown in the OFFERS auto-reply header
  // when set (Profile page). Null = shop name only.
  organization: varchar("organization", { length: 160 }),
  supportPhone: varchar("supportPhone", { length: 32 }),
  contactEmail: varchar("contactEmail", { length: 320 }),
  notificationPhone: varchar("notificationPhone", { length: 32 }),
  tillNumber: varchar("tillNumber", { length: 32 }),
  c2bShortcode: varchar("c2bShortcode", { length: 16 }),
  status: mysqlEnum("status", ["draft", "open", "paused"]).default("draft").notNull(),
  // Phase 13 — contacts sync. The seller asks for a sync on the website
  // (seller.customers.requestContactsSync); the executor sees
  // contactsSyncRequestedAt set on its next status check, uploads the
  // phonebook, and the server clears the request and stamps last synced.
  contactsSyncRequestedAt: timestamp("contactsSyncRequestedAt"),
  contactsLastSyncedAt: timestamp("contactsLastSyncedAt"),
  // Phase 17 — Profile sign-out pauses automation. The seller pauses
  // USSD fulfilment and Bulk SMS from the Profile page (and resumes it
  // there); sign-in alone never re-enables it. The executor is told via
  // GET /api/device/status and via the AUTOMATION_PAUSED blocked reason
  // on GET /api/device/next-job.
  automationPaused: boolean("automationPaused").default(false).notNull(),
  automationPausedAt: timestamp("automationPausedAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export const sellerApplications = mysqlTable("sellerApplications", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull(),
  storeName: varchar("storeName", { length: 160 }).notNull(),
  requestedSlug: varchar("requestedSlug", { length: 96 }).notNull(),
  supportPhone: varchar("supportPhone", { length: 32 }).notNull(),
  notes: text("notes"),
  status: mysqlEnum("status", ["pending", "approved", "rejected", "suspended"]).default("pending").notNull(),
  reviewedByUserId: int("reviewedByUserId"),
  reviewedAt: timestamp("reviewedAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, table => ({
  userUnique: uniqueIndex("seller_applications_user_unique").on(table.userId),
  slugUnique: uniqueIndex("seller_applications_slug_unique").on(table.requestedSlug),
}));

export const sellerMemberships = mysqlTable("sellerMemberships", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull(),
  storefrontId: int("storefrontId").notNull(),
  membershipRole: mysqlEnum("membershipRole", ["owner", "manager", "editor"]).default("owner").notNull(),
  status: mysqlEnum("status", ["active", "suspended"]).default("active").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, table => ({
  userStorefrontUnique: uniqueIndex("seller_memberships_user_storefront_unique").on(table.userId, table.storefrontId),
}));

export const catalogueProducts = mysqlTable("catalogueProducts", {
  id: int("id").autoincrement().primaryKey(),
  ownerStorefrontId: int("ownerStorefrontId"),
  category: varchar("category", { length: 64 }).notNull(),
  name: varchar("name", { length: 160 }).notNull(),
  value: varchar("value", { length: 64 }).notNull(),
  validity: varchar("validity", { length: 64 }).notNull(),
  description: text("description"),
  active: boolean("active").default(true).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, table => ({
  ownerNameUnique: uniqueIndex("catalogue_products_owner_name_unique").on(table.ownerStorefrontId, table.name),
}));

export const sellerOffers = mysqlTable("sellerOffers", {
  id: int("id").autoincrement().primaryKey(),
  storefrontId: int("storefrontId").notNull(),
  productId: int("productId").notNull(),
  priceKes: int("priceKes").notNull(),
  available: boolean("available").default(true).notNull(),
  ussdCode: varchar("ussdCode", { length: 64 }),
  referencePriceKes: int("referencePriceKes"),
  paymentMode: mysqlEnum("paymentMode", ["TILL_SIM", "ALL"]).default("TILL_SIM").notNull(),
  executeSim: mysqlEnum("executeSim", ["SIM1", "SIM2"]).default("SIM1").notNull(),
  notificationSim: mysqlEnum("notificationSim", ["SIM1", "SIM2"]).default("SIM1").notNull(),
  autoRetry: boolean("autoRetry").default(true).notNull(),
  autoRetryMax: int("autoRetryMax").default(1).notNull(),
  pointsEnabled: boolean("pointsEnabled").default(false).notNull(),
  // Phase 11 (Import/Export Offers): the APK's external offer id (e.g. "b1",
  // "custom_1793486522318"). Null for offers created manually in the web
  // app; unique per storefront so imports are idempotent.
  externalKey: varchar("externalKey", { length: 64 }),
  // Whether this is a Safaricom "Tunukiwa" offer family member.
  isTunukiwa: boolean("isTunukiwa").default(false).notNull(),
  // Fallback offer used when this one is outside its schedule window or
  // unavailable at fulfilment time. The foreign key to sellerOffers.id is
  // enforced in migration 0016, not here: an inline
  // `.references(() => sellerOffers.id)` makes TypeScript infer the table
  // as `any` (TS7022, self-reference in its own initializer). If that
  // limitation is ever lifted, re-add the inline reference and regenerate
  // the drizzle meta snapshot.
  alternativeOfferId: int("alternativeOfferId"),
  confirmationSmsEnabled: boolean("confirmationSmsEnabled").default(false).notNull(),
  confirmationSmsTemplate: varchar("confirmationSmsTemplate", { length: 255 }),
  confirmationSmsSimSlot: mysqlEnum("confirmationSmsSimSlot", ["SIM1", "SIM2"]),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, table => ({
  storefrontProductUnique: uniqueIndex("seller_offers_storefront_product_unique").on(table.storefrontId, table.productId),
  storefrontExternalKeyUnique: uniqueIndex("seller_offers_storefront_external_key_unique").on(table.storefrontId, table.externalKey),
}));

// Phase 11: time windows during which an offer is active. A window whose
// start is after its end wraps overnight (23:00 -> 19:00). An offer with no
// rows here is always active. Replaced wholesale on import.
export const offerSchedules = mysqlTable("offerSchedules", {
  id: int("id").autoincrement().primaryKey(),
  sellerOfferId: int("sellerOfferId").notNull().references(() => sellerOffers.id, { onDelete: "cascade" }),
  startTime: varchar("startTime", { length: 5 }).notNull(),
  endTime: varchar("endTime", { length: 5 }).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

// Phase 11: verified USSD menu signatures, imported from the APK's
// default_signatures.json format (one signature per offer, ordered steps).
export const offerSignatures = mysqlTable("offerSignatures", {
  id: int("id").autoincrement().primaryKey(),
  sellerOfferId: int("sellerOfferId").notNull().references(() => sellerOffers.id, { onDelete: "cascade" }),
  ussd: varchar("ussd", { length: 64 }).default("").notNull(),
  sim: int("sim").default(1).notNull(),
  approved: boolean("approved").default(false).notNull(),
  verificationEnabled: boolean("verificationEnabled").default(false).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, table => ({
  sellerOfferUnique: uniqueIndex("offer_signatures_seller_offer_unique").on(table.sellerOfferId),
}));

export const signatureSteps = mysqlTable("signatureSteps", {
  id: int("id").autoincrement().primaryKey(),
  signatureId: int("signatureId").notNull().references(() => offerSignatures.id, { onDelete: "cascade" }),
  stepIndex: int("stepIndex").notNull(),
  selectedOption: varchar("selectedOption", { length: 64 }).default("").notNull(),
  expectedLabel: varchar("expectedLabel", { length: 160 }).default("").notNull(),
  fullScreenText: text("fullScreenText").notNull(),
});

// Phase 12 — Buying Tokens / Subscriptions (Bingwa Auto APK port).
// Deliberately named `ussd*`, not `token*`: the platform-billing module
// (server/billing.ts) already uses "tokens" for KES 5 of ledger credit per
// delivered order, topped up by an admin. A USSD token here is one USSD
// execution bought by the seller in a pack (150/300/600); a billing token
// is platform accounting credit. The two balances never mix.
export const ussdPurchases = mysqlTable("ussdPurchases", {
  id: int("id").autoincrement().primaryKey(),
  storefrontId: int("storefrontId").notNull(),
  kind: mysqlEnum("kind", ["TIME", "TOKENS"]).notNull(),
  planCode: varchar("planCode", { length: 64 }).notNull(),
  // Phase 43 — snapshot of the offer bought, so admin edits after the
  // purchase never change what a paid callback activates.
  durationDays: int("durationDays"),
  amountKes: int("amountKes").notNull(),
  tokensGranted: int("tokensGranted").default(0).notNull(),
  status: mysqlEnum("status", ["PENDING", "PAID", "FAILED", "CANCELLED"]).default("PENDING").notNull(),
  darajaCheckoutRequestId: varchar("darajaCheckoutRequestId", { length: 64 }).unique(),
  darajaMerchantRequestId: varchar("darajaMerchantRequestId", { length: 64 }),
  phone: varchar("phone", { length: 32 }).notNull(),
  receipt: varchar("receipt", { length: 64 }),
  // Phase 28 — buy idempotency: the client sends one UUID per buy tap
  // and resends it on retry, so a double-tap or a retried request can
  // never create a second purchase or a second STK push. Null for
  // purchases created before Phase 28 (the unique index permits
  // multiple NULLs). The server generates a key when the client sends
  // none, so old clients keep working.
  idempotencyKey: varchar("idempotencyKey", { length: 64 }),
  resultDescription: varchar("resultDescription", { length: 255 }),
  paidAt: timestamp("paidAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, table => ({
  storefrontIdempotencyKeyUnique: uniqueIndex("ussdPurchases_storefrontId_idempotencyKey_unique").on(table.storefrontId, table.idempotencyKey),
  receiptUnique: uniqueIndex("ussdPurchases_receipt_unique").on(table.receipt),
}));

// One row per activated time plan (history is kept: a renewal inserts a
// new ACTIVE row and expires the previous one, so expiry extension is
// auditable). "Active" means status ACTIVE and expiresAt in the future.
export const ussdSubscriptions = mysqlTable("ussdSubscriptions", {
  id: int("id").autoincrement().primaryKey(),
  storefrontId: int("storefrontId").notNull(),
  planCode: varchar("planCode", { length: 64 }).notNull(),
  ussdPurchaseId: int("ussdPurchaseId"),
  startsAt: timestamp("startsAt").notNull(),
  expiresAt: timestamp("expiresAt").notNull(),
  status: mysqlEnum("status", ["ACTIVE", "EXPIRED"]).default("ACTIVE").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

// Token packs never expire, so the balance is a single row per storefront.
export const ussdTokenBalances = mysqlTable("ussdTokenBalances", {
  id: int("id").autoincrement().primaryKey(),
  storefrontId: int("storefrontId").notNull().unique(),
  balance: int("balance").default(0).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

// Audit trail for per-delivery token debits. attemptKey is unique so a
// retried report can never debit the same execution twice.
export const ussdTokenDebits = mysqlTable("ussdTokenDebits", {
  id: int("id").autoincrement().primaryKey(),
  storefrontId: int("storefrontId").notNull(),
  attemptKey: varchar("attemptKey", { length: 128 }).notNull().unique(),
  tokensDebited: int("tokensDebited").notNull(),
  balanceAfter: int("balanceAfter").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

// Phase 28 — Token Wallet 2.0 foundation. The immutable token ledger:
// every token movement is one append-only row, so a token can never be
// created, spent or lost without a record. `tokens` is the signed
// movement (see server/tokenLedger.ts for the per-kind arithmetic:
// CREDIT/DEBIT/SETTLEMENT move the total, RESERVE/RELEASE move tokens
// between the available and reserved buckets); `balanceAfter` is the
// total (available + reserved) after the entry and `reservedAfter` the
// reserved part, so available = balanceAfter - reservedAfter.
// `idempotencyKey` is globally unique, so a retried write can never
// post the same movement twice. There is deliberately no update or
// delete code path for this table anywhere in the server.
export const tokenLedgerEntries = mysqlTable("tokenLedgerEntries", {
  id: int("id").autoincrement().primaryKey(),
  storefrontId: int("storefrontId").notNull(),
  kind: mysqlEnum("kind", ["CREDIT", "DEBIT", "RESERVE", "RELEASE", "SETTLEMENT", "ADJUSTMENT"]).notNull(),
  tokens: int("tokens").notNull(),
  balanceAfter: int("balanceAfter").notNull(),
  reservedAfter: int("reservedAfter").notNull(),
  referenceType: varchar("referenceType", { length: 32 }).notNull(),
  referenceId: varchar("referenceId", { length: 128 }).notNull(),
  actorUserId: int("actorUserId"),
  reason: varchar("reason", { length: 255 }),
  idempotencyKey: varchar("idempotencyKey", { length: 128 }).notNull().unique(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

// Phase 28 — a hold on one token for a claimed-but-undelivered USSD
// job. The reservation closes the claim race: with one token left, the
// first claim holds it and the second claim is refused instead of
// executing a delivery nobody paid for. `expiresAt` is the lease the
// Phase 2 recovery job will enforce; Phase 1 never releases a
// reservation on a timer, only on the job's DELIVERED / FAILED /
// UNKNOWN report. Attempts already PROCESSING when Phase 1 ships have
// no reservation (never retroactively reserved).
export const tokenReservations = mysqlTable("tokenReservations", {
  id: int("id").autoincrement().primaryKey(),
  storefrontId: int("storefrontId").notNull(),
  attemptKey: varchar("attemptKey", { length: 128 }).notNull().unique(),
  tokens: int("tokens").default(1).notNull(),
  status: mysqlEnum("status", ["HELD", "SETTLED", "RELEASED"]).default("HELD").notNull(),
  expiresAt: timestamp("expiresAt").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

// Phase 28 — raw STK callbacks, stored before parsing so a mis-parsed
// callback can always be re-examined and re-parsed (the 2026-12-10
// live failure could not be, because callbacks were parsed and
// discarded). Inserted best-effort by the callback route; a logging
// failure must never fail the callback itself.
export const stkCallbacks = mysqlTable("stkCallbacks", {
  id: int("id").autoincrement().primaryKey(),
  checkoutRequestId: varchar("checkoutRequestId", { length: 64 }),
  merchantRequestId: varchar("merchantRequestId", { length: 64 }),
  rawPayload: text("rawPayload").notNull(),
  receivedAt: timestamp("receivedAt").defaultNow().notNull(),
}, table => ({
  checkoutRequestIdIdx: index("stkCallbacks_checkoutRequestId_idx").on(table.checkoutRequestId),
}));

export const c2bCallbacks = mysqlTable("c2bCallbacks", {
  id: int("id").autoincrement().primaryKey(),
  transId: varchar("transId", { length: 32 }).notNull().unique(),
  transTime: varchar("transTime", { length: 32 }),
  transAmount: int("transAmount").notNull(),
  businessShortCode: varchar("businessShortCode", { length: 16 }).notNull(),
  billRefNumber: varchar("billRefNumber", { length: 64 }),
  invoiceNumber: varchar("invoiceNumber", { length: 64 }),
  msisdn: varchar("msisdn", { length: 16 }).notNull(),
  rawPayload: text("rawPayload").notNull(),
  matchState: mysqlEnum("matchState", ["UNMATCHED", "MATCHED", "AMBIGUOUS", "IGNORED"]).default("UNMATCHED").notNull(),
  matchedOrderId: int("matchedOrderId"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export const deviceLinks = mysqlTable("deviceLinks", {
  id: int("id").autoincrement().primaryKey(),
  storefrontId: int("storefrontId").notNull(),
  label: varchar("label", { length: 64 }).notNull(),
  tokenHash: varchar("tokenHash", { length: 128 }).notNull().unique(),
  tokenPrefix: varchar("tokenPrefix", { length: 12 }).notNull(),
  // Encrypted pairing key for keys created after secure reveal was added.
  // Older keys were hash-only and intentionally cannot be recovered.
  tokenCiphertext: text("tokenCiphertext"),
  revokedAt: timestamp("revokedAt"),
  status: mysqlEnum("status", ["active", "revoked"]).default("active").notNull(),
  phoneNumber: varchar("phoneNumber", { length: 32 }),
  simLabel: varchar("simLabel", { length: 64 }),
  lastSeenAt: timestamp("lastSeenAt"),
  // Phase 16 — last permission report from this phone (JSON object keyed
  // by shared/sellerSettings.ts DEVICE_PERMISSION_KEYS, values true/false
  // or null when the phone could not tell). Null until the executor
  // reports; the web Permissions page shows "Unknown" until then and
  // never guesses.
  permissionState: text("permissionState"),
  permissionStateUpdatedAt: timestamp("permissionStateUpdatedAt"),
  // Phase 22 — the executor version the phone last reported when it polled
  // for jobs (GET /api/device/next-job). Null until the phone reports;
  // 0.4.0 and older never report, so their version stays unknown and the
  // dashboard shows "Unknown" instead of guessing.
  appVersionName: varchar("appVersionName", { length: 32 }),
  appVersionCode: int("appVersionCode"),
  appVersionUpdatedAt: timestamp("appVersionUpdatedAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export const accountVerificationCodes = mysqlTable("accountVerificationCodes", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull(),
  purpose: mysqlEnum("purpose", ["device_security", "email_signup"]).default("device_security").notNull(),
  codeHash: varchar("codeHash", { length: 128 }).notNull(),
  attempts: int("attempts").default(0).notNull(),
  expiresAt: timestamp("expiresAt").notNull(),
  consumedAt: timestamp("consumedAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export const supportMessages = mysqlTable("supportMessages", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull(),
  storefrontId: int("storefrontId"),
  kind: mysqlEnum("kind", ["contact", "suggestion"]).default("contact").notNull(),
  subject: varchar("subject", { length: 160 }),
  message: text("message").notNull(),
  status: mysqlEnum("status", ["new", "read", "replied", "closed"]).default("new").notNull(),
  adminReply: text("adminReply"),
  repliedAt: timestamp("repliedAt"),
  repliedByUserId: int("repliedByUserId"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export const adminOffers = mysqlTable("adminOffers", {
  id: int("id").autoincrement().primaryKey(),
  externalKey: varchar("externalKey", { length: 64 }).notNull().unique(),
  name: varchar("name", { length: 160 }).notNull(),
  type: mysqlEnum("type", ["data", "minutes", "sms"]).default("data").notNull(),
  // Phase 52 — library grouping ("Daily Data", "Data", "Minutes", "SMS",
  // or admin-defined). Null derives from type/name (shared/plansLibrary).
  category: varchar("category", { length: 64 }),
  priceKes: int("priceKes").notNull(),
  safPriceKes: int("safPriceKes"),
  ussdCode: varchar("ussdCode", { length: 128 }).notNull(),
  isTunukiwa: boolean("isTunukiwa").default(false).notNull(),
  published: boolean("published").default(false).notNull(),
  sortOrder: int("sortOrder").default(0).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export const tokenOffers = mysqlTable("tokenOffers", {
  id: int("id").autoincrement().primaryKey(),
  code: varchar("code", { length: 64 }).notNull().unique(),
  kind: mysqlEnum("kind", ["TIME", "TOKENS"]).default("TOKENS").notNull(),
  label: varchar("label", { length: 80 }).notNull(),
  durationDays: int("durationDays"),
  tokensGranted: int("tokensGranted"),
  amountKes: int("amountKes").notNull(),
  badge: varchar("badge", { length: 40 }),
  published: boolean("published").default(false).notNull(),
  sortOrder: int("sortOrder").default(0).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export const passkeyCredentials = mysqlTable("passkeyCredentials", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull(),
  credentialId: varchar("credentialId", { length: 512 }).notNull().unique(),
  publicKey: text("publicKey").notNull(),
  signCount: int("signCount").default(0).notNull(),
  transports: varchar("transports", { length: 255 }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  lastUsedAt: timestamp("lastUsedAt"),
});

export const passkeyChallenges = mysqlTable("passkeyChallenges", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull(),
  purpose: mysqlEnum("purpose", ["registration", "authentication"]).notNull(),
  challengeHash: varchar("challengeHash", { length: 128 }).notNull(),
  expiresAt: timestamp("expiresAt").notNull(),
  consumedAt: timestamp("consumedAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export const storefrontCards = mysqlTable("storefrontCards", {
  id: int("id").autoincrement().primaryKey(),
  storefrontId: int("storefrontId").notNull(),
  category: varchar("category", { length: 64 }).notNull(),
  title: varchar("title", { length: 160 }).notNull(),
  description: text("description"),
  active: boolean("active").default(true).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, table => ({
  storefrontCategoryUnique: uniqueIndex("storefront_cards_storefront_category_unique").on(table.storefrontId, table.category),
}));

export const orders = mysqlTable("orders", {
  id: int("id").autoincrement().primaryKey(),
  publicId: varchar("publicId", { length: 48 }).notNull().unique(),
  idempotencyKey: varchar("idempotencyKey", { length: 96 }).unique(),
  userId: int("userId"),
  storefrontId: int("storefrontId"),
  payingPhone: varchar("payingPhone", { length: 16 }).notNull(),
  receivingPhone: varchar("receivingPhone", { length: 16 }).notNull(),
  totalKes: int("totalKes").notNull(),
  status: mysqlEnum("status", ["CREATED", "AWAITING_PAYMENT", "PAID", "FULFILLMENT_QUEUED", "FULFILLMENT_PROCESSING", "FULFILLED", "FAILED", "CANCELLED", "REFUND_PENDING", "REFUNDED", "MANUAL_REVIEW"]).default("CREATED").notNull(),
  fulfillmentStatus: mysqlEnum("fulfillmentStatus", ["NOT_STARTED", "QUEUED", "PROCESSING", "SUBMITTED", "SUCCESS", "FAILED", "UNKNOWN", "MANUAL_REVIEW"]).default("NOT_STARTED").notNull(),
  // Phase 29 — manual-review resolution. When the seller marks an order
  // delivered by hand (they confirmed the bundle reached the customer
  // themselves), who did it and when, so the decision is auditable.
  // Null for every order that was delivered by the executor.
  manualDeliveredByUserId: int("manualDeliveredByUserId"),
  manualDeliveredAt: timestamp("manualDeliveredAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export const orderItems = mysqlTable("orderItems", {
  id: int("id").autoincrement().primaryKey(),
  orderId: int("orderId").notNull(),
  offerId: int("offerId"),
  productNameSnapshot: varchar("productNameSnapshot", { length: 160 }).notNull(),
  categorySnapshot: varchar("categorySnapshot", { length: 64 }).notNull(),
  valueSnapshot: varchar("valueSnapshot", { length: 64 }).notNull(),
  validitySnapshot: varchar("validitySnapshot", { length: 64 }).notNull(),
  unitPriceKes: int("unitPriceKes").notNull(),
  quantity: int("quantity").default(1).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export const paymentTransactions = mysqlTable("paymentTransactions", {
  id: int("id").autoincrement().primaryKey(),
  orderId: int("orderId").notNull(),
  provider: mysqlEnum("provider", ["daraja"]).default("daraja").notNull(),
  state: mysqlEnum("state", ["INITIATED", "PENDING", "SUCCESS", "FAILED", "CANCELLED", "UNKNOWN", "RECONCILIATION_REQUIRED"]).default("INITIATED").notNull(),
  amountKes: int("amountKes").notNull(),
  merchantRequestId: varchar("merchantRequestId", { length: 128 }),
  checkoutRequestId: varchar("checkoutRequestId", { length: 128 }),
  resultCode: varchar("resultCode", { length: 32 }),
  resultDescription: text("resultDescription"),
  providerReference: varchar("providerReference", { length: 64 }),
  callbackReceivedAt: timestamp("callbackReceivedAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, table => ({
  checkoutRequestUnique: uniqueIndex("payment_transactions_checkout_request_unique").on(table.checkoutRequestId),
  providerReferenceUnique: uniqueIndex("payment_transactions_provider_reference_unique").on(table.providerReference),
}));

export const fulfillmentAttempts = mysqlTable("fulfillmentAttempts", {
  id: int("id").autoincrement().primaryKey(),
  orderId: int("orderId").notNull(),
  storefrontId: int("storefrontId").notNull(),
  attemptKey: varchar("attemptKey", { length: 128 }).notNull(),
  provider: varchar("provider", { length: 64 }).notNull(),
  status: mysqlEnum("status", ["ACCEPTED", "DELIVERED", "FAILED", "PENDING", "PROCESSING", "UNKNOWN", "MANUAL_REVIEW"]).default("PENDING").notNull(),
  providerReference: varchar("providerReference", { length: 128 }),
  supplierReference: varchar("supplierReference", { length: 128 }),
  deviceLinkId: int("deviceLinkId"),
  claimedAt: timestamp("claimedAt"),
  errorCode: varchar("errorCode", { length: 64 }),
  errorMessage: text("errorMessage"),
  retryCount: int("retryCount").default(0).notNull(),
  lastCheckedAt: timestamp("lastCheckedAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, table => ({
  orderAttemptUnique: uniqueIndex("fulfillment_attempts_order_attempt_unique").on(table.orderId, table.attemptKey),
  providerReferenceUnique: uniqueIndex("fulfillment_attempts_provider_reference_unique").on(table.providerReference),
}));

// Phase 13 — Customers + Job Scheduler (Bingwa Auto APK port).
//
// A customer is a phone number the seller has transacted with, keyed by
// the canonical `+254…` phone (shared/phones.ts) so a customer joins
// their orders by phone. Totals only ever grow from verified paid
// orders (server/db.ts recordCustomerPurchaseWithDb); a row is created
// with zero totals when a customer first appears on an order. Phase 29
// — a contacts sync never creates a row; it only fills in a missing
// name for a customer who already exists. AUTO_OFF means the seller paused automation for this
// customer (they are still listed, just not scheduled/sent to); a
// BLACKLISTED customer is excluded from scheduled sales and, later,
// bulk SMS. `source` records where the row first came from.
export const customers = mysqlTable("customers", {
  id: int("id").autoincrement().primaryKey(),
  storefrontId: int("storefrontId").notNull(),
  phone: varchar("phone", { length: 16 }).notNull(),
  name: varchar("name", { length: 120 }),
  status: mysqlEnum("status", ["ACTIVE", "AUTO_OFF", "BLACKLISTED"]).default("ACTIVE").notNull(),
  source: mysqlEnum("source", ["order", "contacts"]).default("order").notNull(),
  totalPurchases: int("totalPurchases").default(0).notNull(),
  totalSpentKes: int("totalSpentKes").default(0).notNull(),
  lastPurchaseAt: timestamp("lastPurchaseAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, table => ({
  storefrontPhoneUnique: uniqueIndex("customers_storefront_phone_unique").on(table.storefrontId, table.phone),
}));

// A sale the seller asked to happen in the future. EXECUTED means the
// order was created and a Daraja STK Push payment request was sent to
// the customer — it does NOT mean the bundle was delivered. Delivery
// only happens after a verified payment (STK callback or C2B match)
// marks that order PAID, exactly like a shop checkout; see
// docs/phases/PHASE-13-CUSTOMERS-SCHEDULER.md. A sale left PENDING
// with blockedReason SUBSCRIPTION_REQUIRED is retried on the next
// promotion run; it is never failed for lack of a subscription.
export const scheduledSales = mysqlTable("scheduledSales", {
  id: int("id").autoincrement().primaryKey(),
  storefrontId: int("storefrontId").notNull(),
  customerPhone: varchar("customerPhone", { length: 16 }).notNull(),
  customerName: varchar("customerName", { length: 120 }),
  sellerOfferId: int("sellerOfferId").notNull(),
  scheduledFor: timestamp("scheduledFor").notNull(),
  notes: varchar("notes", { length: 500 }),
  status: mysqlEnum("status", ["PENDING", "EXECUTED", "CANCELLED", "FAILED"]).default("PENDING").notNull(),
  blockedReason: varchar("blockedReason", { length: 64 }),
  failureReason: varchar("failureReason", { length: 255 }),
  executedOrderId: int("executedOrderId"),
  executedAt: timestamp("executedAt"),
  lastCheckedAt: timestamp("lastCheckedAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, table => ({
  // A duplicate PENDING sale for the same phone + offer + time is
  // rejected in code; the status in the key lets a seller re-schedule
  // the same sale after the first one executed or was cancelled.
  pendingDuplicateUnique: uniqueIndex("scheduled_sales_pending_duplicate_unique").on(table.storefrontId, table.customerPhone, table.sellerOfferId, table.scheduledFor, table.status),
}));


// Phase 14 — Bulk SMS (Bingwa Auto APK port).
//
// A campaign is one message the seller asked to send to many customers.
// Sending happens on the executor phone via Android SmsManager (see
// server/db.ts nextBulkSmsBatchWithDb and android-executor); the server
// only queues recipients and records per-recipient outcomes. SMS is
// charged by the carrier, so no USSD token is ever debited for a bulk
// SMS and no subscription is required to send one — the APK gates Quick
// Dial/automation on a subscription, not Bulk SMS (see
// docs/phases/PHASE-14-BULK-SMS.md). A BLACKLISTED customer is never a
// recipient: they are excluded at creation and the exclusion is counted.
export const bulkSmsCampaigns = mysqlTable("bulkSmsCampaigns", {
  id: int("id").autoincrement().primaryKey(),
  storefrontId: int("storefrontId").notNull(),
  message: text("message").notNull(),
  templateKey: varchar("templateKey", { length: 32 }),
  recipientFilter: mysqlEnum("recipientFilter", ["ALL", "ACTIVE_ONLY", "FILTERED", "MANUAL"]).default("ALL").notNull(),
  recipientCount: int("recipientCount").default(0).notNull(),
  blacklistedExcluded: int("blacklistedExcluded").default(0).notNull(),
  simSlot: mysqlEnum("simSlot", ["AUTO", "SIM1", "SIM2"]).default("AUTO").notNull(),
  status: mysqlEnum("status", ["DRAFT", "QUEUED", "RUNNING", "COMPLETED", "FAILED", "CANCELLED"]).default("QUEUED").notNull(),
  sentCount: int("sentCount").default(0).notNull(),
  failedCount: int("failedCount").default(0).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export const bulkSmsRecipients = mysqlTable("bulkSmsRecipients", {
  id: int("id").autoincrement().primaryKey(),
  campaignId: int("campaignId").notNull(),
  customerId: int("customerId"),
  phone: varchar("phone", { length: 16 }).notNull(),
  status: mysqlEnum("status", ["PENDING", "SENT", "FAILED", "SKIPPED"]).default("PENDING").notNull(),
  error: varchar("error", { length: 255 }),
  sentAt: timestamp("sentAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, table => ({
  campaignPhoneUnique: uniqueIndex("bulk_sms_recipients_campaign_phone_unique").on(table.campaignId, table.phone),
}));

// Phase 18 — Stored-only Advanced Setup features, made real (Bingwa Auto
// APK port).
//
// One row per automatic SMS the server queues on a shop's behalf: a Welcome
// SMS is queued once per customer ever (targetKey = the customer's canonical
// phone); a global auto-confirmation SMS is queued once per order ever
// (targetKey = `order:<id>`). The unique index is the idempotency backstop —
// a duplicate Daraja callback can never queue the same SMS twice. The
// campaignId points at the Bulk SMS campaign the executor sends, so these
// messages travel the same Phase 14 path (same SIM choice, same queue, same
// "SENT means handed to the carrier" semantics) and are visible in the
// seller's Bulk SMS history.
export const sellerAutoSms = mysqlTable("sellerAutoSms", {
  id: int("id").autoincrement().primaryKey(),
  storefrontId: int("storefrontId").notNull(),
  // Phase 29 — CHECKING is the honest "we're checking your order"
  // message sent when the executor reports UNKNOWN. It is a separate
  // kind from CONFIRMATION so the once-per-order delivery-confirmation
  // guard is never consumed by the checking message.
  kind: mysqlEnum("kind", ["WELCOME", "CONFIRMATION", "CHECKING", "FAILED", "UNAVAILABLE", "DISABLED", "ALREADY_RECOMMENDED", "AUTO_SCHEDULED"]).notNull(),
  targetKey: varchar("targetKey", { length: 64 }).notNull(),
  campaignId: int("campaignId").notNull(),
  phone: varchar("phone", { length: 16 }).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, table => ({
  storefrontKindTargetUnique: uniqueIndex("seller_auto_sms_storefront_kind_target_unique").on(table.storefrontId, table.kind, table.targetKey),
}));

// Phase 16 — Permissions + Advanced Setup (Bingwa Auto APK port).
//
// One settings row per storefront. Defaults match the APK where the APK
// states one (USSD timeout 40s) and match
// current repo behaviour elsewhere (no delay after payment, NORMAL speed
// = the previous 15s poll interval, auto-retry on with a cap of 5 so no
// offer's own retry limit is lowered by default). See shared/
// sellerSettings.ts and docs/phases/PHASE-16-PERMISSIONS-ADVANCED-SETUP.md
// for which settings the executor/server honour today and which are
// stored-only.
export const sellerSettings = mysqlTable("sellerSettings", {
  id: int("id").autoincrement().primaryKey(),
  storefrontId: int("storefrontId").notNull().unique(),
  ussdSim: mysqlEnum("ussdSim", ["AUTO", "SIM1", "SIM2"]).default("AUTO").notNull(),
  ussdTimeoutSeconds: int("ussdTimeoutSeconds").default(40).notNull(),
  senderFilter: varchar("senderFilter", { length: 200 }).default("MPESA,SAFARICOM,BINGWA-PAY,334").notNull(),
  processPaybillSales: boolean("processPaybillSales").default(true).notNull(),
  delayAfterPaymentSeconds: int("delayAfterPaymentSeconds").default(0).notNull(),
  autoRetry: boolean("autoRetry").default(true).notNull(),
  autoRetryMax: int("autoRetryMax").default(5).notNull(),
  speedMode: mysqlEnum("speedMode", ["SLOW", "NORMAL", "FAST", "ULTRA"]).default("NORMAL").notNull(),
  remoteControl: boolean("remoteControl").default(false).notNull(),
  cloudSync: boolean("cloudSync").default(false).notNull(),
  keepScreenOn: boolean("keepScreenOn").default(false).notNull(),
  autoSaveContacts: boolean("autoSaveContacts").default(false).notNull(),
  resolveMaskedNumbers: boolean("resolveMaskedNumbers").default(false).notNull(),
  welcomeSms: boolean("welcomeSms").default(false).notNull(),
  welcomeSmsText: varchar("welcomeSmsText", { length: 500 }).default("").notNull(),
  globalAutoConfirmationSms: boolean("globalAutoConfirmationSms").default(false).notNull(),
  // Phase 47 — customer outcome messages (all default off).
  failedSms: boolean("failedSms").default(false).notNull(),
  failedSmsText: varchar("failedSmsText", { length: 500 }).default("").notNull(),
  unavailableSms: boolean("unavailableSms").default(false).notNull(),
  unavailableSmsText: varchar("unavailableSmsText", { length: 500 }).default("").notNull(),
  disabledSms: boolean("disabledSms").default(false).notNull(),
  disabledSmsText: varchar("disabledSmsText", { length: 500 }).default("").notNull(),
  alreadyRecommendedSms: boolean("alreadyRecommendedSms").default(false).notNull(),
  alreadyRecommendedSmsText: varchar("alreadyRecommendedSmsText", { length: 500 }).default("").notNull(),
  autoScheduledSms: boolean("autoScheduledSms").default(false).notNull(),
  autoScheduledSmsText: varchar("autoScheduledSmsText", { length: 500 }).default("").notNull(),
  // Phase 49 — M-PESA inbox + OFFERS auto-reply (all default off).
  mpesaInboxSync: boolean("mpesaInboxSync").default(false).notNull(),
  scanMissedSmsOnLaunch: boolean("scanMissedSmsOnLaunch").default(false).notNull(),
  offersAutoReply: boolean("offersAutoReply").default(false).notNull(),
  // Phase 49 — USSD settings the executor applies.
  retryDelaySeconds: int("retryDelaySeconds").default(0).notNull(),
  keyInputDelayMs: int("keyInputDelayMs").default(0).notNull(),
  autoCloseDialogs: boolean("autoCloseDialogs").default(true).notNull(),
  notifyOnFailed: boolean("notifyOnFailed").default(false).notNull(),
  notifyOnProcessing: boolean("notifyOnProcessing").default(true).notNull(),
  hapticFeedback: boolean("hapticFeedback").default(false).notNull(),
  // Phase 49 — app settings. weekStart + signatureLearningNumber are
  // stored-only; eddyPayApiToken is stored but never returned in full
  // (masked in sellerSettingsFromRow) and Eddy Pay is not connected.
  theme: mysqlEnum("theme", ["LIGHT", "DARK", "SYSTEM"]).default("SYSTEM").notNull(),
  weekStart: mysqlEnum("weekStart", ["MONDAY", "SUNDAY"]).default("MONDAY").notNull(),
  homeDataRange: mysqlEnum("homeDataRange", ["TODAY", "LAST_7_DAYS", "LAST_30_DAYS", "ALL_TIME"]).default("LAST_7_DAYS").notNull(),
  autoDeleteDays: int("autoDeleteDays").default(0).notNull(),
  newClientDays: int("newClientDays").default(7).notNull(),
  churnClientDays: int("churnClientDays").default(30).notNull(),
  signatureLearningNumber: varchar("signatureLearningNumber", { length: 32 }).default("").notNull(),
  clientToContactsSync: boolean("clientToContactsSync").default(false).notNull(),
  pushNotifications: boolean("pushNotifications").default(true).notNull(),
  eddyPayApiToken: varchar("eddyPayApiToken", { length: 255 }).default("").notNull(),
  // Phase 52 — "For all plans" overrides. PLAN = each plan's own setting
  // (today's behaviour); SIM1/SIM2 or ON/OFF override every plan.
  globalExecuteSim: mysqlEnum("globalExecuteSim", ["PLAN", "SIM1", "SIM2"]).default("PLAN").notNull(),
  globalMessageSim: mysqlEnum("globalMessageSim", ["PLAN", "SIM1", "SIM2"]).default("PLAN").notNull(),
  globalAutoRetry: mysqlEnum("globalAutoRetry", ["PLAN", "ON", "OFF"]).default("PLAN").notNull(),
  globalPoints: mysqlEnum("globalPoints", ["PLAN", "ON", "OFF"]).default("PLAN").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

// Phase 49 — M-PESA inbox. Payment SMS the executor phone synced from
// verified senders only (sellerSettings.senderFilter, checked on the
// phone and again on the server). A row is evidence for the seller to
// read — it is NOT a verified payment and never marks an order paid by
// itself (SMS text can be forged). Rerun links a row to an order only
// when its receipt code matches a payment the server already verified;
// otherwise it flags a candidate order for manual review
// (RERUN_QUEUED + rerunNote) without touching money state. dedupeHash
// is unique per storefront so the live receiver and the missed-messages
// scan can both report the same SMS safely.
export const mpesaInboxMessages = mysqlTable("mpesaInboxMessages", {
  id: int("id").autoincrement().primaryKey(),
  storefrontId: int("storefrontId").notNull(),
  deviceLinkId: int("deviceLinkId"),
  sender: varchar("sender", { length: 64 }).notNull(),
  body: text("body").notNull(),
  receiptCode: varchar("receiptCode", { length: 32 }),
  amountKes: int("amountKes"),
  phone: varchar("phone", { length: 16 }),
  receivedAt: timestamp("receivedAt").notNull(),
  dedupeHash: varchar("dedupeHash", { length: 128 }).notNull(),
  status: mysqlEnum("status", ["NEW", "MATCHED", "IGNORED", "RERUN_QUEUED"]).default("NEW").notNull(),
  matchedOrderId: int("matchedOrderId"),
  rerunNote: varchar("rerunNote", { length: 500 }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, table => ({
  storefrontDedupeUnique: uniqueIndex("mpesa_inbox_storefront_dedupe_unique").on(table.storefrontId, table.dedupeHash),
  storefrontReceivedIdx: index("mpesa_inbox_storefront_received_idx").on(table.storefrontId, table.receivedAt),
}));

export const backgroundJobs = mysqlTable("backgroundJobs", {
  id: int("id").autoincrement().primaryKey(),
  kind: mysqlEnum("kind", ["PAYMENT_RECONCILIATION", "FULFILLMENT", "NOTIFICATION", "ORDER_REVIEW"]).notNull(),
  status: mysqlEnum("status", ["QUEUED", "RUNNING", "SUCCEEDED", "FAILED", "MANUAL_REVIEW"]).default("QUEUED").notNull(),
  dedupeKey: varchar("dedupeKey", { length: 160 }).notNull(),
  payload: text("payload").notNull(),
  attempts: int("attempts").default(0).notNull(),
  maxAttempts: int("maxAttempts").default(3).notNull(),
  availableAt: timestamp("availableAt").defaultNow().notNull(),
  lockedAt: timestamp("lockedAt"),
  lockToken: varchar("lockToken", { length: 64 }),
  lastErrorCode: varchar("lastErrorCode", { length: 64 }),
  lastErrorMessage: text("lastErrorMessage"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, table => ({
  kindDedupeUnique: uniqueIndex("background_jobs_kind_dedupe_unique").on(table.kind, table.dedupeKey),
  }));

export const ledgerPostings = mysqlTable("ledgerPostings", {
  id: int("id").autoincrement().primaryKey(),
  publicId: varchar("publicId", { length: 48 }).notNull().unique(),
  idempotencyKey: varchar("idempotencyKey", { length: 160 }).notNull().unique(),
  storefrontId: int("storefrontId"),
  sourceType: varchar("sourceType", { length: 64 }).notNull(),
  sourceReference: varchar("sourceReference", { length: 128 }).notNull(),
  currency: varchar("currency", { length: 3 }).default("KES").notNull(),
  memo: varchar("memo", { length: 255 }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, table => ({
  sourceUnique: uniqueIndex("ledger_postings_source_unique").on(table.sourceType, table.sourceReference),
}));

export const ledgerEntries = mysqlTable("ledgerEntries", {
  id: int("id").autoincrement().primaryKey(),
  postingId: int("postingId").notNull(),
  accountCode: varchar("accountCode", { length: 96 }).notNull(),
  direction: mysqlEnum("direction", ["DEBIT", "CREDIT"]).notNull(),
  amountKes: int("amountKes").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, table => ({
  postingAccountDirectionUnique: uniqueIndex("ledger_entries_posting_account_direction_unique").on(table.postingId, table.accountCode, table.direction),
}));

export type User = typeof users.$inferSelect;
export type InsertUser = typeof users.$inferInsert;

export const accountingSettings = mysqlTable("accountingSettings", {
  id: int("id").primaryKey(),
  revenueShareBps: int("revenueShareBps").default(500).notNull(),
  tokenPriceKes: int("tokenPriceKes").default(5).notNull(),
  tokensPerOrder: int("tokensPerOrder").default(1).notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export const sellerBillingAccounts = mysqlTable("sellerBillingAccounts", {
  id: int("id").autoincrement().primaryKey(),
  storefrontId: int("storefrontId").notNull().unique(),
  mode: mysqlEnum("mode", ["REVENUE_SHARE", "TOKENS"]).default("REVENUE_SHARE").notNull(),
  creditBalanceKes: int("creditBalanceKes").default(0).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export const settlements = mysqlTable("settlements", {
  id: int("id").autoincrement().primaryKey(),
  publicId: varchar("publicId", { length: 48 }).notNull().unique(),
  storefrontId: int("storefrontId").notNull(),
  periodStart: varchar("periodStart", { length: 10 }).notNull(),
  periodEnd: varchar("periodEnd", { length: 10 }).notNull(),
  status: mysqlEnum("status", ["ISSUED", "PAID", "VOID"]).default("ISSUED").notNull(),
  commissionKes: int("commissionKes").default(0).notNull(),
  tokenUsageKes: int("tokenUsageKes").default(0).notNull(),
  tokenCreditKes: int("tokenCreditKes").default(0).notNull(),
  amountDueKes: int("amountDueKes").notNull(),
  orderCount: int("orderCount").default(0).notNull(),
  issuedAt: timestamp("issuedAt").defaultNow().notNull(),
  paidAt: timestamp("paidAt"),
  paidByUserId: int("paidByUserId"),
}, table => ({
  storefrontPeriodUnique: uniqueIndex("settlements_storefront_period_unique").on(table.storefrontId, table.periodStart),
}));

export const settlementLines = mysqlTable("settlementLines", {
  id: int("id").autoincrement().primaryKey(),
  settlementId: int("settlementId").notNull(),
  orderPublicId: varchar("orderPublicId", { length: 48 }),
  kind: mysqlEnum("kind", ["COMMISSION", "TOKEN_USAGE", "TOKEN_TOPUP", "ADJUSTMENT"]).notNull(),
  amountKes: int("amountKes").notNull(),
  ledgerPublicId: varchar("ledgerPublicId", { length: 48 }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, table => ({
  settlementLineUnique: uniqueIndex("settlement_lines_settlement_order_kind_unique").on(table.settlementId, table.orderPublicId, table.kind),
}));

export const auditEvents = mysqlTable("auditEvents", {
  id: int("id").autoincrement().primaryKey(),
  actorUserId: int("actorUserId").notNull(),
  action: varchar("action", { length: 64 }).notNull(),
  targetType: varchar("targetType", { length: 32 }).notNull(),
  targetReference: varchar("targetReference", { length: 128 }).notNull(),
  storefrontId: int("storefrontId"),
  detail: text("detail"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export type Order = typeof orders.$inferSelect;
export type OrderItem = typeof orderItems.$inferSelect;
export type PaymentTransaction = typeof paymentTransactions.$inferSelect;
export type FulfillmentAttempt = typeof fulfillmentAttempts.$inferSelect;
export type BackgroundJob = typeof backgroundJobs.$inferSelect;
export type LedgerPosting = typeof ledgerPostings.$inferSelect;
export type LedgerEntry = typeof ledgerEntries.$inferSelect;
export type C2bCallback = typeof c2bCallbacks.$inferSelect;
export type DeviceLink = typeof deviceLinks.$inferSelect;
export type StorefrontCard = typeof storefrontCards.$inferSelect;
export type OfferSchedule = typeof offerSchedules.$inferSelect;
export type OfferSignature = typeof offerSignatures.$inferSelect;
export type SignatureStep = typeof signatureSteps.$inferSelect;
export type UssdPurchase = typeof ussdPurchases.$inferSelect;
export type UssdSubscription = typeof ussdSubscriptions.$inferSelect;
export type UssdTokenBalance = typeof ussdTokenBalances.$inferSelect;
export type UssdTokenDebit = typeof ussdTokenDebits.$inferSelect;
export type TokenLedgerEntry = typeof tokenLedgerEntries.$inferSelect;
export type TokenReservation = typeof tokenReservations.$inferSelect;
export type StkCallback = typeof stkCallbacks.$inferSelect;
export type Customer = typeof customers.$inferSelect;
export type ScheduledSale = typeof scheduledSales.$inferSelect;
export type BulkSmsCampaign = typeof bulkSmsCampaigns.$inferSelect;
export type BulkSmsRecipient = typeof bulkSmsRecipients.$inferSelect;
export type SellerSettingsRow = typeof sellerSettings.$inferSelect;
export type MpesaInboxMessage = typeof mpesaInboxMessages.$inferSelect;
export type SellerApplication = typeof sellerApplications.$inferSelect;
export type SellerMembership = typeof sellerMemberships.$inferSelect;
export type AccountingSettings = typeof accountingSettings.$inferSelect;
export type SellerBillingAccount = typeof sellerBillingAccounts.$inferSelect;
export type Settlement = typeof settlements.$inferSelect;
export type SettlementLine = typeof settlementLines.$inferSelect;
export type AuditEvent = typeof auditEvents.$inferSelect;
export type AccountVerificationCode = typeof accountVerificationCodes.$inferSelect;
export type SupportMessage = typeof supportMessages.$inferSelect;
export type AdminOffer = typeof adminOffers.$inferSelect;
export type TokenOffer = typeof tokenOffers.$inferSelect;
export type PasskeyCredential = typeof passkeyCredentials.$inferSelect;
export type PasskeyChallenge = typeof passkeyChallenges.$inferSelect;
