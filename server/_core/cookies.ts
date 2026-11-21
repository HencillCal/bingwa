import type { CookieOptions, Request } from "express";

export function getSessionCookieOptions(_req: Request): CookieOptions {
  // Preview is public HTTPS in a cross-site frame even when the upstream request is HTTP.
  return { httpOnly: true, path: "/", sameSite: "none", secure: true };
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
