// Phase 30 — SEO: per-page titles/meta, robots.txt, sitemap.xml and
// server-side injection of SEO tags into the SPA shell.
//
// The site is a client-rendered SPA, so a crawler that fetches a URL only
// sees the shell HTML. The shell carries the home tags (client/index.html);
// serveStatic injects per-path tags into the served HTML for every other
// public route, and /store/:slug gets the shop name when the storefront is
// open. Everything in this module is pure (no database, no I/O) so it is
// unit-tested without a live database; the only impure step — looking a
// shop name up by slug — lives in server/db.ts and is best-effort (a
// lookup failure falls back to the generic shop tags, never a 500).
//
// robots.txt and sitemap.xml are served by real routes in
// server/_core/index.ts, registered before serveStatic, because the SPA
// catch-all used to answer both with the shell HTML (and Cloudflare's
// managed content-signals template was appended to the robots response).

export const SITE_URL = (
  process.env.BINGWA_SITE_URL ?? "https://bingwa.hencill.com"
)
  .trim()
  .replace(/\/+$/, "") || "https://bingwa.hencill.com";

export const SITE_NAME = "Bingwa";

// The 512px brand icon already ships in the client bundle
// (client/public/brand/icon-512.png); it is the share image so no new
// binary asset is needed. Social scrapers accept a 512px square image.
export const OG_IMAGE = `${SITE_URL}/brand/icon-512.png`;

export interface SeoMeta {
  /** Full <title> text. */
  title: string;
  /** Meta description / og:description / twitter:description. */
  description: string;
  /** Absolute canonical URL. */
  canonical: string;
  /** Absolute og:image / twitter:image URL. */
  ogImage: string;
  /** og:type: "website" for pages, "profile"-like shop pages stay "website". */
  ogType: "website";
  /** True for pages that must never be indexed (login-gated / admin). */
  noIndex: boolean;
  /** HTTP status the shell is served with: real 404s for unknown routes. */
  httpStatus: 200 | 404;
  /**
   * True when the shell HTML is identical for every visitor and may be
   * edge-cached (public pages only — never seller/admin/login/order).
   */
  cacheable: boolean;
  /** JSON-LD value (without the <script> wrapper); null when none applies. */
  jsonLd: Record<string, unknown> | null;
}

const HOME_TITLE = "Bingwa — Buy data bundles, airtime & SMS in Kenya";
const HOME_DESCRIPTION =
  "Bingwa lets Kenyan sellers sell data bundles, airtime, minutes and SMS online, and customers pay with M-Pesa. Open a shop or buy from a seller near you.";
const DEFAULT_TITLE = "Bingwa — Sell data, airtime & SMS, get paid with M-Pesa";

function organizationJsonLd(): Record<string, unknown> {
  // No "@context" here: this object only ever appears inside the home
  // page's "@graph", which carries the context.
  return {
    "@type": "Organization",
    name: "Bingwa",
    url: SITE_URL,
    description: HOME_DESCRIPTION,
    contactPoint: {
      "@type": "ContactPoint",
      telephone: "+254-769-365-617",
      email: "info@hencill.com",
      contactType: "customer support",
    },
  };
}

function websiteJsonLd(): Record<string, unknown> {
  // No "@context" here: see organizationJsonLd.
  return {
    "@type": "WebSite",
    name: "Bingwa",
    url: SITE_URL,
    description: HOME_DESCRIPTION,
  };
}

function shopJsonLd(shopName: string, slug: string): Record<string, unknown> {
  return {
    "@context": "https://schema.org",
    "@type": "Store",
    name: shopName,
    url: `${SITE_URL}/store/${slug}`,
    description: `Buy data bundles, airtime, minutes and SMS from ${shopName} on Bingwa. Pay with M-Pesa.`,
  };
}

/**
 * Cache-Control for cacheable public shells. Browsers always revalidate
 * (max-age=0); the Cloudflare edge may serve the shell for 5 minutes
 * (s-maxage) with a short stale-while-revalidate window. The shell holds
 * no per-visitor data — plans, prices and auth state load via the API —
 * so a cached shell can never show one visitor another's data. The short
 * edge TTL also bounds how long a cached shell can reference pre-deploy
 * hashed assets.
 */
export const PUBLIC_HTML_CACHE_CONTROL =
  "public, max-age=0, s-maxage=300, stale-while-revalidate=30";

function meta(
  title: string,
  description: string,
  path: string,
  options: {
    noIndex?: boolean;
    httpStatus?: 200 | 404;
    cacheable?: boolean;
    jsonLd?: Record<string, unknown> | null;
  } = {},
): SeoMeta {
  return {
    title,
    description,
    canonical: `${SITE_URL}${path}`,
    ogImage: OG_IMAGE,
    ogType: "website",
    noIndex: options.noIndex ?? false,
    httpStatus: options.httpStatus ?? 200,
    cacheable: options.cacheable ?? false,
    jsonLd: options.jsonLd ?? null,
  };
}

const SELLER_TITLES: Record<string, string> = {
  dashboard: "Seller dashboard",
  till: "M-Pesa Till",
  plans: "My plans",
  devices: "Devices",
  shop: "My shop",
  profile: "Profile",
  orders: "Orders",
  qr: "Shop QR code",
  subscription: "Subscription & tokens",
  customers: "Customers",
  scheduler: "Scheduled sales",
  "bulk-sms": "Bulk SMS",
  permissions: "Phone permissions",
  "advanced-setup": "Advanced setup",
  support: "Support & help",
};

/**
 * SEO tags for a request path. `shop` is the open storefront for
 * /store/:slug when the database lookup succeeded. `shopMissing` is true
 * only when the lookup succeeded and no open shop has that slug — that is
 * a real 404. When neither is set (lookup failed or not attempted) the
 * shop page gets generic shop tags with a 200, never an error and never
 * a false 404 for a shop that may exist.
 */
export function getSeoMeta(
  rawPath: string,
  shop?: { name: string; slug: string; status?: string } | null,
  shopMissing = false,
): SeoMeta {
  const path = (rawPath || "/").split("?")[0].split("#")[0] || "/";
  const clean = path.length > 1 ? path.replace(/\/+$/, "") : path;

  if (clean === "/") {
    return meta(HOME_TITLE, HOME_DESCRIPTION, "/", {
      cacheable: true,
      jsonLd: {
        "@context": "https://schema.org",
        "@graph": [organizationJsonLd(), websiteJsonLd()],
      },
    });
  }
  if (clean === "/login") {
    return meta(
      "Log in — Bingwa seller",
      "Log in to your Bingwa seller account to manage your shop, plans, orders and customers.",
      "/login",
      { noIndex: true },
    );
  }
  if (clean === "/signup") {
    return meta(
      "Create a seller account — Bingwa",
      "Open your Bingwa seller shop: sell data bundles, airtime, minutes and SMS and get paid with M-Pesa.",
      "/signup",
      { cacheable: true },
    );
  }
  if (clean === "/privacy") {
    return meta(
      "Privacy Policy — Bingwa",
      "How Bingwa collects, uses and protects your personal information when you buy or sell data, airtime and SMS.",
      "/privacy",
      { cacheable: true },
    );
  }
  if (clean === "/terms") {
    return meta(
      "Terms of Service — Bingwa",
      "The terms that apply when you use Bingwa to buy or sell data bundles, airtime, minutes and SMS.",
      "/terms",
      { cacheable: true },
    );
  }
  if (clean === "/refund") {
    return meta(
      "Refund Policy — Bingwa",
      "When Bingwa refunds a purchase, how refunds are requested, and how long they take.",
      "/refund",
      { cacheable: true },
    );
  }
  if (clean === "/order/status") {
    return meta(
      "Track your order — Bingwa",
      "Check the status of your Bingwa order — payment, fulfilment and delivery — with your order number.",
      "/order/status",
      { noIndex: true },
    );
  }
  if (clean === "/account/orders") {
    return meta("My orders — Bingwa", "Your Bingwa orders and their status.", "/account/orders", {
      noIndex: true,
    });
  }
  if (clean === "/seller" || clean.startsWith("/seller/")) {
    const section = clean === "/seller" ? "onboarding" : clean.slice("/seller/".length).split("/")[0];
    const label = section === "onboarding" ? "Seller onboarding" : (SELLER_TITLES[section] ?? "Seller");
    return meta(`${label} — Bingwa`, "Manage your Bingwa seller shop.", clean, { noIndex: true });
  }
  if (clean === "/admin" || clean.startsWith("/admin/")) {
    return meta("Admin — Bingwa", "Bingwa administration.", clean, { noIndex: true });
  }
  const storeMatch = /^\/store\/([^/]+)$/.exec(clean);
  if (storeMatch) {
    const slug = decodeURIComponent(storeMatch[1]);
    if (shop && shop.status && shop.status !== "open") {
      // The shop exists but has not opened yet: real name in the tab,
      // noindex until it opens, and not a 404.
      return meta(
        `${shop.name} — Bingwa`,
        `${shop.name} is opening soon on Bingwa.`,
        `/store/${slug}`,
        { noIndex: true },
      );
    }
    if (shop) {
      return meta(
        `${shop.name} — Buy data, airtime & SMS on Bingwa`,
        `Buy data bundles, airtime, minutes and SMS from ${shop.name} on Bingwa. Pay with M-Pesa.`,
        `/store/${slug}`,
        { cacheable: true, jsonLd: shopJsonLd(shop.name, slug) },
      );
    }
    if (shopMissing) {
      // The lookup succeeded and no open shop has this slug: a real 404,
      // so crawlers drop the URL instead of indexing a soft-404 shell.
      return meta("Shop not found — Bingwa", "This Bingwa shop does not exist.", clean, {
        noIndex: true,
        httpStatus: 404,
      });
    }
    // Lookup failed: generic tags, 200, not cacheable — never cache a
    // generic shell over a real shop's name.
    return meta(
      "Shop on Bingwa — data, airtime & SMS",
      "Buy data bundles, airtime, minutes and SMS from a Bingwa seller. Pay with M-Pesa.",
      `/store/${slug}`,
    );
  }
  // Unknown path: the SPA shows its not-found page; serve it with a real
  // 404 status so crawlers treat it as gone, not as a soft-404.
  return meta("Page not found — Bingwa", "This Bingwa page does not exist.", clean, {
    noIndex: true,
    httpStatus: 404,
  });
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** The <title> + meta/OG/Twitter/canonical/JSON-LD block for a SeoMeta. */
export function renderSeoTags(metaValue: SeoMeta): string {
  const lines = [
    `<title>${escapeHtml(metaValue.title)}</title>`,
    `<meta name="description" content="${escapeHtml(metaValue.description)}" />`,
    ...(metaValue.noIndex ? [`<meta name="robots" content="noindex, nofollow" />`] : []),
    `<link rel="canonical" href="${escapeHtml(metaValue.canonical)}" />`,
    `<meta property="og:type" content="${metaValue.ogType}" />`,
    `<meta property="og:site_name" content="${escapeHtml(SITE_NAME)}" />`,
    `<meta property="og:title" content="${escapeHtml(metaValue.title)}" />`,
    `<meta property="og:description" content="${escapeHtml(metaValue.description)}" />`,
    `<meta property="og:url" content="${escapeHtml(metaValue.canonical)}" />`,
    `<meta property="og:image" content="${escapeHtml(metaValue.ogImage)}" />`,
    `<meta name="twitter:card" content="summary_large_image" />`,
    `<meta name="twitter:title" content="${escapeHtml(metaValue.title)}" />`,
    `<meta name="twitter:description" content="${escapeHtml(metaValue.description)}" />`,
    `<meta name="twitter:image" content="${escapeHtml(metaValue.ogImage)}" />`,
  ];
  if (metaValue.jsonLd) {
    // JSON.stringify escapes nothing HTML-significant except <, which is
    // safe inside a script block; escape the closing sequence defensively.
    const json = JSON.stringify(metaValue.jsonLd).replace(/<\//g, "<\\/");
    lines.push(`<script type="application/ld+json">${json}</script>`);
  }
  return lines.join("\n    ");
}

// Tags a previous injection (or the shell's own defaults) may have left,
// so a second injection never duplicates them. Note the script branch
// carries its own closing </script> and must NOT have the trailing ">"
// the single-tag branches need.
const STRIPPABLE_TAG =
  /[ \t]*<(?:meta\s[^>]*(?:name="(?:description|robots|twitter:[^"]+)"|property="og:[^"]+")[^>]*\/?>|link\s[^>]*rel="canonical"[^>]*\/?>|script\s[^>]*type="application\/ld\+json"[^>]*>[\s\S]*?<\/script>)\n?/gi;

/**
 * Replace the shell's <title> and any previously injected SEO tags with
 * this page's tags. If the shell has no <title> (it always should), the
 * tags are inserted before </head> instead. Returns the original HTML
 * unchanged when neither anchor exists.
 */
export function injectSeoTags(html: string, metaValue: SeoMeta): string {
  const cleaned = html.replace(STRIPPABLE_TAG, "");
  const tags = renderSeoTags(metaValue);
  if (/<title>[\s\S]*?<\/title>/i.test(cleaned)) {
    return cleaned.replace(/<title>[\s\S]*?<\/title>/i, tags);
  }
  if (/<\/head>/i.test(cleaned)) {
    return cleaned.replace(/<\/head>/i, `    ${tags}\n  </head>`);
  }
  return html;
}

/**
 * Indexable public pages for the sitemap. Login and order tracking are
 * noindex (and /order/ is robots-disallowed), so they must not be listed:
 * a sitemap that names noindex pages sends crawlers contradictory signals.
 */
export const SITEMAP_STATIC_PATHS = ["/", "/signup", "/privacy", "/terms", "/refund"] as const;

const AI_TRAINING_CRAWLERS = [
  "Amazonbot",
  "Applebot-Extended",
  "GPTBot",
  "ChatGPT-User",
  "OAI-SearchBot",
  "CCBot",
  "anthropic-ai",
  "ClaudeBot",
  "Claude-Web",
  "Google-Extended",
  "PerplexityBot",
  "Meta-ExternalAgent",
  "Bytespider",
  "DuckAssistBot",
];

/**
 * A clean, valid robots.txt served by the origin. Cloudflare used to
 * serve its managed content-signals template for this path (with the SPA
 * shell appended after it) because the origin had no robots.txt at all.
 * The template's intent — search indexing allowed, AI training not — is
 * preserved here as explicit per-crawler Disallow rules plus a comment;
 * the Content-Signal lines themselves are not standard robots directives,
 * so they are documented, not emitted as directives.
 */
export function buildRobotsTxt(): string {
  const lines = [
    `# Bingwa — ${SITE_URL}`,
    "# Search indexing is allowed on public pages; seller, admin,",
    "# account and order pages are login-gated and disallowed.",
    "User-agent: *",
    "Allow: /",
    "Disallow: /seller/",
    "Disallow: /admin/",
    "Disallow: /api/",
    "Disallow: /account/",
    "Disallow: /order/",
    "Disallow: /404",
    "",
    "# AI training crawlers: Bingwa content may not be used to train AI",
    "# models. (Cloudflare content signals previously expressed this as",
    "# search=yes, ai-train=no, use=reference.)",
    ...AI_TRAINING_CRAWLERS.flatMap(agent => [`User-agent: ${agent}`, "Disallow: /", ""]),
    `Sitemap: ${SITE_URL}/sitemap.xml`,
    "",
  ];
  return lines.join("\n");
}

export interface SitemapShop {
  slug: string;
  /** Last shop update; defaults to today when unknown. */
  updatedAt?: Date | string | null;
}

function sitemapDate(value?: Date | string | null): string {
  const date = value instanceof Date ? value : value ? new Date(value) : new Date();
  if (Number.isNaN(date.getTime())) return new Date().toISOString().slice(0, 10);
  return date.toISOString().slice(0, 10);
}

function sitemapUrl(loc: string, lastmod: string, changefreq: string, priority: string): string {
  return [
    "  <url>",
    `    <loc>${escapeHtml(loc)}</loc>`,
    `    <lastmod>${lastmod}</lastmod>`,
    `    <changefreq>${changefreq}</changefreq>`,
    `    <priority>${priority}</priority>`,
    "  </url>",
  ].join("\n");
}

/** Real sitemap: static public pages plus one entry per open shop. */
export function buildSitemapXml(shops: SitemapShop[]): string {
  const today = new Date().toISOString().slice(0, 10);
  const urls = [
    sitemapUrl(`${SITE_URL}/`, today, "daily", "1.0"),
    ...SITEMAP_STATIC_PATHS.filter(p => p !== "/").map(p =>
      sitemapUrl(`${SITE_URL}${p}`, today, "monthly", p === "/signup" ? "0.7" : "0.5"),
    ),
    ...shops.map(shop =>
      sitemapUrl(
        `${SITE_URL}/store/${encodeURIComponent(shop.slug)}`,
        sitemapDate(shop.updatedAt),
        "weekly",
        "0.8",
      ),
    ),
  ];
  return (
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
    urls.join("\n") +
    `\n</urlset>\n`
  );
}

export { DEFAULT_TITLE };
