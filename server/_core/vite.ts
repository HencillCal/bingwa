import express, { type Express, type Response } from "express";
import fs from "fs";
import { type Server } from "http";
import { nanoid } from "nanoid";
import path from "path";
import { getPublicStorefrontBySlug } from "../db";
import { getSeoMeta, injectSeoTags } from "../seo";

// Phase 30 — SEO: the SPA shell carries the home tags; every other public
// route gets its own title/meta/OG/canonical injected into the served
// HTML so a crawler (curl) sees them without JavaScript. /store/:slug
// looks the shop name up — best-effort only: any failure serves the shell
// with generic shop tags, never an error page.
async function serveSeoHtml(res: Response, requestPath: string, html: string, status = 200) {
  let meta = getSeoMeta(requestPath);
  const storeMatch = /^\/store\/([^/]+)$/.exec(requestPath);
  if (storeMatch) {
    try {
      const shop = await getPublicStorefrontBySlug(decodeURIComponent(storeMatch[1]));
      if (shop) meta = getSeoMeta(requestPath, { name: shop.name, slug: shop.slug });
    } catch { /* generic shop tags */ }
  }
  res.status(status).set({ "Content-Type": "text/html" }).end(injectSeoTags(html, meta));
}

export async function setupVite(app: Express, server: Server) {
  // Dev-only deps stay out of the production bundle's import graph, so the
  // config path is resolved at runtime instead of being bundled.
  const configUrl = new URL("../../vite.config.ts", import.meta.url).href;
  const [{ createServer: createViteServer }, { default: viteConfig }] =
    await Promise.all([import("vite"), import(configUrl)]);

  const serverOptions = {
    middlewareMode: true,
    hmr: { server },
    allowedHosts: true as const,
  };

  const vite = await createViteServer({
    ...viteConfig,
    configFile: false,
    server: serverOptions,
    appType: "custom",
  });

  app.use(vite.middlewares);
  app.use("*", async (req, res, next) => {
    const url = req.originalUrl;

    try {
      const clientTemplate = path.resolve(
        import.meta.dirname,
        "../..",
        "client",
        "index.html"
      );

      // always reload the index.html file from disk incase it changes
      let template = await fs.promises.readFile(clientTemplate, "utf-8");
      template = template.replace(
        `src="/src/main.tsx"`,
        `src="/src/main.tsx?v=${nanoid()}"`
      );
      const page = await vite.transformIndexHtml(url, template);
      // originalUrl, not req.path: req.path is unreliable inside the "*"
      // catch-all (live check showed every route injected the home tags),
      // while originalUrl always carries the full request path.
      await serveSeoHtml(res, url, page);
    } catch (e) {
      vite.ssrFixStacktrace(e as Error);
      next(e);
    }
  });
}

export function serveStatic(app: Express) {
  const distPath =
    process.env.NODE_ENV === "development"
      ? path.resolve(import.meta.dirname, "../..", "dist", "public")
      : path.resolve(import.meta.dirname, "public");
  if (!fs.existsSync(distPath)) {
    console.error(
      `Could not find the build directory: ${distPath}, make sure to build the client first`
    );
  }

  // index:false so "/" also goes through the catch-all below: express.static
  // would otherwise serve dist/public/index.html directly and the home page
  // would never get its (identical, but canonical) injected tags.
  app.use(express.static(distPath, { index: false }));

  const indexPath = path.resolve(distPath, "index.html");

  // the app's not-found page keeps a real 404 status for crawlers
  app.get("/404", async (_req, res) => {
    try {
      await serveSeoHtml(res, "/404", await fs.promises.readFile(indexPath, "utf-8"), 404);
    } catch {
      res.status(404).sendFile(indexPath);
    }
  });

  // fall through to index.html if the file doesn't exist
  app.use("*", async (req, res) => {
    try {
      // originalUrl, not req.path: req.path is unreliable inside the "*"
      // catch-all (live check showed every route injected the home tags),
      // while originalUrl always carries the full request path.
      await serveSeoHtml(res, req.originalUrl, await fs.promises.readFile(indexPath, "utf-8"));
    } catch {
      res.sendFile(indexPath);
    }
  });
}
