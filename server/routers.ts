import { COOKIE_NAME } from "@shared/const";
import { z } from "zod";
import { getSessionCookieOptions } from "./_core/cookies";
import { systemRouter } from "./_core/systemRouter";
import { adminProcedure, protectedProcedure, publicProcedure, router, sellerProcedure } from "./_core/trpc";
import * as db from "./db";
import { getDarajaConfig, registerDarajaC2bUrls } from "./daraja";
import { normalizeSellerApplication, sellerApplicationInput, sellerPackageInput } from "./sellerValidation";

const storefrontSlugInput = z.object({
  slug: z.string().trim().min(3).max(96).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
});

const checkoutInput = z.object({
  storefrontSlug: z.string().trim().min(3).max(96).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
  offerId: z.number().int().positive(),
  quantity: z.number().int().min(1).max(10),
  payingPhone: z.string().trim().min(9).max(16),
  receivingPhone: z.string().trim().min(9).max(16),
  idempotencyKey: z.string().trim().min(16).max(96),
}).strict();

const deviceSecurityConfirmationInput = z.object({
  password: z.string().min(1).max(200).optional(),
  emailCode: z.string().trim().regex(/^\d{6}$/).optional(),
  passkey: z.object({
    credentialId: z.string().min(1).max(512),
    challenge: z.string().min(1).max(256),
    clientDataJSON: z.string().min(1).max(4096),
    authenticatorData: z.string().min(1).max(4096),
    signature: z.string().min(1).max(4096),
  }).strict().optional(),
}).strict().refine(
  value => [value.password, value.emailCode, value.passkey].filter(Boolean).length === 1,
  "Confirm with exactly one of passkey, password or email code.",
);

function passkeyContext(ctx: { req: any }) {
  const forwardedProto = String(ctx.req.headers?.["x-forwarded-proto"] || "").split(",")[0].trim();
  const protocol = forwardedProto || ctx.req.protocol || "https";
  const host = String(ctx.req.headers?.host || ctx.req.get?.("host") || "");
  return { origin: `${protocol}://${host}`, rpId: host.split(":")[0] };
}

export const appRouter = router({
  system: systemRouter,
  auth: router({
    // Phase 35: joining Bingwa means instant seller access — a plain
    // account is provisioned (shop + membership + seller role) the first
    // time it asks who it is, so no one meets a "seller access required"
    // gate. Suspended sellers keep role "seller" and are not resurrected.
    me: publicProcedure.query(async opts => {
      const user = opts.ctx.user;
      if (!user) return user;
      const membership = await db.ensureSellerAccess(user).catch(() => undefined);
      const current = membership && user.role === "user" ? { ...user, role: "seller" as const } : user;
      return { ...current, emailCodesConfigured: db.emailCodesConfigured() };
    }),
    // Phase 37 — email verification (kit-style 6-digit code).
    requestEmailVerification: protectedProcedure.mutation(({ ctx }) => db.requestEmailVerificationCode(ctx.user.id)),
    verifyEmail: protectedProcedure
      .input(z.object({ code: z.string().trim().regex(/^\d{6}$/) }))
      .mutation(({ ctx, input }) => db.verifyEmailVerificationCode(ctx.user.id, input.code)),
    logout: publicProcedure.mutation(({ ctx }) => {
      const cookieOptions = getSessionCookieOptions(ctx.req);
      ctx.res.clearCookie(COOKIE_NAME, { ...cookieOptions, maxAge: -1 });
      return { success: true } as const;
    }),
  }),
  orders: router({
    mine: protectedProcedure.query(async ({ ctx }) => {
      const orders = await db.listOrdersForUser(ctx.user.id);
      const items = await db.listItemsForOrders(orders.map(order => order.id));
      return orders.map(order => ({ ...order, items: items.filter(item => item.orderId === order.id) }));
    }),
  }),
  publicV1: router({
    storefront: router({
      catalogue: publicProcedure.input(storefrontSlugInput).query(({ input }) => db.listPublicCatalogueBySlug(input.slug)),
      info: publicProcedure.input(storefrontSlugInput).query(({ input }) => db.getPublicStorefrontInfo(input.slug)),
      cards: publicProcedure.input(storefrontSlugInput).query(({ input }) => db.listPublicStorefrontCards(input.slug)),
    }),
    orders: router({
      status: publicProcedure.input(z.object({ reference: z.string().trim().min(8).max(48) })).query(({ input }) => db.getPublicOrderStatus(input.reference)),
    }),
    checkout: router({
      createOrder: publicProcedure.input(checkoutInput).mutation(({ ctx, input }) => db.createCustomerOrder({ ...input, userId: ctx.user?.id })),
      initiateStkPush: publicProcedure.input(z.object({ reference: z.string().trim().min(8).max(48) })).mutation(({ input }) => db.initiateDarajaPayment(input.reference)),
    }),
  }),
  seller: router({
    security: router({
      status: protectedProcedure.query(({ ctx }) => db.accountSecurityStatus(ctx.user.id)),
      setPassword: protectedProcedure.input(z.object({
        currentPassword: z.string().max(200).optional(),
        newPassword: z.string().min(8).max(200),
      })).mutation(({ ctx, input }) => db.setAccountPassword(ctx.user.id, input.currentPassword ?? "", input.newPassword)),
      requestEmailCode: sellerProcedure.mutation(({ ctx }) => db.requestDeviceSecurityEmailCode(ctx.user.id)),
      passkeyRegistrationOptions: sellerProcedure.mutation(({ ctx }) => db.beginPasskeyRegistration(ctx.user.id, passkeyContext(ctx))),
      finishPasskeyRegistration: sellerProcedure.input(z.object({
        credentialId: z.string().min(1).max(512),
        publicKey: z.string().min(1).max(4096),
        algorithm: z.number().int(),
        transports: z.array(z.string().max(32)).max(10).optional(),
        challenge: z.string().min(1).max(256),
        clientDataJSON: z.string().min(1).max(4096),
        confirmation: deviceSecurityConfirmationInput,
      }).strict()).mutation(({ ctx, input }) => db.finishPasskeyRegistration(ctx.user.id, input, passkeyContext(ctx))),
      passkeyAuthenticationOptions: sellerProcedure.mutation(({ ctx }) => db.beginPasskeyAuthentication(ctx.user.id, passkeyContext(ctx))),
    }),
    myApplication: protectedProcedure.query(({ ctx }) => db.getSellerApplicationForUser(ctx.user.id)),
    // Phase 39 — contact + suggestion inbox (stored for admin, emailed to owner).
    support: router({
      send: sellerProcedure.input(z.object({
        kind: z.enum(["contact", "suggestion"]),
        subject: z.string().trim().max(160).optional(),
        message: z.string().trim().min(3).max(4000),
      })).mutation(({ ctx, input }) => db.createSupportMessage({ userId: ctx.user.id, ...input })),
    }),
    submitApplication: protectedProcedure.input(sellerApplicationInput).mutation(async ({ ctx, input }) => {
      try {
        const normalized = normalizeSellerApplication(input);
        return await db.createSellerApplication({ userId: ctx.user.id, ...normalized });
      } catch (error) {
        throw new Error(error instanceof Error ? error.message : "Seller application could not be submitted.");
      }
    }),
    dashboard: sellerProcedure.query(({ ctx }) => ctx.sellerMembership),
    // Phase 15 — Dashboard sales overview (Bingwa Auto APK port).
    // Success/Failed/Unmatched counts, airtime used, weekly chart data
    // and recent transactions for a time period; see
    // docs/phases/PHASE-15-TRANSACTIONS-DASHBOARD.md for what each
    // figure means. There is no airtime-balance source.
    dashboardOverview: sellerProcedure.input(z.object({
      timeFilter: z.enum(["ALL_TIME", "TODAY", "YESTERDAY", "LAST_7_DAYS", "LAST_30_DAYS"]).optional(),
    }).optional()).query(({ ctx, input }) => db.getSellerDashboardOverview(ctx.user.id, input ?? {})),
    // Phase 22 — Executor download on the dashboard + update notice. The
    // latest published build (from the server env, same source as
    // /api/executor/version) plus each linked phone's last reported
    // version, so the dashboard can show "Update available" per phone.
    executor: router({
      status: sellerProcedure.query(({ ctx }) => db.getSellerExecutorStatus(ctx.user.id)),
    }),
    catalogue: router({
      list: sellerProcedure.query(({ ctx }) => db.listSellerCatalogue(ctx.user.id)),
      create: sellerProcedure.input(sellerPackageInput).mutation(({ ctx, input }) => db.createSellerPackage(ctx.user.id, input)),
      update: sellerProcedure.input(sellerPackageInput.extend({ productId: z.number().int().positive() })).mutation(({ ctx, input }) => db.updateSellerPackage(ctx.user.id, input)),
      delete: sellerProcedure.input(z.object({ productIds: z.array(z.number().int().positive()).min(1).max(500) }).strict()).mutation(({ ctx, input }) => db.deleteSellerPackages(ctx.user.id, input.productIds)),
      // Phase 11 — Import/Export Offers + Signatures (Bingwa Auto APK port).
      // Files are parsed and validated server-side in shared/offers.ts; the
      // browser only uploads the raw JSON it read from disk.
      importOffers: sellerProcedure.input(z.object({ offers: z.array(z.unknown()) })).mutation(({ ctx, input }) => db.importSellerOffers(ctx.user.id, input.offers)),
      exportOffers: sellerProcedure.mutation(({ ctx }) => db.exportSellerOffers(ctx.user.id)),
      importSignatures: sellerProcedure.input(z.object({ signatures: z.array(z.unknown()) })).mutation(({ ctx, input }) => db.importSellerSignatures(ctx.user.id, input.signatures)),
      exportSignatures: sellerProcedure.mutation(({ ctx }) => db.exportSellerSignatures(ctx.user.id)),
      insertDefaultCatalog: sellerProcedure.mutation(({ ctx }) => db.insertDefaultCatalog(ctx.user.id)),
      // Phase 52 — Browse plans library: ready-made plans from the admin
      // catalog with real delivery stats; adding inserts them switched
      // off and never changes existing plans.
      library: sellerProcedure.query(({ ctx }) => db.listPlansLibrary(ctx.user.id)),
      addFromLibrary: sellerProcedure.input(z.object({
        externalKeys: z.array(z.string().trim().min(1).max(64)).min(1).max(200),
      }).strict()).mutation(({ ctx, input }) => db.addPlansFromLibrary(ctx.user.id, input.externalKeys)),
    }),
    storefront: router({
      update: sellerProcedure.input(z.object({
      name: z.string().trim().min(2).max(160),
      supportPhone: z.string().trim().min(9).max(16),
        contactEmail: z.string().trim().email().max(320).optional().or(z.literal("")),
        tillNumber: z.string().trim().min(5).max(32).optional().or(z.literal("")),
        c2bShortcode: z.string().trim().min(5).max(16).optional().or(z.literal("")),
        // Phase 49 — organisation name for the OFFERS reply header.
        organization: z.string().trim().max(160).optional().or(z.literal("")),
        status: z.enum(["draft", "open", "paused"]),
      })).mutation(({ ctx, input }) => db.updateSellerStorefront(ctx.user.id, input)),
      devices: router({
        list: sellerProcedure.query(({ ctx }) => db.listDeviceLinks(ctx.user.id)),
        create: sellerProcedure.input(z.object({ label: z.string().trim().min(2).max(64) })).mutation(({ ctx, input }) => db.createDeviceLink(ctx.user.id, input.label)),
        reveal: sellerProcedure.input(z.object({
          deviceLinkId: z.number().int().positive(),
          confirmation: deviceSecurityConfirmationInput,
        }).strict()).mutation(({ ctx, input }) => db.revealDeviceLinkToken(ctx.user.id, input.deviceLinkId, input.confirmation, passkeyContext(ctx))),
        revoke: sellerProcedure.input(z.object({
          deviceLinkId: z.number().int().positive(),
          confirmation: deviceSecurityConfirmationInput,
        }).strict()).mutation(({ ctx, input }) => db.revokeDeviceLink(ctx.user.id, input.deviceLinkId, input.confirmation, passkeyContext(ctx))),
        revokeRequirement: sellerProcedure.query(({ ctx }) => db.deviceSecurityStatus(ctx.user.id)),
        securityStatus: sellerProcedure.query(({ ctx }) => db.deviceSecurityStatus(ctx.user.id)),
        // Phase 16 — Permissions page. The last permission state each
        // executor phone reported (or null when it never reported); the
        // page shows Unknown for those and never guesses.
        status: sellerProcedure.query(({ ctx }) => db.listDevicePermissionStates(ctx.user.id)),
      }),
      cards: router({
        list: sellerProcedure.query(({ ctx }) => db.listSellerStorefrontCards(ctx.user.id)),
        save: sellerProcedure.input(z.object({ category: z.enum(["Data", "Minutes", "SMS"]), title: z.string().trim().min(2).max(160), description: z.string().trim().max(500).nullable().optional(), active: z.boolean() })).mutation(({ ctx, input }) => db.upsertSellerStorefrontCard(ctx.user.id, input)),
      }),
    }),
    operations: router({
      summary: sellerProcedure.query(({ ctx }) => db.getSellerOperationsSummary(ctx.user.id)),
    }),
    // Phase 15 — Transactions search/filters (Bingwa Auto APK port).
    // One query string matches customer name, phone (any form) or
    // amount; status and time filters are applied server-side so the
    // list stays tenant-scoped. Returns a page plus the counts for the
    // filter chips (computed before the status filter is applied).
    orders: router({
      list: sellerProcedure.input(z.object({
        search: z.string().trim().max(120).optional(),
        status: z.enum(["ALL", "PROCESSING", "SUCCESSFUL", "FAILED"]).optional(),
        timeFilter: z.enum(["ALL_TIME", "TODAY", "YESTERDAY", "LAST_7_DAYS", "LAST_30_DAYS"]).optional(),
        page: z.number().int().min(1).max(1000).optional(),
        pageSize: z.number().int().min(1).max(50).optional(),
      }).optional()).query(({ ctx, input }) => db.listSellerTransactions(ctx.user.id, input ?? {})),
      // Phase 29 — manual-review resolution. `get` is what the public
      // track-order view uses to show the seller their own resolve
      // actions (the executor opens that view in a WebView); it throws
      // for any order outside the seller's shop.
      get: sellerProcedure.input(z.object({
        reference: z.string().trim().min(8).max(48),
      })).query(({ ctx, input }) => db.getSellerOrderForResolution(ctx.user.id, input.reference)),
      retryManualReview: sellerProcedure.input(z.object({
        orderId: z.number().int().positive(),
      }).strict()).mutation(({ ctx, input }) => db.retryManualReviewOrder(ctx.user.id, input.orderId)),
      markDelivered: sellerProcedure.input(z.object({
        orderId: z.number().int().positive(),
      }).strict()).mutation(({ ctx, input }) => db.markOrderDelivered(ctx.user.id, input.orderId)),
    }),
    // Phase 12 — Buying Tokens / Subscriptions. The browser sends only a
    // plan code and a phone number; the price is looked up server-side
    // from shared/ussdPlans.ts and activation happens only from a verified
    // Daraja callback, never from a client-reported success.
    subscription: router({
      status: sellerProcedure.query(({ ctx }) => db.getUssdSubscriptionStatus(ctx.user.id)),
      buy: sellerProcedure.input(z.object({
        planCode: z.string().trim().min(1).max(64),
        phone: z.string().trim().min(9).max(16),
        // Phase 28 — one UUID per buy tap, resent on retry so a
        // double-tap can never double-charge. Optional: the server
        // generates one when the client sends none.
        idempotencyKey: z.string().uuid().optional(),
      }).strict()).mutation(({ ctx, input }) => db.buyUssdPlan(ctx.user.id, input)),
      // Phase 28 — read-only wallet statement (the token ledger).
      walletStatement: sellerProcedure.input(z.object({
        limit: z.number().int().min(1).max(100).optional(),
        offset: z.number().int().min(0).max(10000).optional(),
      }).optional()).query(({ ctx, input }) => db.getWalletStatement(ctx.user.id, input ?? {})),
    }),
    // Phase 13 — Customers + Job Scheduler (Bingwa Auto APK port).
    // Phone numbers are normalised server-side to +2547xxxxxxxx; search and
    // status filtering happen server-side so the list stays tenant-scoped.
    customers: router({
      list: sellerProcedure.input(z.object({
        search: z.string().trim().max(120).optional(),
        status: z.enum(["ALL", "ACTIVE", "AUTO_OFF", "BLACKLISTED"]).optional(),
        // Phase 29 — Purchased filter: true shows buyers only, false
        // shows rows with no purchases yet.
        purchased: z.boolean().optional(),
      }).optional()).query(({ ctx, input }) => db.listCustomers(ctx.user.id, input ?? {})),
      update: sellerProcedure.input(z.object({
        customerId: z.number().int().positive(),
        name: z.string().trim().max(120).optional(),
        status: z.enum(["ACTIVE", "AUTO_OFF", "BLACKLISTED"]).optional(),
      })).mutation(({ ctx, input }) => db.updateCustomer(ctx.user.id, input)),
      backfill: sellerProcedure.mutation(({ ctx }) => db.backfillCustomers(ctx.user.id)),
      requestContactsSync: sellerProcedure.mutation(({ ctx }) => db.requestContactsSync(ctx.user.id)),
    }),
    scheduler: router({
      list: sellerProcedure.input(z.object({
        tab: z.enum(["pending", "history"]),
      })).query(({ ctx, input }) => db.listScheduledSales(ctx.user.id, input)),
      create: sellerProcedure.input(z.object({
        customerPhone: z.string().trim().min(9).max(16),
        customerName: z.string().trim().max(120).optional(),
        sellerOfferId: z.number().int().positive(),
        scheduledFor: z.string().datetime({ offset: true }),
        notes: z.string().trim().max(500).optional(),
      })).mutation(({ ctx, input }) => db.createScheduledSale(ctx.user.id, input)),
      cancel: sellerProcedure.input(z.object({
        saleId: z.number().int().positive(),
      })).mutation(({ ctx, input }) => db.cancelScheduledSale(ctx.user.id, input.saleId)),
      // Manual promotion run (the heartbeat also runs it every 60s when the
      // Phase 9 scheduler is enabled). Safe to call repeatedly: due sales
      // are idempotent via the scheduled-sale-<id> order key.
      promoteDue: sellerProcedure.mutation(() => db.promoteDueScheduledSales()),
    }),
    // Phase 14 — Bulk SMS (Bingwa Auto APK port). Sending happens on the
    // executor phone via SmsManager; the server queues recipients and
    // records outcomes. No USSD token is debited and no subscription is
    // required to send — see docs/phases/PHASE-14-BULK-SMS.md.
    bulkSms: router({
      previewRecipients: sellerProcedure.input(z.object({
        recipientFilter: z.enum(["ALL", "ACTIVE_ONLY", "FILTERED", "MANUAL"]),
        search: z.string().trim().max(120).optional(),
        status: z.enum(["ALL", "ACTIVE", "AUTO_OFF", "BLACKLISTED"]).optional(),
        manualCustomerIds: z.array(z.number().int().positive()).max(2000).optional(),
        manualPhones: z.array(z.string().trim().min(9).max(16)).max(2000).optional(),
      })).query(({ ctx, input }) => db.previewBulkSmsRecipients(ctx.user.id, input)),
      create: sellerProcedure.input(z.object({
        message: z.string().min(1).max(2000),
        templateKey: z.enum(["data", "minutes", "sms", "follow_up", "thank_you"]).nullable().optional(),
        recipientFilter: z.enum(["ALL", "ACTIVE_ONLY", "FILTERED", "MANUAL"]),
        search: z.string().trim().max(120).optional(),
        status: z.enum(["ALL", "ACTIVE", "AUTO_OFF", "BLACKLISTED"]).optional(),
        manualCustomerIds: z.array(z.number().int().positive()).max(2000).optional(),
        manualPhones: z.array(z.string().trim().min(9).max(16)).max(2000).optional(),
        simSlot: z.enum(["AUTO", "SIM1", "SIM2"]),
      })).mutation(({ ctx, input }) => db.createBulkSmsCampaign(ctx.user.id, input)),
      list: sellerProcedure.query(({ ctx }) => db.listBulkSmsCampaigns(ctx.user.id)),
      get: sellerProcedure.input(z.object({
        campaignId: z.number().int().positive(),
      })).query(({ ctx, input }) => db.getBulkSmsCampaign(ctx.user.id, input.campaignId)),
      cancel: sellerProcedure.input(z.object({
        campaignId: z.number().int().positive(),
      })).mutation(({ ctx, input }) => db.cancelBulkSmsCampaign(ctx.user.id, input.campaignId)),
    }),
    // Phase 17 — Support & Help + Profile (Bingwa Auto APK port). The
    // profile is the shop's identity plus the automation pause switch;
    // the setup guide is computed from live server data (see
    // shared/setupGuide.ts) and never guesses a step. The pause is a
    // persisted flag — signing back in never clears it; only an explicit
    // resume here does. See docs/phases/PHASE-17-SUPPORT-PROFILE.md.
    profile: router({
      get: sellerProcedure.query(({ ctx }) => db.getSellerProfile(ctx.user.id)),
      setAutomationPaused: sellerProcedure.input(z.object({ paused: z.boolean() }).strict())
        .mutation(({ ctx, input }) => db.setAutomationPaused(ctx.user.id, input.paused)),
      setupGuide: sellerProcedure.query(({ ctx }) => db.getSetupGuide(ctx.user.id)),
    }),
    // Phase 16 — Advanced Setup (Bingwa Auto APK port). One settings row
    // per storefront; ranges and enums are checked again server-side in
    // shared/sellerSettings.ts, so a browser-sent value can never store
    // an out-of-range timeout or a bogus speed. See
    // docs/phases/PHASE-16-PERMISSIONS-ADVANCED-SETUP.md for which
    // settings the executor/server honour today and which are stored-only.
    settings: router({
      get: sellerProcedure.query(({ ctx }) => db.getSellerSettings(ctx.user.id)),
      update: sellerProcedure.input(z.object({
        ussdSim: z.enum(["AUTO", "SIM1", "SIM2"]).optional(),
        ussdTimeoutSeconds: z.number().int().min(10).max(120).optional(),
        senderFilter: z.string().max(200).optional(),
        processPaybillSales: z.boolean().optional(),
        delayAfterPaymentSeconds: z.number().int().min(0).max(300).optional(),
        autoRetry: z.boolean().optional(),
        autoRetryMax: z.number().int().min(0).max(5).optional(),
        speedMode: z.enum(["SLOW", "NORMAL", "FAST", "ULTRA"]).optional(),
        remoteControl: z.boolean().optional(),
        cloudSync: z.boolean().optional(),
        keepScreenOn: z.boolean().optional(),
        autoSaveContacts: z.boolean().optional(),
        resolveMaskedNumbers: z.boolean().optional(),
        welcomeSms: z.boolean().optional(),
        welcomeSmsText: z.string().max(500).optional(),
        globalAutoConfirmationSms: z.boolean().optional(),
        // Phase 47 — customer outcome messages. These were missing from
        // this strict input, so saving Advanced Setup with the message
        // fields present was rejected; added with Phase 48.
        failedSms: z.boolean().optional(),
        failedSmsText: z.string().max(500).optional(),
        unavailableSms: z.boolean().optional(),
        unavailableSmsText: z.string().max(500).optional(),
        disabledSms: z.boolean().optional(),
        disabledSmsText: z.string().max(500).optional(),
        alreadyRecommendedSms: z.boolean().optional(),
        alreadyRecommendedSmsText: z.string().max(500).optional(),
        autoScheduledSms: z.boolean().optional(),
        autoScheduledSmsText: z.string().max(500).optional(),
        // Phase 49 — M-PESA inbox, USSD and app settings. Ranges/enums
        // are checked again in shared/sellerSettings.ts.
        mpesaInboxSync: z.boolean().optional(),
        scanMissedSmsOnLaunch: z.boolean().optional(),
        offersAutoReply: z.boolean().optional(),
        retryDelaySeconds: z.number().int().min(0).max(120).optional(),
        keyInputDelayMs: z.number().int().min(0).max(5000).optional(),
        autoCloseDialogs: z.boolean().optional(),
        notifyOnFailed: z.boolean().optional(),
        notifyOnProcessing: z.boolean().optional(),
        hapticFeedback: z.boolean().optional(),
        theme: z.enum(["LIGHT", "DARK", "SYSTEM"]).optional(),
        weekStart: z.enum(["MONDAY", "SUNDAY"]).optional(),
        homeDataRange: z.enum(["TODAY", "LAST_7_DAYS", "LAST_30_DAYS", "ALL_TIME"]).optional(),
        autoDeleteDays: z.number().int().min(0).max(3650).optional(),
        newClientDays: z.number().int().min(1).max(90).optional(),
        churnClientDays: z.number().int().min(1).max(365).optional(),
        signatureLearningNumber: z.string().max(32).optional(),
        clientToContactsSync: z.boolean().optional(),
        pushNotifications: z.boolean().optional(),
        // Write-only secret: stored server-side, only ever returned
        // masked. Sending the masked value keeps the saved token.
        eddyPayApiToken: z.string().max(255).optional(),
        // Phase 52 — "For all plans" overrides.
        globalExecuteSim: z.enum(["PLAN", "SIM1", "SIM2"]).optional(),
        globalMessageSim: z.enum(["PLAN", "SIM1", "SIM2"]).optional(),
        globalAutoRetry: z.enum(["PLAN", "ON", "OFF"]).optional(),
        globalPoints: z.enum(["PLAN", "ON", "OFF"]).optional(),
      }).strict()).mutation(({ ctx, input }) => db.updateSellerSettings(ctx.user.id, input)),
    }),
    // Phase 49 — M-PESA Messages. Payment SMS synced by the executor
    // from verified senders. Rerun never marks an order paid from SMS
    // text alone: it links to an already-verified payment by receipt
    // code, or flags a matching waiting order for manual review.
    inbox: router({
      list: sellerProcedure.input(z.object({
        search: z.string().trim().max(120).optional(),
        limit: z.number().int().min(1).max(200).optional(),
      }).optional()).query(({ ctx, input }) => db.listMpesaInbox(ctx.user.id, input ?? {})),
      rerun: sellerProcedure.input(z.object({
        messageId: z.number().int().positive(),
      }).strict()).mutation(({ ctx, input }) => db.rerunMpesaInboxMessage(ctx.user.id, input.messageId)),
    }),
    // Phase 48 — Encrypted Backup & Restore. Export returns plaintext
    // JSON for the seller's own shop only; the browser encrypts it with
    // a password the server never sees. Restore receives the decrypted
    // JSON and validates it strictly in shared/backup.ts — tokens,
    // balances, subscriptions, orders and payments are never part of a
    // backup. See docs/phases/PHASE-48-ENCRYPTED-BACKUP-RESTORE.md.
    backup: router({
      export: sellerProcedure.input(z.object({
        collections: z.array(z.enum(["offers", "settings", "customers", "schedules"])).min(1).max(4),
      }).strict()).mutation(({ ctx, input }) => db.exportSellerBackup(ctx.user.id, input.collections)),
      restore: sellerProcedure.input(z.object({
        payload: z.unknown(),
      }).strict()).mutation(({ ctx, input }) => db.restoreSellerBackup(ctx.user.id, input.payload)),
    }),
  }),
  admin: router({
    daraja: router({
      registerC2b: adminProcedure.mutation(async () => {
        const config = getDarajaConfig();
        if (!config) throw new Error("M-Pesa payment is not configured.");
        const base = process.env.APP_BASE_URL ?? `http://localhost:${process.env.PORT || 3000}`;
        return registerDarajaC2bUrls({
          config,
          confirmationUrl: `${base}/api/daraja/c2b/confirmation`,
          validationUrl: `${base}/api/daraja/c2b/validation`,
        });
      }),
    }),
    sellerApplications: adminProcedure.query(() => db.listSellerApplications()),
    decideSellerApplication: adminProcedure.input(z.object({
      applicationId: z.number().int().positive(),
      decision: z.enum(["approved", "rejected", "suspended"]),
    })).mutation(({ ctx, input }) => db.reviewSellerApplication({ ...input, reviewedByUserId: ctx.user.id })),
    sellers: adminProcedure.query(() => db.listSellerAccounts()),
    supportMessages: adminProcedure.query(() => db.listSupportMessages()),
    // Phase 42 — admin-set offers published to sellers.
    offers: router({
      list: adminProcedure.query(() => db.listAdminOffers()),
      save: adminProcedure.input(z.object({
        id: z.number().int().positive().optional(),
        name: z.string().trim().min(2).max(160),
        type: z.enum(["data", "minutes", "sms"]),
        category: z.string().trim().max(64).nullable().optional(),
        priceKes: z.number().int().min(1).max(100000),
        safPriceKes: z.number().int().min(1).max(100000).nullable().optional(),
        ussdCode: z.string().trim().min(3).max(128),
        isTunukiwa: z.boolean().optional(),
        published: z.boolean().optional(),
      })).mutation(({ input }) => db.saveAdminOffer(input)),
      setPublished: adminProcedure.input(z.object({
        id: z.number().int().positive(),
        published: z.boolean(),
      })).mutation(({ input }) => db.setAdminOfferPublished(input)),
      delete: adminProcedure.input(z.object({ id: z.number().int().positive() }))
        .mutation(({ input }) => db.deleteAdminOffer(input.id)),
      seedFromDefault: adminProcedure.mutation(() => db.seedAdminOffersFromDefault()),
    }),
    // Phase 43 — admin-set token packs & subscription plans for sellers.
    tokenOffers: router({
      list: adminProcedure.query(() => db.listTokenOffers()),
      save: adminProcedure.input(z.object({
        id: z.number().int().positive().optional(),
        kind: z.enum(["TIME", "TOKENS"]),
        label: z.string().trim().min(2).max(80),
        durationDays: z.number().int().min(1).max(3650).nullable().optional(),
        tokensGranted: z.number().int().min(1).max(1000000).nullable().optional(),
        amountKes: z.number().int().min(1).max(1000000),
        badge: z.string().trim().max(40).nullable().optional(),
        published: z.boolean().optional(),
      })).mutation(({ input }) => db.saveTokenOffer(input)),
      setPublished: adminProcedure.input(z.object({
        id: z.number().int().positive(),
        published: z.boolean(),
      })).mutation(({ input }) => db.setTokenOfferPublished(input)),
      delete: adminProcedure.input(z.object({ id: z.number().int().positive() }))
        .mutation(({ input }) => db.deleteTokenOffer(input.id)),
      seedFromDefault: adminProcedure.mutation(() => db.seedTokenOffersFromDefault()),
    }),
    replySupportMessage: adminProcedure.input(z.object({
      messageId: z.number().int().positive(),
      reply: z.string().trim().min(1).max(4000),
    })).mutation(({ ctx, input }) => db.replySupportMessage({ ...input, adminUserId: ctx.user.id })),
    setSupportMessageStatus: adminProcedure.input(z.object({
      messageId: z.number().int().positive(),
      status: z.enum(["new", "read", "replied", "closed"]),
    })).mutation(({ input }) => db.setSupportMessageStatus(input)),
    updateSellerAccount: adminProcedure.input(z.object({
      userId: z.number().int().positive(),
      name: z.string().trim().min(1).max(120).optional(),
      shopName: z.string().trim().min(1).max(160).optional(),
      supportPhone: z.string().trim().max(20).nullable().optional(),
      notificationPhone: z.string().trim().max(20).nullable().optional(),
      contactEmail: z.string().trim().email().max(320).nullable().optional(),
      shopStatus: z.enum(["draft", "open", "paused"]).optional(),
      membershipStatus: z.enum(["active", "suspended"]).optional(),
      role: z.enum(["seller", "admin"]).optional(),
    }).strict()).mutation(({ ctx, input }) => db.updateSellerAccount(ctx.user.id, input)),
    reconcileStalePayments: adminProcedure.mutation(() => db.reconcileStaleDarajaPayments()),
    fulfillment: router({
      dispatch: adminProcedure.input(z.object({
        reference: z.string().trim().min(8).max(48),
        attemptKey: z.string().trim().min(16).max(128),
      })).mutation(({ input }) => db.dispatchFulfillment(input.reference, input.attemptKey)),
      lookup: adminProcedure.input(z.object({
        reference: z.string().trim().min(8).max(48),
        providerReference: z.string().trim().min(4).max(128),
      })).query(({ input }) => db.lookupFulfillment(input.reference, input.providerReference)),
    }),
  }),
});

export type AppRouter = typeof appRouter;
