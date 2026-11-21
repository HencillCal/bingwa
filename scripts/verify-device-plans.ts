import "dotenv/config";
import { createHash, randomBytes } from "node:crypto";
import { eq, inArray, like } from "drizzle-orm";
import { getDb } from "../server/db";
import { catalogueProducts, deviceLinks, sellerOffers, storefronts } from "../drizzle/schema";

const baseUrl = (process.env.VERIFY_BASE_URL ?? "http://localhost:3000").replace(/\/$/, "");
const marker = `verify-device-plans-${Date.now()}`;
const db = await getDb();
if (!db) throw new Error("DATABASE_URL missing");

const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");
const createdStorefronts: number[] = [];

const check = (label: string, condition: boolean, detail: unknown) => {
  console.log(`${condition ? "PASS" : "FAIL"} ${label}: ${JSON.stringify(detail)}`);
  if (!condition) throw new Error(`check failed: ${label}`);
};

async function newShop(label: string) {
  const inserted = await db!.insert(storefronts).values({ slug: `${marker}-${label}`, name: `Plans verify ${label}`, status: "open" });
  const storefrontId = Number(inserted[0].insertId);
  createdStorefronts.push(storefrontId);
  const token = `bwd_${randomBytes(24).toString("base64url")}`;
  await db!.insert(deviceLinks).values({
    storefrontId,
    label: `verify-${label}`,
    tokenHash: hashToken(token),
    tokenPrefix: token.slice(0, 10),
  });
  return { storefrontId, token };
}

async function post(token: string, body: unknown) {
  const response = await fetch(`${baseUrl}/api/device/plans`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return { status: response.status, json: (await response.json().catch(() => null)) as any };
}

async function get(token: string) {
  const response = await fetch(`${baseUrl}/api/device/plans`, { headers: { Authorization: `Bearer ${token}` } });
  return { status: response.status, json: (await response.json().catch(() => null)) as any };
}

let failure: string | null = null;
try {
  const shopA = await newShop("a");
  const shopB = await newShop("b");

  const created = await post(shopA.token, {
    category: "Data",
    name: `${marker} A 1.5GB Daily`,
    value: "1.5GB",
    validity: "24 hours",
    description: null,
    priceKes: 50,
    available: true,
    ussdCode: "*544*1*pn*#",
    executeSim: "SIM1",
  });
  check("create returns 201", created.status === 201 && typeof created.json?.id === "number", created);

  const invalid = await post(shopA.token, { category: "Data", name: "x", value: "", validity: "", priceKes: 0, available: true });
  check("invalid plan rejected with 400", invalid.status === 400 && typeof invalid.json?.error === "string", invalid);

  const unauthenticated = await get("bwd_not_a_real_token");
  check("bad token rejected with 401", unauthenticated.status === 401, unauthenticated.status);

  const listA = await get(shopA.token);
  const planA = listA.json?.plans?.find((plan: any) => plan.id === created.json.id);
  check("creator sees own plan", planA?.name === `${marker} A 1.5GB Daily` && planA?.priceKes === 50 && planA?.ussdCode === "*544*1*pn*#", planA);

  const listB = await get(shopB.token);
  check("other shop cannot see it", Array.isArray(listB.json?.plans) && !listB.json.plans.some((plan: any) => plan.id === created.json.id), listB.json?.plans?.length);

  const shopBPlan = await post(shopB.token, {
    category: "Minutes",
    name: `${marker} B 60 mins`,
    value: "60 minutes",
    validity: "24 hours",
    description: null,
    priceKes: 20,
    available: true,
    ussdCode: null,
    executeSim: "SIM2",
  });
  const listAAfter = await get(shopA.token);
  check("shop A still sees only its plans", !listAAfter.json.plans.some((plan: any) => plan.id === shopBPlan.json.id), listAAfter.json?.plans?.length);

  const rows = await db.select().from(catalogueProducts).where(eq(catalogueProducts.id, created.json.id));
  check("row persisted with tenant owner", rows[0]?.ownerStorefrontId === shopA.storefrontId && rows[0]?.name === `${marker} A 1.5GB Daily`, rows[0]);
  const offers = await db.select().from(sellerOffers).where(eq(sellerOffers.productId, created.json.id));
  check("offer persisted with price and SIM", offers[0]?.priceKes === 50 && offers[0]?.executeSim === "SIM1" && offers[0]?.storefrontId === shopA.storefrontId, offers[0]);

  console.log("all device plan checks passed");
} catch (error) {
  failure = error instanceof Error ? error.message : String(error);
  console.error("VERIFY FAILED:", failure, error);
} finally {
  for (const storefrontId of createdStorefronts) {
    const products = await db.select().from(catalogueProducts).where(eq(catalogueProducts.ownerStorefrontId, storefrontId));
    const productIds = products.map(product => product.id);
    if (productIds.length) await db.delete(sellerOffers).where(inArray(sellerOffers.productId, productIds));
    if (productIds.length) await db.delete(catalogueProducts).where(inArray(catalogueProducts.id, productIds));
    await db.delete(deviceLinks).where(eq(deviceLinks.storefrontId, storefrontId));
    await db.delete(storefronts).where(eq(storefronts.id, storefrontId));
  }
  const leftovers = await db.select().from(storefronts).where(like(storefronts.slug, `${marker}%`));
  console.log(`cleanup complete: ${leftovers.length === 0 ? "test shops removed" : "leftover shops remain"}`);
  process.exit(failure ? 1 : 0);
}
