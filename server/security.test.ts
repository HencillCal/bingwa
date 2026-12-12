import { describe, expect, it, vi } from "vitest";
import { originCheck, rateLimit, securityHeaders } from "./_core/security";

function fakeRes() {
  const headers = new Map<string, string>();
  const res: any = {
    statusCode: 200,
    body: undefined,
    setHeader: (k: string, v: string) => headers.set(k.toLowerCase(), v),
    removeHeader: (k: string) => headers.delete(k.toLowerCase()),
    status(code: number) { this.statusCode = code; return this; },
    json(payload: unknown) { this.body = payload; return this; },
    headers,
  };
  return res;
}

describe("Phase 46 website security", () => {
  it("sets strong security headers", () => {
    const res = fakeRes();
    const next = vi.fn();
    securityHeaders({} as any, res, next);
    expect(next).toHaveBeenCalled();
    expect(res.headers.get("content-security-policy")).toContain("default-src 'self'");
    expect(res.headers.get("content-security-policy")).toContain("frame-ancestors 'self'");
    expect(res.headers.get("strict-transport-security")).toContain("max-age=31536000");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("x-frame-options")).toBe("SAMEORIGIN");
  });

  it("blocks cross-origin browser POSTs to the API (CSRF)", () => {
    const res = fakeRes();
    const next = vi.fn();
    originCheck(
      { method: "POST", path: "/api/trpc/admin.tokenOffers.create", headers: { origin: "https://evil.example", host: "bingwa.hencill.com" } } as any,
      res, next,
    );
    expect(next).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(403);
  });

  it("allows same-origin and no-origin API calls", () => {
    for (const headers of [
      { origin: "https://bingwa.hencill.com", host: "bingwa.hencill.com" },
      { host: "bingwa.hencill.com" },
    ]) {
      const res = fakeRes();
      const next = vi.fn();
      originCheck({ method: "POST", path: "/api/trpc/x", headers } as any, res, next);
      expect(next).toHaveBeenCalled();
    }
  });

  it("rate limits repeated requests from one IP", () => {
    const limiter = rateLimit({ windowMs: 60_000, max: 3, scope: "test" });
    const req: any = { headers: {}, ip: "203.0.113.9", socket: {} };
    let allowed = 0;
    for (let i = 0; i < 5; i += 1) {
      const res = fakeRes();
      limiter(req, res, () => { allowed += 1; });
      if (i >= 3) expect(res.statusCode).toBe(429);
    }
    expect(allowed).toBe(3);
  });
});
