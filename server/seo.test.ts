import { describe, expect, it } from "vitest";
import {
  buildRobotsTxt,
  buildSitemapXml,
  getSeoMeta,
  injectSeoTags,
  renderSeoTags,
  SITE_URL,
} from "./seo";

const SHELL = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1" />
    <meta name="theme-color" content="#188643" />
    <title>Bingwa Multi-Tenant Commerce</title>
  </head>
  <body>
    <div id="root"></div>
  </body>
</html>`;

describe("getSeoMeta", () => {
  it("home has a distinct title, description, canonical and JSON-LD", () => {
    const meta = getSeoMeta("/");
    expect(meta.title).toContain("Bingwa");
    expect(meta.title).not.toBe("Bingwa Multi-Tenant Commerce");
    expect(meta.description.length).toBeGreaterThan(50);
    expect(meta.canonical).toBe(`${SITE_URL}/`);
    expect(meta.noIndex).toBe(false);
    expect(meta.jsonLd).toMatchObject({ "@graph": expect.any(Array) });
  });

  it("legal pages have their own titles and canonicals", () => {
    for (const [path, label] of [
      ["/privacy", "Privacy"],
      ["/terms", "Terms"],
      ["/refund", "Refund"],
    ] as const) {
      const meta = getSeoMeta(path);
      expect(meta.title).toContain(label);
      expect(meta.canonical).toBe(`${SITE_URL}${path}`);
      expect(meta.noIndex).toBe(false);
    }
  });

  it("login and signup have distinct titles", () => {
    expect(getSeoMeta("/login").title).toContain("Log in");
    expect(getSeoMeta("/signup").title).toContain("Create a seller account");
    expect(getSeoMeta("/login").title).not.toBe(getSeoMeta("/signup").title);
  });

  it("seller and admin pages are noindex", () => {
    expect(getSeoMeta("/seller/dashboard").noIndex).toBe(true);
    expect(getSeoMeta("/seller/plans").noIndex).toBe(true);
    expect(getSeoMeta("/admin").noIndex).toBe(true);
    expect(getSeoMeta("/admin/sellers").noIndex).toBe(true);
    expect(getSeoMeta("/account/orders").noIndex).toBe(true);
    expect(getSeoMeta("/order/status").noIndex).toBe(true);
  });

  it("a known shop gets its name in the title, description and JSON-LD", () => {
    const meta = getSeoMeta("/store/onginjo", { name: "Onginjo Shop", slug: "onginjo" });
    expect(meta.title).toContain("Onginjo Shop");
    expect(meta.description).toContain("Onginjo Shop");
    expect(meta.canonical).toBe(`${SITE_URL}/store/onginjo`);
    expect(meta.noIndex).toBe(false);
    expect(meta.jsonLd).toMatchObject({ "@type": "Store", name: "Onginjo Shop" });
  });

  it("an unknown shop slug falls back to generic shop tags, never an error", () => {
    const meta = getSeoMeta("/store/no-such-shop");
    expect(meta.title).toContain("Bingwa");
    expect(meta.noIndex).toBe(false);
    expect(meta.canonical).toBe(`${SITE_URL}/store/no-such-shop`);
    // Lookup not attempted/failed: 200 (never a false 404), not cacheable.
    expect(meta.httpStatus).toBe(200);
    expect(meta.cacheable).toBe(false);
  });

  it("a confirmed-missing shop slug is a real 404", () => {
    const meta = getSeoMeta("/store/no-such-shop", null, true);
    expect(meta.httpStatus).toBe(404);
    expect(meta.noIndex).toBe(true);
    expect(meta.cacheable).toBe(false);
  });

  it("unknown paths are noindex not-found pages", () => {
    const meta = getSeoMeta("/nope");
    expect(meta.title).toContain("not found");
    expect(meta.noIndex).toBe(true);
    expect(meta.httpStatus).toBe(404);
    expect(meta.cacheable).toBe(false);
  });

  it("only public shells are edge-cacheable", () => {
    for (const path of ["/", "/signup", "/privacy", "/terms", "/refund"]) {
      expect(getSeoMeta(path).cacheable).toBe(true);
      expect(getSeoMeta(path).httpStatus).toBe(200);
    }
    expect(getSeoMeta("/store/onginjo", { name: "Onginjo Shop", slug: "onginjo" }).cacheable).toBe(true);
    for (const path of ["/login", "/order/status", "/account/orders", "/seller/dashboard", "/admin"]) {
      expect(getSeoMeta(path).cacheable).toBe(false);
      expect(getSeoMeta(path).httpStatus).toBe(200);
    }
  });

  it("a trailing slash does not change the page", () => {
    expect(getSeoMeta("/privacy/").title).toBe(getSeoMeta("/privacy").title);
  });
});

describe("renderSeoTags / injectSeoTags", () => {
  it("renders title, description, OG, Twitter, canonical and JSON-LD", () => {
    const tags = renderSeoTags(getSeoMeta("/privacy"));
    expect(tags).toContain("<title>Privacy Policy — Bingwa</title>");
    expect(tags).toContain('name="description"');
    expect(tags).toContain('property="og:title"');
    expect(tags).toContain('property="og:image"');
    expect(tags).toContain('name="twitter:card"');
    expect(tags).toContain(`rel="canonical" href="${SITE_URL}/privacy"`);
  });

  it("noindex pages carry a robots noindex tag; public pages do not", () => {
    expect(renderSeoTags(getSeoMeta("/seller/dashboard"))).toContain('content="noindex, nofollow"');
    expect(renderSeoTags(getSeoMeta("/"))).not.toContain("noindex");
  });

  it("injects into the shell, replacing the generic title exactly once", () => {
    const out = injectSeoTags(SHELL, getSeoMeta("/"));
    expect(out).not.toContain("Bingwa Multi-Tenant Commerce");
    expect((out.match(/<title>/g) ?? []).length).toBe(1);
    expect(out).toContain('property="og:title"');
    expect(out).toContain(`rel="canonical" href="${SITE_URL}/"`);
    expect(out).toContain('application/ld+json');
    // Unrelated shell tags survive.
    expect(out).toContain('name="theme-color"');
    expect(out).toContain('<div id="root"></div>');
  });

  it("a second injection does not duplicate tags", () => {
    const once = injectSeoTags(SHELL, getSeoMeta("/"));
    const twice = injectSeoTags(once, getSeoMeta("/privacy"));
    expect((twice.match(/<title>/g) ?? []).length).toBe(1);
    expect((twice.match(/property="og:title"/g) ?? []).length).toBe(1);
    expect((twice.match(/rel="canonical"/g) ?? []).length).toBe(1);
    // Home carried JSON-LD; privacy carries none, so the second injection
    // strips the home block and adds nothing back.
    expect((once.match(/application\/ld\+json/g) ?? []).length).toBe(1);
    expect((twice.match(/application\/ld\+json/g) ?? []).length).toBe(0);
    expect(twice).toContain("<title>Privacy Policy — Bingwa</title>");
  });

  it("strips the shell's own JSON-LD block instead of duplicating it", () => {
    const shellWithJsonLd = SHELL.replace(
      "</head>",
      `    <script type="application/ld+json">{"@context":"https://schema.org","@type":"WebSite","name":"Bingwa"}</script>\n  </head>`,
    );
    const out = injectSeoTags(shellWithJsonLd, getSeoMeta("/"));
    expect((out.match(/application\/ld\+json/g) ?? []).length).toBe(1);
    expect(out).not.toContain('"@type":"WebSite","name":"Bingwa"}');
    expect(out).toContain('"@graph"');
  });

  it("escapes a shop name with HTML-special characters", () => {
    const out = injectSeoTags(
      SHELL,
      getSeoMeta("/store/x", { name: 'A&B "<Shop>"', slug: "x" }),
    );
    expect(out).toContain("A&amp;B");
    expect(out).not.toContain('A&B "<Shop>"');
  });

  it("leaves HTML without a head/title untouched", () => {
    expect(injectSeoTags("<p>hi</p>", getSeoMeta("/"))).toBe("<p>hi</p>");
  });
});

describe("buildRobotsTxt", () => {
  it("is a clean robots file: allows public pages, disallows gated routes, names the sitemap", () => {
    const robots = buildRobotsTxt();
    expect(robots).not.toContain("<!doctype html>");
    expect(robots).not.toContain("Content-Signal:");
    expect(robots).toContain("User-agent: *\nAllow: /");
    for (const route of ["/seller/", "/admin/", "/api/", "/account/", "/order/"]) {
      expect(robots).toContain(`Disallow: ${route}`);
    }
    expect(robots).toContain(`Sitemap: ${SITE_URL}/sitemap.xml`);
  });

  it("keeps the AI-training intent as explicit crawler disallows", () => {
    const robots = buildRobotsTxt();
    for (const agent of ["Amazonbot", "Applebot-Extended", "GPTBot", "CCBot", "Google-Extended"]) {
      expect(robots).toContain(`User-agent: ${agent}\nDisallow: /`);
    }
  });
});

describe("buildSitemapXml", () => {
  it("is a real sitemap, not the SPA shell", () => {
    const xml = buildSitemapXml([]);
    expect(xml).not.toContain("<!doctype html>");
    expect(xml).toContain("<urlset");
    for (const path of ["/", "/signup", "/privacy", "/terms", "/refund"]) {
      expect(xml).toContain(`<loc>${SITE_URL}${path === "/" ? "/" : path}</loc>`);
    }
    // Noindex pages never appear: listing them contradicts their robots meta.
    expect(xml).not.toContain(`${SITE_URL}/login</loc>`);
    expect(xml).not.toContain("/order/status");
    // Gated routes never appear.
    expect(xml).not.toContain("/seller/");
    expect(xml).not.toContain("/admin/");
  });

  it("lists one entry per open shop with its lastmod", () => {
    const xml = buildSitemapXml([
      { slug: "onginjo", updatedAt: new Date("2026-12-01T00:00:00Z") },
      { slug: "second-shop", updatedAt: null },
    ]);
    expect(xml).toContain(`<loc>${SITE_URL}/store/onginjo</loc>`);
    expect(xml).toContain("<lastmod>2026-12-01</lastmod>");
    expect(xml).toContain(`<loc>${SITE_URL}/store/second-shop</loc>`);
  });

  it("URL-encodes slugs", () => {
    const xml = buildSitemapXml([{ slug: "my shop", updatedAt: null }]);
    expect(xml).toContain("/store/my%20shop");
  });
});
