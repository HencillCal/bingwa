import { COOKIE_NAME, ONE_YEAR_MS } from "@shared/const";
import type { Express, Request } from "express";
import * as db from "../db";
import { getRequestSessionCookieOptions } from "./cookies";
import { sdk } from "./sdk";

const DEV_OPEN_ID = "dev_local_seller";
const DEV_USER_NAME = "Local Dev Seller";

export function isDevLoginEnabled(env: NodeJS.ProcessEnv = process.env) {
  return env.NODE_ENV !== "production" && env.DEV_LOGIN_ENABLED === "true";
}

function isLoopback(req: Request) {
  const address = req.socket.remoteAddress ?? "";
  return address === "127.0.0.1" || address === "::1" || address === "::ffff:127.0.0.1";
}

// Dev-only: phones on the same Wi-Fi test the seller UI through the LAN address.
function isPrivateNetwork(req: Request) {
  const address = (req.socket.remoteAddress ?? "").replace(/^::ffff:/, "");
  return /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(address);
}

export function registerDevLoginRoutes(app: Express) {
  if (!isDevLoginEnabled()) return;

  console.log("[Auth] Local dev login enabled (POST /api/dev/login)");

  app.get("/api/dev/login/status", (_req, res) => res.json({ enabled: true }));

  app.post("/api/dev/login", async (req, res) => {
    if (!isLoopback(req) && !isPrivateNetwork(req)) {
      return res.status(403).json({ error: "Local dev login only accepts requests from this machine or the local network." });
    }
    try {
      const account = await db.ensureDevSellerAccount(DEV_OPEN_ID, DEV_USER_NAME);
      const sessionToken = await sdk.createSessionToken(DEV_OPEN_ID, {
        name: DEV_USER_NAME,
        expiresInMs: ONE_YEAR_MS,
      });
      res.cookie(COOKIE_NAME, sessionToken, { ...getRequestSessionCookieOptions(req), maxAge: ONE_YEAR_MS });
      return res.json({ ok: true, ...account });
    } catch (error) {
      console.error("[Auth] Dev login failed:", error instanceof Error ? error.message : "unknown error");
      return res.status(500).json({ error: "Dev login failed." });
    }
  });
}
