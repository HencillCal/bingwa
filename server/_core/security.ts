import type { NextFunction, Request, Response } from "express";

/**
 * Phase 46 — strong website security, enforced on the server.
 *
 * - Security headers on every response (CSP, HSTS, frame, sniffing,
 *   referrer, permissions, cross-origin isolation basics).
 * - Origin check on state-changing browser API calls (CSRF defence in
 *   depth alongside the SameSite=Lax session cookie).
 * - Per-IP rate limits so login/signup/checkout cannot be hammered.
 */

export const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: https:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "media-src 'self'",
  "worker-src 'self'",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'self'",
  "upgrade-insecure-requests",
].join("; ");

export function securityHeaders(_req: Request, res: Response, next: NextFunction) {
  res.setHeader("Content-Security-Policy", CONTENT_SECURITY_POLICY);
  res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "SAMEORIGIN");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader(
    "Permissions-Policy",
    "camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()",
  );
  res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
  res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
  res.removeHeader("X-Powered-By");
  next();
}

const ALLOWED_ORIGIN_HOSTS = new Set([
  "bingwa.hencill.com",
  "bingwa.jinwiiltech.co.uk",
]);

/**
 * Browsers always send Origin on cross-site POSTs. A state-changing
 * browser API call whose Origin is not one of our own hosts is refused.
 * Requests without an Origin (executor app, Daraja callbacks, curl) are
 * not browser CSRF and pass — those routes carry their own auth.
 */
export function originCheck(req: Request, res: Response, next: NextFunction) {
  if (!["POST", "PUT", "PATCH", "DELETE"].includes(req.method)) return next();
  if (!req.path.startsWith("/api/trpc") && !req.path.startsWith("/api/auth")) return next();
  const origin = req.headers.origin;
  if (!origin) return next();
  let host: string;
  try {
    host = new URL(origin).host.toLowerCase();
  } catch {
    return res.status(403).json({ error: "Request origin not allowed." });
  }
  const ownHost = String(req.headers.host ?? "").toLowerCase();
  if (host === ownHost || ALLOWED_ORIGIN_HOSTS.has(host)) return next();
  console.warn(`[Security] Blocked cross-origin ${req.method} ${req.path} from ${origin}`);
  return res.status(403).json({ error: "Request origin not allowed." });
}

export function clientIp(req: Request): string {
  const cf = req.headers["cf-connecting-ip"];
  if (typeof cf === "string" && cf.trim()) return cf.trim();
  return req.ip ?? req.socket.remoteAddress ?? "unknown";
}

type Bucket = { count: number; resetAt: number };

export function rateLimit(options: { windowMs: number; max: number; scope: string }) {
  const buckets = new Map<string, Bucket>();
  return (req: Request, res: Response, next: NextFunction) => {
    const now = Date.now();
    const key = `${options.scope}:${clientIp(req)}`;
    let bucket = buckets.get(key);
    if (!bucket || bucket.resetAt <= now) {
      bucket = { count: 0, resetAt: now + options.windowMs };
      buckets.set(key, bucket);
      if (buckets.size > 10_000) {
        for (const [k, v] of buckets) if (v.resetAt <= now) buckets.delete(k);
      }
    }
    bucket.count += 1;
    if (bucket.count > options.max) {
      const retryAfter = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
      res.setHeader("Retry-After", String(retryAfter));
      return res.status(429).json({ error: "Too many requests. Wait a moment and try again." });
    }
    return next();
  };
}
