import { COOKIE_NAME, SESSION_MS } from "@shared/const";
import {
  normalizeEmail,
  normalizeKenyanPhone,
  normalizePaymentNumber,
  normalizeUsername,
  validateDisplayName,
  validateEmail,
  validatePassword,
  validatePaymentNumber,
  validatePhone,
  validateUsername,
} from "@shared/authRules";
import { randomUUID } from "node:crypto";
import type { Express, Request, Response } from "express";
import * as db from "../db";
import { hashPassword, verifyPassword } from "../auth/password";
import { getRequestSessionCookieOptions } from "./cookies";
import { clientIp } from "./security";
import { sdk } from "./sdk";

const ATTEMPT_WINDOW_MS = 15 * 60_000;
const MAX_ATTEMPTS = 10;
const attempts = new Map<string, { count: number; resetAt: number }>();

function attemptKey(req: Request, scope: string) {
  // Phase 46 — key by the real client IP. Behind nginx every request
  // used to share one bucket, so 10 failed logins locked out everyone.
  return `${scope}:${clientIp(req)}`;
}

function isThrottled(key: string) {
  const entry = attempts.get(key);
  if (!entry) return false;
  if (Date.now() > entry.resetAt) {
    attempts.delete(key);
    return false;
  }
  return entry.count >= MAX_ATTEMPTS;
}

function recordAttempt(key: string) {
  if (attempts.size > 5_000) {
    const now = Date.now();
    for (const [entryKey, entry] of attempts) if (now > entry.resetAt) attempts.delete(entryKey);
  }
  const entry = attempts.get(key);
  if (!entry || Date.now() > entry.resetAt) {
    attempts.set(key, { count: 1, resetAt: Date.now() + ATTEMPT_WINDOW_MS });
    return;
  }
  entry.count += 1;
}

async function startSession(req: Request, res: Response, openId: string, name: string | null) {
  const sessionToken = await sdk.createSessionToken(openId, {
    name: name ?? "",
    expiresInMs: SESSION_MS,
  });
  res.cookie(COOKIE_NAME, sessionToken, { ...getRequestSessionCookieOptions(req), maxAge: SESSION_MS });
}

function fieldErrors(fields: Record<string, string | null>) {
  return Object.fromEntries(Object.entries(fields).filter(([, message]) => Boolean(message)));
}

export function registerAccountAuthRoutes(app: Express) {
  app.post("/api/auth/signup", async (req, res) => {
    const key = attemptKey(req, "signup");
    if (isThrottled(key)) return res.status(429).json({ error: "Too many attempts. Try again in a few minutes." });
    recordAttempt(key);

    const body = (req.body ?? {}) as Record<string, unknown>;
    const username = normalizeUsername(String(body.username ?? ""));
    const displayName = String(body.displayName ?? "").trim();
    const email = normalizeEmail(String(body.email ?? ""));
    const password = String(body.password ?? "");
    const phone = normalizeKenyanPhone(String(body.phone ?? ""));
    const paymentNumber = normalizePaymentNumber(String(body.paymentNumber ?? ""));
    const notificationPhone = body.notificationPhone
      ? normalizeKenyanPhone(String(body.notificationPhone))
      : phone;

    const fields = fieldErrors({
      username: validateUsername(username),
      displayName: validateDisplayName(displayName),
      email: validateEmail(email),
      password: validatePassword(password),
      phone: validatePhone(String(body.phone ?? "")),
      paymentNumber: validatePaymentNumber(String(body.paymentNumber ?? "")),
      notificationPhone: notificationPhone ? null : "Enter the number that should receive order alerts.",
    });
    if (Object.keys(fields).length > 0 || !phone || !paymentNumber || !notificationPhone) {
      return res.status(400).json({ error: "Check the highlighted fields.", fields });
    }

    try {
      const openId = `local_${randomUUID().replaceAll("-", "").slice(0, 24)}`;
      const account = await db.createPasswordSellerAccount({
        openId,
        username,
        displayName,
        email,
        passwordHash: hashPassword(password),
        supportPhone: phone,
        tillNumber: paymentNumber,
        notificationPhone,
      });
      await startSession(req, res, openId, displayName);
      // Phase 37: email the verification code right away. Best effort —
      // the dashboard banner can resend, and signup must not fail on mail.
      void db.requestEmailVerificationCode(account.userId).catch(() => undefined);
      return res.status(201).json({ ok: true, ...account });
    } catch (error) {
      if (error instanceof db.AccountConflictError) {
        return res.status(409).json({ error: error.message, fields: { [error.field]: error.message } });
      }
      console.error("[Auth] Sign-up failed:", error instanceof Error ? error.message : "unknown error");
      return res.status(500).json({ error: "The account could not be created. Try again." });
    }
  });

  app.post("/api/auth/login", async (req, res) => {
    const key = attemptKey(req, "login");
    if (isThrottled(key)) return res.status(429).json({ error: "Too many attempts. Try again in a few minutes." });

    const body = (req.body ?? {}) as Record<string, unknown>;
    const email = normalizeEmail(String(body.email ?? ""));
    const password = String(body.password ?? "");
    if (!email || !password) {
      return res.status(400).json({ error: "Enter your email and password." });
    }

    try {
      const account = await db.getAccountByEmail(email);
      if (!account || !account.passwordHash || !verifyPassword(password, account.passwordHash)) {
        recordAttempt(key);
        return res.status(401).json({ error: "Email or password is incorrect." });
      }
      attempts.delete(key);
      const role = await db.promoteConfiguredOwner({ id: account.id, email: account.email, role: account.role });
      await startSession(req, res, account.openId, account.name);
      return res.json({ ok: true, userId: account.id, role });
    } catch (error) {
      console.error("[Auth] Sign-in failed:", error instanceof Error ? error.message : "unknown error");
      return res.status(500).json({ error: "Sign-in is unavailable right now." });
    }
  });
}
