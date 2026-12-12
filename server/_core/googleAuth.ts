import { COOKIE_NAME, ONE_YEAR_MS, OAUTH_STATE_COOKIE, decodeOAuthState, encodeOAuthState } from "@shared/const";
import { parse as parseCookieHeader } from "cookie";
import type { Express, Request, Response } from "express";
import * as db from "../db";
import { getSessionCookieOptions } from "./cookies";
import { ENV } from "./env";
import { sdk } from "./sdk";

export const GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
export const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
export const GOOGLE_USERINFO_URL = "https://openidconnect.googleapis.com/v1/userinfo";

export type GoogleProfile = {
  sub: string;
  email: string;
  email_verified?: boolean;
  name?: string | null;
};

export type GoogleDeps = {
  getAccountByEmail: typeof db.getAccountByEmail;
  getUserByOpenId: typeof db.getUserByOpenId;
  upsertUser: typeof db.upsertUser;
  promoteConfiguredOwner: typeof db.promoteConfiguredOwner;
  ensureSellerAccess: typeof db.ensureSellerAccess;
  markEmailVerified: typeof db.markEmailVerified;
  createSessionToken: (openId: string, options: { name?: string; expiresInMs?: number }) => Promise<string>;
  fetchFn: typeof fetch;
};

export function defaultGoogleDeps(): GoogleDeps {
  return {
    getAccountByEmail: db.getAccountByEmail,
    getUserByOpenId: db.getUserByOpenId,
    upsertUser: db.upsertUser,
    promoteConfiguredOwner: db.promoteConfiguredOwner,
    ensureSellerAccess: db.ensureSellerAccess,
    markEmailVerified: db.markEmailVerified,
    createSessionToken: (openId, options) => sdk.createSessionToken(openId, options),
    fetchFn: fetch,
  };
}

export function isGoogleConfigured(): boolean {
  return Boolean(ENV.googleClientId && ENV.googleClientSecret);
}

/** The redirect URI Google must send the user back to. An explicit
 * GOOGLE_REDIRECT_URI wins; otherwise it is derived from the request, so the
 * same code works on the live site and on a preview host. The production value
 * that must be registered in Google Cloud Console is
 * https://bingwa.jinwiiltech.co.uk/api/auth/google/callback */
export function getGoogleRedirectUri(req: Request): string {
  if (ENV.googleRedirectUri) return ENV.googleRedirectUri;
  const forwardedProto = req.headers["x-forwarded-proto"];
  const protocol = (Array.isArray(forwardedProto) ? forwardedProto[0] : forwardedProto) || req.protocol || "https";
  const forwardedHost = req.headers["x-forwarded-host"];
  const host = (Array.isArray(forwardedHost) ? forwardedHost[0] : forwardedHost) || req.get("host") || "";
  return `${protocol}://${host}/api/auth/google/callback`;
}

export function buildGoogleAuthUrl(clientId: string, redirectUri: string, state: string): string {
  const url = new URL(GOOGLE_AUTH_URL);
  url.searchParams.set("client_id", clientId);
  url.searchParams.set("redirect_uri", redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", "openid email profile");
  url.searchParams.set("state", state);
  url.searchParams.set("access_type", "online");
  url.searchParams.set("prompt", "select_account");
  return url.toString();
}

function getQueryParam(req: Request, key: string): string | undefined {
  const value = req.query[key];
  return typeof value === "string" ? value : undefined;
}

async function exchangeGoogleCode(
  deps: GoogleDeps,
  input: { code: string; redirectUri: string },
): Promise<{ accessToken: string }> {
  const body = new URLSearchParams({
    code: input.code,
    client_id: ENV.googleClientId,
    client_secret: ENV.googleClientSecret,
    redirect_uri: input.redirectUri,
    grant_type: "authorization_code",
  });
  const response = await deps.fetchFn(GOOGLE_TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: body.toString(),
  });
  const data = (await response.json().catch(() => null)) as { access_token?: string; error_description?: string; error?: string } | null;
  if (!response.ok || !data?.access_token) {
    throw new Error(data?.error_description || data?.error || "Google token exchange failed");
  }
  return { accessToken: data.access_token };
}

async function fetchGoogleProfile(deps: GoogleDeps, accessToken: string): Promise<GoogleProfile> {
  const response = await deps.fetchFn(GOOGLE_USERINFO_URL, {
    headers: { authorization: `Bearer ${accessToken}` },
  });
  const data = (await response.json().catch(() => null)) as GoogleProfile | null;
  if (!response.ok || !data?.sub || !data?.email) {
    throw new Error("Google userinfo lookup failed");
  }
  return data;
}

/**
 * Find or create the Bingwa account for a Google profile. Email is unique in
 * the users table, so an existing account with the same verified email is
 * LINKED (the seller keeps their shop) instead of creating a duplicate row.
 * A brand-new Google user gets openId `google_<sub>` with loginMethod google.
 */
export async function resolveGoogleUser(
  deps: GoogleDeps,
  profile: GoogleProfile,
): Promise<{ openId: string; name: string | null; linked: boolean }> {
  const email = profile.email.trim().toLowerCase();
  const name = profile.name?.trim() || null;
  const existing = await deps.getAccountByEmail(email);
  if (existing) {
    await deps.upsertUser({
      openId: existing.openId,
      name: name ?? existing.name ?? null,
      loginMethod: "google",
      lastSignedIn: new Date(),
    });
    if (profile.email_verified) await deps.markEmailVerified(existing.id);
    await deps.promoteConfiguredOwner(
      { id: existing.id, email: existing.email, role: existing.role },
      { emailVerified: profile.email_verified },
    );
    await deps.ensureSellerAccess({ id: existing.id, name: existing.name ?? name, email: existing.email, role: existing.role });
    return { openId: existing.openId, name: existing.name ?? name, linked: true };
  }
  const openId = `google_${profile.sub}`;
  await deps.upsertUser({
    openId,
    name,
    email,
    loginMethod: "google",
    lastSignedIn: new Date(),
  });
  const created = await deps.getUserByOpenId(openId);
  if (created) {
    if (profile.email_verified) await deps.markEmailVerified(created.id);
    await deps.promoteConfiguredOwner(
      { id: created.id, email: created.email, role: created.role },
      { emailVerified: profile.email_verified },
    );
    await deps.ensureSellerAccess({ id: created.id, name: created.name ?? name, email: created.email, role: created.role });
  }
  return { openId, name, linked: false };
}

export async function handleGoogleStart(req: Request, res: Response, deps: GoogleDeps = defaultGoogleDeps()): Promise<void> {
  if (!isGoogleConfigured()) {
    res.status(503).json({ error: "Google sign-in is not configured on this server." });
    return;
  }
  const redirectUri = getGoogleRedirectUri(req);
  const nonce = crypto.randomUUID();
  // Express maxAge is milliseconds: 10 minutes to pick a Google account.
  // (600 here expired the cookie in 0.6s and broke every real sign-in.)
  res.cookie(OAUTH_STATE_COOKIE, nonce, { path: "/", maxAge: 600_000, sameSite: "none", secure: true });
  const state = encodeOAuthState({ redirectUri, nonce });
  res.redirect(302, buildGoogleAuthUrl(ENV.googleClientId, redirectUri, state));
}

export async function handleGoogleCallback(req: Request, res: Response, deps: GoogleDeps = defaultGoogleDeps()): Promise<void> {
  const code = getQueryParam(req, "code");
  const state = getQueryParam(req, "state");
  if (!code || !state) {
    res.redirect(302, "/login?error=google_failed");
    return;
  }

  // CSRF guard: same nonce-cookie check as the Manus callback.
  const { nonce, redirectUri } = decodeOAuthState(state);
  const expectedNonce = parseCookieHeader(req.headers.cookie ?? "")[OAUTH_STATE_COOKIE];
  if (!nonce || nonce !== expectedNonce) {
    res.redirect(302, "/login?error=google_state");
    return;
  }
  res.clearCookie(OAUTH_STATE_COOKIE, { path: "/", secure: true, sameSite: "none" });

  try {
    const { accessToken } = await exchangeGoogleCode(deps, { code, redirectUri: redirectUri || getGoogleRedirectUri(req) });
    const profile = await fetchGoogleProfile(deps, accessToken);
    if (profile.email_verified === false) {
      res.redirect(302, "/login?error=google_unverified");
      return;
    }
    const account = await resolveGoogleUser(deps, profile);
    const sessionToken = await deps.createSessionToken(account.openId, {
      name: account.name ?? "",
      expiresInMs: ONE_YEAR_MS,
    });
    const cookieOptions = getSessionCookieOptions(req);
    res.cookie(COOKIE_NAME, sessionToken, { ...cookieOptions, maxAge: ONE_YEAR_MS });
    res.redirect(302, "/seller/dashboard");
  } catch (error) {
    console.error("[GoogleAuth] Callback failed", error instanceof Error ? error.message : "unknown error");
    res.redirect(302, "/login?error=google_failed");
  }
}

export function registerGoogleAuthRoutes(app: Express, deps: GoogleDeps = defaultGoogleDeps()) {
  app.get("/api/auth/google", (req, res) => void handleGoogleStart(req, res, deps));
  app.get("/api/auth/google/callback", (req, res) => void handleGoogleCallback(req, res, deps));
}
