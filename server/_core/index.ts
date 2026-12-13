import "dotenv/config";
import express from "express";
import { createServer } from "http";
import { createReadStream, existsSync } from "fs";
import { resolve } from "path";
import { createExpressMiddleware } from "@trpc/server/adapters/express";
import { registerOAuthRoutes } from "./oauth";
import { registerGoogleAuthRoutes } from "./googleAuth";
import { registerDevLoginRoutes } from "./devLogin";
import { registerAccountAuthRoutes } from "./accountAuth";
import { originCheck, rateLimit, securityHeaders } from "./security";
import { publicPlatformScript } from "./publicConfig";
import { appRouter } from "../routers";
import { createContext } from "./context";
import { serveStatic, setupVite } from "./vite";
import { applyDarajaCallback, applyDarajaC2bCallback, authenticateDeviceToken, claimNextDeviceJob, createPackageForStorefront, createPhase9DatabaseScheduler, getDeviceStatus, getSellerSettingsForStorefront, listCatalogueForStorefront, listOpenStorefrontSlugs, nextBulkSmsBatch, promoteDueScheduledSales, recordStkCallbackRaw, reportBulkSmsRecipient, reportDeviceAppVersion, reportDeviceJob, reportDevicePermissions, syncDeviceContacts, syncMpesaInbox, updateDeviceLinkLine, updateSellerSettingsForDevice } from "../db";
import { buildRobotsTxt, buildSitemapXml } from "../seo";
import { sellerPackageInput } from "../sellerValidation";
import { parseDarajaCallback, parseDarajaC2bCallback } from "../daraja";

async function startServer() {
  const app = express();
  const server = createServer(app);
  // Phase 46 — strong security: no framework fingerprint, real client
  // IP behind nginx/Cloudflare, security headers, CSRF origin check,
  // rate limits, and small body limits (was 50mb — a memory-exhaustion
  // invitation; the largest real payload, contacts sync, is far below
  // 2mb).
  app.disable("x-powered-by");
  app.set("trust proxy", 1);
  app.use(securityHeaders);
  app.use(originCheck);
  app.use("/api/auth", rateLimit({ windowMs: 15 * 60_000, max: 60, scope: "auth" }));
  app.use("/api", rateLimit({ windowMs: 60_000, max: 600, scope: "api" }));
  app.use(express.json({ limit: "2mb" }));
  app.use(express.urlencoded({ limit: "100kb", extended: true }));
  app.get("/api/health", (_req, res) => res.json({ status: "ok" }));
  // The executor's "Check update" reads the build the operator publishes for this server.
  app.get("/api/executor/version", (req, res) => {
    const versionCode = Number.parseInt(process.env.EXECUTOR_VERSION_CODE ?? "", 10);
    const publishedApk = resolve(process.cwd(), "apks", "bingwa-executor.apk");
    const explicitApkUrl = (process.env.EXECUTOR_APK_URL ?? "").trim();
    const apkUrl = explicitApkUrl || (existsSync(publishedApk) ? `${req.protocol}://${req.get("host")}/api/executor/apk` : null);
    return res.set("Cache-Control", "no-store").status(200).json({
      versionName: (process.env.EXECUTOR_VERSION_NAME ?? "").trim() || "0.2.9",
      versionCode: Number.isSafeInteger(versionCode) && versionCode > 0 ? versionCode : 11,
      apkUrl,
    });
  });
  // The latest executor build, so the app can install an update it was told about.
  // The download name is set explicitly: without a Content-Disposition the
  // browser names the file from the URL (/api/executor/apk -> "apk.apk").
  app.get("/api/executor/apk", (_req, res) => {
    const publishedApk = resolve(process.cwd(), "apks", "bingwa-executor.apk");
    if (!existsSync(publishedApk)) return res.status(404).json({ error: "No executor build is published." });
    res.set("Cache-Control", "no-store");
    res.set("Content-Type", "application/vnd.android.package-archive");
    res.set("Content-Disposition", 'attachment; filename="Bingwa seller.apk"');
    return createReadStream(publishedApk).on("error", () => res.destroy()).pipe(res);
  });
  // The shop app download was removed 2026-12-05 (Phase 23 follow-up):
  // the executor app already opens the shop, so a separate "Bingwa app"
  // (web wrapper) download on the home page was redundant. The
  // android-webapp source and apks/bingwa-web.apk still exist — only the
  // website download is gone.
  app.get("/api/platform/config.js", (_req, res) => {
    res.set("Cache-Control", "no-store").type("application/javascript").send(publicPlatformScript());
  });
  // Phase 30 — SEO. Real robots.txt / sitemap.xml, registered before the
  // SPA catch-all: the catch-all used to answer both with the shell HTML
  // (and Cloudflare appended its managed content-signals template to the
  // robots response). The sitemap degrades to static pages only when the
  // database is unreachable — a missing shop list must never 500 the file.
  app.get("/robots.txt", (_req, res) => {
    res.set("Cache-Control", "public, max-age=3600").type("text/plain").send(buildRobotsTxt());
  });
  app.get("/sitemap.xml", async (_req, res) => {
    try {
      const shops = await listOpenStorefrontSlugs();
      res.set("Cache-Control", "public, max-age=3600").type("application/xml").send(buildSitemapXml(shops));
    } catch (error) {
      console.error("[SEO] Sitemap shop list failed, serving static pages only:", error instanceof Error ? error.message : "unknown error");
      res.set("Cache-Control", "public, max-age=3600").type("application/xml").send(buildSitemapXml([]));
    }
  });
  app.post("/api/daraja/callback", async (req, res) => {
    // Phase 28 — store the raw body before parsing, so a mis-parsed
    // callback can always be re-examined (the 2026-12-10 live failure
    // could not be). Best-effort: never fail the callback on a
    // logging error.
    await recordStkCallbackRaw(req.body);
    const callback = parseDarajaCallback(req.body);
    if (!callback) return res.status(400).json({ ResultCode: 1, ResultDesc: "Invalid Daraja callback." });
    try {
      const result = await applyDarajaCallback(callback);
      return res.status(200).json({ ResultCode: 0, ResultDesc: "Accepted", status: result.status });
    } catch (error) {
      console.error("[Daraja] Callback processing failed:", error instanceof Error ? error.message : "unknown error");
      return res.status(500).json({ ResultCode: 1, ResultDesc: "Callback processing failed." });
    }
  });
  app.post("/api/daraja/c2b/validation", async (req, res) => {
    const callback = parseDarajaC2bCallback(req.body);
    if (!callback) return res.status(400).json({ ResultCode: 1, ResultDesc: "Invalid C2B validation payload." });
    return res.status(200).json({ ResultCode: 0, ResultDesc: "Accepted" });
  });
  app.post("/api/daraja/c2b/confirmation", async (req, res) => {
    const callback = parseDarajaC2bCallback(req.body);
    if (!callback) return res.status(400).json({ ResultCode: 1, ResultDesc: "Invalid C2B confirmation payload." });
    try {
      const result = await applyDarajaC2bCallback(callback);
      return res.status(200).json({ ResultCode: 0, ResultDesc: "Accepted", status: result.status });
    } catch (error) {
      console.error("[Daraja] C2B confirmation processing failed:", error instanceof Error ? error.message : "unknown error");
      return res.status(500).json({ ResultCode: 1, ResultDesc: "C2B confirmation processing failed." });
    }
  });
  const deviceAuthorization = async (authorization: string | undefined) => {
    const token = authorization?.startsWith("Bearer ") ? authorization.slice("Bearer ".length).trim() : "";
    if (!token) return null;
    try { return await authenticateDeviceToken(token); } catch { return null; }
  };
  app.get("/api/device/next-job", async (req, res) => {
    const auth = await deviceAuthorization(req.headers.authorization);
    if (!auth) return res.status(401).json({ error: "Invalid device token." });
    // Phase 22 — the executor reports the version it runs on every poll.
    // Best-effort only: a missing or malformed version must never break
    // job claiming, so failures here are swallowed.
    try {
      const versionName = typeof req.query.appVersionName === "string" ? req.query.appVersionName : "";
      const versionCode = typeof req.query.appVersionCode === "string" ? req.query.appVersionCode : "";
      if (versionName && versionCode) await reportDeviceAppVersion(auth.link.id, { versionName, versionCode });
    } catch { /* version reporting never blocks the poll */ }
    try {
      const result = await claimNextDeviceJob(auth.link.id);
      return res.status(200).json({ storefront: { slug: auth.storefront.slug, name: auth.storefront.name }, job: result.job, blockedReason: result.blockedReason, ussdAccess: result.ussdAccess });
    } catch (error) {
      console.error("[Device] Claim failed:", error instanceof Error ? error.message : "unknown error");
      return res.status(500).json({ error: "Claim failed." });
    }
  });
  app.post("/api/device/report", async (req, res) => {
    const auth = await deviceAuthorization(req.headers.authorization);
    if (!auth) return res.status(401).json({ error: "Invalid device token." });
    const body = req.body as { attemptKey?: unknown; status?: unknown; message?: unknown; receipt?: unknown };
    if (typeof body?.attemptKey !== "string" || !["DELIVERED", "FAILED", "UNKNOWN"].includes(String(body.status))) {
      return res.status(400).json({ error: "attemptKey and status (DELIVERED, FAILED, UNKNOWN) are required." });
    }
    try {
      const result = await reportDeviceJob(auth.link.id, body.attemptKey, {
        status: body.status as "DELIVERED" | "FAILED" | "UNKNOWN",
        message: typeof body.message === "string" ? body.message.slice(0, 500) : null,
        receipt: typeof body.receipt === "string" ? body.receipt.slice(0, 64) : null,
      });
      return res.status(200).json(result);
    } catch (error) {
      console.error("[Device] Report failed:", error instanceof Error ? error.message : "unknown error");
      return res.status(400).json({ error: error instanceof Error ? error.message : "Report failed." });
    }
  });
  app.get("/api/device/status", async (req, res) => {
    const auth = await deviceAuthorization(req.headers.authorization);
    if (!auth) return res.status(401).json({ error: "Invalid device token." });
    try {
      return res.status(200).json(await getDeviceStatus(auth.link.id));
    } catch (error) {
      console.error("[Device] Status failed:", error instanceof Error ? error.message : "unknown error");
      return res.status(500).json({ error: "Status failed." });
    }
  });
  // Phase 16 — Permissions. The executor reports which Android
  // permissions and services are actually granted on the phone (the web
  // cannot check or grant them itself). The pairing token scopes the
  // report to the linked storefront; the Permissions page shows the last
  // reported state, or Unknown when the phone has never reported.
  // Phase 18 — Cloud Sync gates this upload: when the seller has it off,
  // the server answers 403 (the server function enforces it too).
  app.post("/api/device/permissions-report", async (req, res) => {
    const auth = await deviceAuthorization(req.headers.authorization);
    if (!auth) return res.status(401).json({ error: "Invalid device token." });
    const body = req.body as { permissions?: unknown };
    if (!body || typeof body.permissions !== "object" || body.permissions === null || Array.isArray(body.permissions)) {
      return res.status(400).json({ error: "permissions must be an object." });
    }
    try {
      const settings = await getSellerSettingsForStorefront(auth.storefront.id);
      if (!settings.cloudSync) return res.status(403).json({ error: "Cloud sync is off for this shop — turn it on in Advanced Setup to upload permission reports." });
      return res.status(200).json(await reportDevicePermissions(auth.link.id, body.permissions));
    } catch (error) {
      console.error("[Device] Permissions report failed:", error instanceof Error ? error.message : "unknown error");
      return res.status(400).json({ error: error instanceof Error ? error.message : "Permissions report failed." });
    }
  });
  // Phase 23 — Settings sync, both ways. The executor app edits the same
  // Advanced Setup settings the website edits: the pairing token scopes
  // the write to the linked storefront, and the same server-side
  // validation runs as for the website form. The phone only sends the
  // settings it applies (SIM, timeout, delay, speed, screen, remote
  // control, cloud sync); the server rejects unknown keys, so the app
  // cannot touch anything else.
  app.post("/api/device/settings", async (req, res) => {
    const auth = await deviceAuthorization(req.headers.authorization);
    if (!auth) return res.status(401).json({ error: "Invalid device token." });
    try {
      return res.status(200).json(await updateSellerSettingsForDevice(auth.storefront.id, req.body ?? {}));
    } catch (error) {
      console.error("[Device] Settings update failed:", error instanceof Error ? error.message : "unknown error");
      return res.status(400).json({ error: error instanceof Error ? error.message : "Settings could not be saved." });
    }
  });
  // Phase 13 — Contacts sync. The executor reads the seller's device
  // contacts (READ_CONTACTS, granted on the device) and posts them here
  // after the seller asks for a sync from the web Customers page. The
  // pairing token scopes the write to the linked storefront; only names
  // are stored, never any other contact detail.
  // Phase 18 — Cloud Sync gates this upload (403 when off).
  app.post("/api/device/contacts-sync", async (req, res) => {
    const auth = await deviceAuthorization(req.headers.authorization);
    if (!auth) return res.status(401).json({ error: "Invalid device token." });
    const body = req.body as { contacts?: unknown };
    if (!Array.isArray(body?.contacts)) return res.status(400).json({ error: "contacts must be an array of { phone, name }." });
    const contacts = (body.contacts as unknown[]).slice(0, 2000).map(item => {
      const entry = (item ?? {}) as { phone?: unknown; name?: unknown };
      return {
        phone: typeof entry.phone === "string" ? entry.phone : "",
        name: typeof entry.name === "string" ? entry.name.slice(0, 120) : null,
      };
    });
    try {
      const settings = await getSellerSettingsForStorefront(auth.storefront.id);
      if (!settings.cloudSync) return res.status(403).json({ error: "Cloud sync is off for this shop — turn it on in Advanced Setup to sync contacts." });
      const result = await syncDeviceContacts(auth.storefront.id, contacts);
      return res.status(200).json(result);
    } catch (error) {
      console.error("[Device] Contacts sync failed:", error instanceof Error ? error.message : "unknown error");
      return res.status(500).json({ error: "Contacts could not be synced." });
    }
  });
  // Phase 49 — M-PESA inbox sync. The executor posts payment SMS it read
  // from verified senders (live receiver + missed-messages scan). The
  // pairing token scopes the write to the linked storefront; the server
  // re-checks the verified-sender filter, dedupes by hash, and parses
  // receipt/amount/phone. A synced SMS never marks an order paid.
  app.post("/api/device/mpesa-inbox", async (req, res) => {
    const auth = await deviceAuthorization(req.headers.authorization);
    if (!auth) return res.status(401).json({ error: "Invalid device token." });
    const body = req.body as { messages?: unknown };
    if (!Array.isArray(body?.messages)) return res.status(400).json({ error: "messages must be an array of { sender, body, receivedAt }." });
    const messages = (body.messages as unknown[]).slice(0, 200).map(item => {
      const entry = (item ?? {}) as { sender?: unknown; body?: unknown; receivedAt?: unknown };
      return {
        sender: typeof entry.sender === "string" ? entry.sender.slice(0, 64) : "",
        body: typeof entry.body === "string" ? entry.body.slice(0, 2000) : "",
        receivedAt: typeof entry.receivedAt === "string" ? entry.receivedAt : "",
      };
    });
    try {
      const settings = await getSellerSettingsForStorefront(auth.storefront.id);
      if (!settings.cloudSync) return res.status(403).json({ error: "Cloud sync is off for this shop — turn it on in Advanced Setup to sync M-PESA messages." });
      if (!settings.mpesaInboxSync) return res.status(403).json({ error: "M-PESA inbox sync is off for this shop — turn it on in Advanced Setup." });
      return res.status(200).json(await syncMpesaInbox(auth.link.id, messages));
    } catch (error) {
      console.error("[Device] M-PESA inbox sync failed:", error instanceof Error ? error.message : "unknown error");
      return res.status(500).json({ error: "M-PESA messages could not be synced." });
    }
  });
  // Phase 14 — Bulk SMS. The executor polls for the next batch of a
  // queued campaign (20 recipients at a time) and reports each outcome.
  // Sending itself happens on the phone via SmsManager; the server only
  // queues and records. "SENT" means the phone handed the message to the
  // carrier, not that the customer received it.
  app.get("/api/device/next-bulk-sms", async (req, res) => {
    const auth = await deviceAuthorization(req.headers.authorization);
    if (!auth) return res.status(401).json({ error: "Invalid device token." });
    try {
      return res.status(200).json(await nextBulkSmsBatch(auth.link.id));
    } catch (error) {
      console.error("[Device] Next bulk SMS failed:", error instanceof Error ? error.message : "unknown error");
      return res.status(500).json({ error: "Bulk SMS batch could not be loaded." });
    }
  });
  app.post("/api/device/bulk-sms-report", async (req, res) => {
    const auth = await deviceAuthorization(req.headers.authorization);
    if (!auth) return res.status(401).json({ error: "Invalid device token." });
    const body = req.body as { campaignId?: unknown; phone?: unknown; status?: unknown; error?: unknown };
    if (typeof body?.campaignId !== "number" || typeof body?.phone !== "string" || !["SENT", "FAILED"].includes(String(body.status))) {
      return res.status(400).json({ error: "campaignId, phone and status (SENT, FAILED) are required." });
    }
    try {
      const result = await reportBulkSmsRecipient(auth.link.id, {
        campaignId: body.campaignId,
        phone: body.phone,
        status: body.status as "SENT" | "FAILED",
        error: typeof body.error === "string" ? body.error.slice(0, 255) : null,
      });
      return res.status(200).json({ duplicate: result.duplicate, status: result.recipient.status });
    } catch (error) {
      console.error("[Device] Bulk SMS report failed:", error instanceof Error ? error.message : "unknown error");
      return res.status(400).json({ error: error instanceof Error ? error.message : "Bulk SMS report failed." });
    }
  });
  app.post("/api/device/line", async (req, res) => {
    const auth = await deviceAuthorization(req.headers.authorization);
    if (!auth) return res.status(401).json({ error: "Invalid device token." });
    const body = req.body as { phoneNumber?: unknown; simLabel?: unknown };
    const phoneNumber = typeof body?.phoneNumber === "string" ? body.phoneNumber.trim() : "";
    if (!/^\+?\d{9,15}$/.test(phoneNumber)) {
      return res.status(400).json({ error: "phoneNumber must be 9-15 digits, optionally prefixed with +." });
    }
    try {
      const result = await updateDeviceLinkLine(auth.link.id, {
        phoneNumber,
        simLabel: typeof body.simLabel === "string" ? body.simLabel.slice(0, 64) : null,
      });
      return res.status(200).json(result);
    } catch (error) {
      console.error("[Device] Line update failed:", error instanceof Error ? error.message : "unknown error");
      return res.status(400).json({ error: error instanceof Error ? error.message : "Line update failed." });
    }
  });
  app.get("/api/device/plans", async (req, res) => {
    const auth = await deviceAuthorization(req.headers.authorization);
    if (!auth) return res.status(401).json({ error: "Invalid device token." });
    try {
      const rows = await listCatalogueForStorefront(auth.storefront.id);
      return res.status(200).json({
        storefront: { slug: auth.storefront.slug, name: auth.storefront.name },
        plans: rows.map(({ offer, product }) => ({
          id: product.id,
          name: product.name,
          category: product.category,
          value: product.value,
          validity: product.validity,
          description: product.description,
          priceKes: offer.priceKes,
          available: offer.available,
          ussdCode: offer.ussdCode,
          executeSim: offer.executeSim,
          updatedAt: offer.updatedAt,
        })),
      });
    } catch (error) {
      console.error("[Device] Plans list failed:", error instanceof Error ? error.message : "unknown error");
      return res.status(500).json({ error: "Plans could not be loaded." });
    }
  });
  app.post("/api/device/plans", async (req, res) => {
    const auth = await deviceAuthorization(req.headers.authorization);
    if (!auth) return res.status(401).json({ error: "Invalid device token." });
    const parsed = sellerPackageInput.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Check the plan details." });
    }
    try {
      const created = await createPackageForStorefront(auth.storefront.id, parsed.data);
      return res.status(201).json({ id: created.productId, storefrontId: created.storefrontId });
    } catch (error) {
      console.error("[Device] Plan create failed:", error instanceof Error ? error.message : "unknown error");
      return res.status(500).json({ error: "Plan could not be saved." });
    }
  });
  registerOAuthRoutes(app);
  registerGoogleAuthRoutes(app);
  registerDevLoginRoutes(app);
  registerAccountAuthRoutes(app);
  // tRPC API
  app.use(
    "/api/trpc",
    createExpressMiddleware({
      router: appRouter,
      createContext,
    })
  );
  app.use((error: unknown, _req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (error instanceof SyntaxError && "body" in error) {
      return res.status(400).json({ ResultCode: 1, ResultDesc: "Invalid JSON callback." });
    }
    return next(error);
  });
  // development mode uses Vite, production mode uses static files
  if (process.env.NODE_ENV === "development") {
    await setupVite(app, server);
  } else {
    serveStatic(app);
  }

  const port = Number(process.env.PORT || "3000");
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Invalid PORT");
  server.on("error", error => { console.error("Server failed:", error.message); process.exit(1); });
  server.listen(port, "0.0.0.0", async () => {
    console.log(`Server listening on port ${port} — open http://localhost:${port}`);
    if (process.env.WORKER_SCHEDULER_ENABLED === "true") {
      try {
        const scheduler = await createPhase9DatabaseScheduler(Number(process.env.WORKER_SCHEDULER_INTERVAL_MS || "5000"));
        scheduler.start();
        const stop = () => { scheduler.stop(); server.close(); };
        process.once("SIGTERM", stop);
        process.once("SIGINT", stop);
        console.log("Phase 9 worker scheduler started");
      } catch (error) {
        console.error("Phase 9 worker scheduler failed to start:", error instanceof Error ? error.message : "unknown error");
      }
      // Phase 13 — promote due scheduled sales every 60s. Promotion never
      // fabricates a payment: it creates an AWAITING_PAYMENT order and asks
      // Daraja to STK Push the customer; fulfilment only follows a verified
      // payment. A run is safe to overlap or repeat (idempotent order key).
      const promoteTimer = setInterval(() => {
        promoteDueScheduledSales().catch(error => {
          console.error("[Scheduler] Scheduled-sale promotion failed:", error instanceof Error ? error.message : "unknown error");
        });
      }, 60_000);
      promoteTimer.unref?.();
      process.once("SIGTERM", () => clearInterval(promoteTimer));
      process.once("SIGINT", () => clearInterval(promoteTimer));
    }
  });
}

startServer().catch(error => { console.error(error); process.exit(1); });
