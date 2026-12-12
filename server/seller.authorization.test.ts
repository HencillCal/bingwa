import { describe, expect, it, vi } from "vitest";

// Phase 45 — the admin gate re-reads the role from the database on every
// request. In tests there is no database, so stand in for that lookup:
// only the fake admin id resolves to admin.
vi.mock("./db", async importOriginal => {
  const actual = await importOriginal<typeof import("./db")>();
  return {
    ...actual,
    getUserRoleById: async (userId: number) => (userId === 999999 ? "admin" : "seller"),
  };
});
import { appRouter } from "./routers";
import type { TrpcContext } from "./_core/context";
import { canReviewSellerApplication, normalizeKenyanPhone, normalizeSellerApplication, sellerApplicationInput } from "./sellerValidation";

type Role = "user" | "seller" | "admin";

function contextFor(role: Role): TrpcContext {
  return {
    user: {
      id: role === "admin" ? 999999 : role === "seller" ? 999998 : 999997,
      openId: `phase4-${role}`,
      email: `${role}@example.com`,
      name: `${role} test user`,
      loginMethod: "test",
      role,
      createdAt: new Date(),
      updatedAt: new Date(),
      lastSignedIn: new Date(),
    },
    req: { protocol: "https", headers: {} } as TrpcContext["req"],
    res: {} as TrpcContext["res"],
  };
}

describe("Phase 4 seller authorization", () => {
  it("rejects a normal customer from the admin seller review procedure", async () => {
    const caller = appRouter.createCaller(contextFor("user"));
    await expect(caller.admin.sellerApplications()).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("rejects a seller role without an active membership from the seller dashboard", async () => {
    const caller = appRouter.createCaller(contextFor("seller"));
    await expect(caller.seller.dashboard()).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(caller.seller.catalogue.list()).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(caller.seller.operations.summary()).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("accepts the admin role for seller review reads", async () => {
    const caller = appRouter.createCaller(contextFor("admin"));
    await expect(caller.admin.sellerApplications()).resolves.toEqual([]);
  });

  it("rejects a forged admin role when the database says seller (Phase 45)", async () => {
    const forged = contextFor("seller");
    (forged.user as { role: string }).role = "admin";
    const caller = appRouter.createCaller(forged);
    await expect(caller.admin.sellerApplications()).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(caller.admin.tokenOffers.list()).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});

describe("seller application validation", () => {
  it("normalizes Kenyan numbers and lowercases the public slug", () => {
    const input = sellerApplicationInput.parse({
      storeName: " Samir Data Solutions ",
      requestedSlug: "SamirDataSolutions".toLowerCase(),
      supportPhone: "0712 345 678",
      notes: " bundles",
    });
    expect(normalizeKenyanPhone(input.supportPhone)).toBe("+254712345678");
    expect(normalizeSellerApplication(input)).toMatchObject({
      storeName: "Samir Data Solutions",
      requestedSlug: "samirdatasolutions",
      supportPhone: "+254712345678",
      notes: "bundles",
    });
  });

  it("rejects invalid Kenya mobile numbers", () => {
    expect(() => normalizeKenyanPhone("020 123 4567")).toThrow("valid Kenyan mobile number");
  });

  it("allows only the approved seller lifecycle transitions", () => {
    expect(canReviewSellerApplication("pending", "approved")).toBe(true);
    expect(canReviewSellerApplication("pending", "rejected")).toBe(true);
    expect(canReviewSellerApplication("approved", "suspended")).toBe(true);
    expect(canReviewSellerApplication("suspended", "approved")).toBe(true);
    expect(canReviewSellerApplication("rejected", "approved")).toBe(true);
    expect(canReviewSellerApplication("pending", "suspended")).toBe(false);
  });
});
