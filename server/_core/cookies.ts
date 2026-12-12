import type { CookieOptions, Request } from "express";

export function getSessionCookieOptions(_req: Request): CookieOptions {
  // Phase 46 — SameSite=Lax (was None): the session cookie no longer
  // rides along on cross-site POSTs, which kills classic CSRF. Top-level
  // navigations (Google sign-in return, shop links) still carry it, and
  // the executor WebView is same-origin.
  return { httpOnly: true, path: "/", sameSite: "lax", secure: true };
}

/**
 * The shared session cookie is Secure+SameSite=None for the HTTPS preview proxy;
 * browsers drop that on plain http, so LAN development falls back to a plain cookie.
 */
export function getRequestSessionCookieOptions(req: Request): CookieOptions {
  const forwarded = String(req.headers["x-forwarded-proto"] ?? "").split(",")[0].trim();
  const https = req.secure || forwarded === "https";
  return https
    ? { ...getSessionCookieOptions(req) }
    : { httpOnly: true, path: "/", sameSite: "lax" as const, secure: false };
}
