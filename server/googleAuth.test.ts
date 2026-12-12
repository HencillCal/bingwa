import { describe, expect, it, afterEach } from "vitest";
import {
  buildGoogleAuthUrl,
  getGoogleRedirectUri,
  handleGoogleCallback,
  handleGoogleStart,
  resolveGoogleUser,
  type GoogleDeps,
  type GoogleProfile,
} from "./_core/googleAuth";
import { OAUTH_STATE_COOKIE, encodeOAuthState } from "../shared/const";

function fakeRes() {
  const res: any = {
    statusCode: 200,
    body: null as unknown,
    redirectUrl: null as string | null,
    cookies: [] as { name: string; value: string; options: Record<string, unknown> }[],
    cleared: [] as string[],
    status(code: number) {
      res.statusCode = code;
      return res;
    },
    json(body: unknown) {
      res.body = body;
      return res;
    },
    cookie(name: string, value: string, options: Record<string, unknown>) {
      res.cookies.push({ name, value, options });
      return res;
    },
    clearCookie(name: string) {
      res.cleared.push(name);
      return res;
    },
    redirect(code: number, url: string) {
      res.statusCode = code;
      res.redirectUrl = url;
      return res;
    },
  };
  return res;
}

function fakeReq(overrides: Record<string, unknown> = {}): any {
  return {
    query: {},
    headers: {},
    protocol: "https",
    get: (name: string) => (name.toLowerCase() === "host" ? "bingwa.jinwiiltech.co.uk" : undefined),
    ...overrides,
  };
}

function fakeDeps(overrides: Partial<GoogleDeps> = {}): GoogleDeps & { calls: string[] } {
  const calls: string[] = [];
  const deps: any = {
    calls,
    getAccountByEmail: async (_email: string) => undefined,
    getUserByOpenId: async (_openId: string) => undefined,
    upsertUser: async (user: any) => {
      calls.push(`upsert:${user.openId}:${user.loginMethod ?? ""}`);
    },
    promoteConfiguredOwner: async (account: any) => {
      calls.push(`promote:${account.id}`);
      return account.role;
    },
    ensureSellerAccess: async (account: any) => {
      calls.push(`ensureSeller:${account.id}`);
      return undefined;
    },
    markEmailVerified: async (userId: number) => {
      calls.push(`markVerified:${userId}`);
    },
    createSessionToken: async (openId: string) => `session-for-${openId}`,
    fetchFn: async () => {
      throw new Error("fetch not stubbed");
    },
    ...overrides,
  };
  return deps;
}

const PROFILE: GoogleProfile = {
  sub: "110123456789012345678",
  email: "Seller@Example.com",
  email_verified: true,
  name: "Test Seller",
};

afterEach(() => {
  delete process.env.GOOGLE_CLIENT_ID;
  delete process.env.GOOGLE_CLIENT_SECRET;
  delete process.env.GOOGLE_REDIRECT_URI;
});

describe("buildGoogleAuthUrl", () => {
  it("points at Google with the required OAuth parameters", () => {
    const url = new URL(buildGoogleAuthUrl("client-123", "https://bingwa.jinwiiltech.co.uk/api/auth/google/callback", "state-abc"));
    expect(url.origin + url.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    expect(url.searchParams.get("client_id")).toBe("client-123");
    expect(url.searchParams.get("redirect_uri")).toBe("https://bingwa.jinwiiltech.co.uk/api/auth/google/callback");
    expect(url.searchParams.get("response_type")).toBe("code");
    expect(url.searchParams.get("scope")).toBe("openid email profile");
    expect(url.searchParams.get("state")).toBe("state-abc");
  });
});

describe("getGoogleRedirectUri", () => {
  it("prefers the explicit GOOGLE_REDIRECT_URI", () => {
    process.env.GOOGLE_REDIRECT_URI = "https://bingwa.jinwiiltech.co.uk/api/auth/google/callback";
    expect(getGoogleRedirectUri(fakeReq())).toBe("https://bingwa.jinwiiltech.co.uk/api/auth/google/callback");
  });

  it("derives the callback URL from the forwarded request", () => {
    const req = fakeReq({ headers: { "x-forwarded-proto": "https", "x-forwarded-host": "bingwa.jinwiiltech.co.uk" } });
    expect(getGoogleRedirectUri(req)).toBe("https://bingwa.jinwiiltech.co.uk/api/auth/google/callback");
  });
});

describe("resolveGoogleUser", () => {
  it("creates a new google_ user when the email is unknown", async () => {
    const deps = fakeDeps({
      getUserByOpenId: async () => ({ id: 7, openId: `google_${PROFILE.sub}`, email: PROFILE.email.toLowerCase(), role: "user" }),
    });
    const result = await resolveGoogleUser(deps, PROFILE);
    expect(result).toEqual({ openId: `google_${PROFILE.sub}`, name: "Test Seller", linked: false });
    expect(deps.calls).toContain(`upsert:google_${PROFILE.sub}:google`);
    expect(deps.calls).toContain("promote:7");
  });

  it("links to the existing account when the email already exists", async () => {
    const existing = { id: 3, openId: "local_abc123", email: "seller@example.com", name: "Old Name", role: "seller" };
    const deps = fakeDeps({ getAccountByEmail: async () => existing });
    const result = await resolveGoogleUser(deps, PROFILE);
    expect(result).toEqual({ openId: "local_abc123", name: "Old Name", linked: true });
    // The seller keeps their shop: the existing openId is reused, no google_ row.
    expect(deps.calls).toContain("upsert:local_abc123:google");
    expect(deps.calls).not.toContain(`upsert:google_${PROFILE.sub}:google`);
    expect(deps.calls).toContain("promote:3");
  });
});

describe("handleGoogleStart", () => {
  it("returns 503 when Google credentials are not configured", async () => {
    const res = fakeRes();
    await handleGoogleStart(fakeReq(), res, fakeDeps());
    expect(res.statusCode).toBe(503);
    expect((res.body as any).error).toMatch(/not configured/);
  });

  it("redirects to Google with a state nonce cookie when configured", async () => {
    process.env.GOOGLE_CLIENT_ID = "client-123";
    process.env.GOOGLE_CLIENT_SECRET = "secret-123";
    const res = fakeRes();
    await handleGoogleStart(fakeReq(), res, fakeDeps());
    expect(res.statusCode).toBe(302);
    expect(res.redirectUrl).toContain("https://accounts.google.com/o/oauth2/v2/auth");
    expect(res.redirectUrl).toContain("client_id=client-123");
    const stateCookie = res.cookies.find((c: any) => c.name === OAUTH_STATE_COOKIE);
    expect(stateCookie).toBeDefined();
    expect(stateCookie.value.length).toBeGreaterThan(10);
  });
});

describe("handleGoogleCallback", () => {
  function googleFetch() {
    return async (url: string, _options?: unknown) => {
      if (String(url).includes("oauth2.googleapis.com/token")) {
        return { ok: true, json: async () => ({ access_token: "access-123", token_type: "Bearer" }) } as any;
      }
      if (String(url).includes("openidconnect.googleapis.com")) {
        return { ok: true, json: async () => PROFILE } as any;
      }
      throw new Error(`unexpected fetch ${url}`);
    };
  }

  it("rejects a state that does not match the nonce cookie", async () => {
    process.env.GOOGLE_CLIENT_ID = "client-123";
    process.env.GOOGLE_CLIENT_SECRET = "secret-123";
    const state = encodeOAuthState({ redirectUri: "https://bingwa.jinwiiltech.co.uk/api/auth/google/callback", nonce: "nonce-a" });
    const req = fakeReq({ query: { code: "code-1", state }, headers: { cookie: `${OAUTH_STATE_COOKIE}=nonce-b` } });
    const res = fakeRes();
    await handleGoogleCallback(req, res, fakeDeps({ fetchFn: googleFetch() }));
    expect(res.statusCode).toBe(302);
    expect(res.redirectUrl).toBe("/login?error=google_state");
  });

  it("sets the state cookie for 10 minutes (Express maxAge is milliseconds)", async () => {
    process.env.GOOGLE_CLIENT_ID = "client-123";
    process.env.GOOGLE_CLIENT_SECRET = "secret-123";
    const res = fakeRes();
    await handleGoogleStart(fakeReq(), res, fakeDeps());
    const stateCookie = res.cookies.find((c: any) => c.name === OAUTH_STATE_COOKIE);
    expect(stateCookie?.options.maxAge).toBe(600_000);
    expect(res.statusCode).toBe(302);
  });

  it("signs a new Google user in and redirects to the seller dashboard", async () => {
    process.env.GOOGLE_CLIENT_ID = "client-123";
    process.env.GOOGLE_CLIENT_SECRET = "secret-123";
    const nonce = "nonce-9";
    const state = encodeOAuthState({ redirectUri: "https://bingwa.jinwiiltech.co.uk/api/auth/google/callback", nonce });
    const req = fakeReq({ query: { code: "code-1", state }, headers: { cookie: `${OAUTH_STATE_COOKIE}=${nonce}` } });
    const res = fakeRes();
    const deps = fakeDeps({
      fetchFn: googleFetch(),
      getUserByOpenId: async () => ({ id: 9, openId: `google_${PROFILE.sub}`, email: PROFILE.email.toLowerCase(), role: "user" }),
    });
    await handleGoogleCallback(req, res, deps);
    expect(res.statusCode).toBe(302);
    expect(res.redirectUrl).toBe("/seller/dashboard");
    const session = res.cookies.find((c: any) => c.name === "webdev_app_session");
    expect(session?.value).toBe(`session-for-google_${PROFILE.sub}`);
    expect(res.cleared).toContain(OAUTH_STATE_COOKIE);
  });

  it("refuses a Google account whose email is not verified", async () => {
    process.env.GOOGLE_CLIENT_ID = "client-123";
    process.env.GOOGLE_CLIENT_SECRET = "secret-123";
    const nonce = "nonce-10";
    const state = encodeOAuthState({ redirectUri: "https://bingwa.jinwiiltech.co.uk/api/auth/google/callback", nonce });
    const req = fakeReq({ query: { code: "code-1", state }, headers: { cookie: `${OAUTH_STATE_COOKIE}=${nonce}` } });
    const res = fakeRes();
    const fetchFn = async (url: string) => {
      if (String(url).includes("oauth2.googleapis.com/token")) {
        return { ok: true, json: async () => ({ access_token: "access-123" }) } as any;
      }
      return { ok: true, json: async () => ({ ...PROFILE, email_verified: false }) } as any;
    };
    await handleGoogleCallback(req, res, fakeDeps({ fetchFn }));
    expect(res.statusCode).toBe(302);
    expect(res.redirectUrl).toBe("/login?error=google_unverified");
  });
});
