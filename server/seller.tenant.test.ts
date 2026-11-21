import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TrpcContext } from "./_core/context";

const dbMocks = vi.hoisted(() => ({
  getActiveSellerMembership: vi.fn(),
  listSellerCatalogue: vi.fn(),
  createSellerPackage: vi.fn(),
  updateSellerPackage: vi.fn(),
  updateSellerStorefront: vi.fn(),
  getSellerOperationsSummary: vi.fn(),
  getSellerApplicationForUser: vi.fn(),
  createSellerApplication: vi.fn(),
  listOrdersForUser: vi.fn(),
  listItemsForOrders: vi.fn(),
  listSellerApplications: vi.fn(),
  reviewSellerApplication: vi.fn(),
}));

vi.mock("./db", () => dbMocks);

const { appRouter } = await import("./routers");

function sellerContext(): TrpcContext {
  return {
    user: {
      id: 4242,
      openId: "tenant-seller",
      email: "seller@example.com",
      name: "Tenant Seller",
      loginMethod: "test",
      role: "seller",
      createdAt: new Date(),
      updatedAt: new Date(),
      lastSignedIn: new Date(),
    },
    req: { protocol: "https", headers: {} } as TrpcContext["req"],
    res: {} as TrpcContext["res"],
  };
}

describe("seller tenant scope", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    dbMocks.getActiveSellerMembership.mockResolvedValue({
      membership: { id: 7, userId: 4242, storefrontId: 77, status: "active", membershipRole: "owner" },
      storefront: { id: 77, ownerUserId: 4242, slug: "tenant-store", name: "Tenant Store", status: "open" },
    });
    dbMocks.listSellerCatalogue.mockResolvedValue([]);
    dbMocks.getSellerOperationsSummary.mockResolvedValue({ orderCount: 0, paymentCount: 0, recentOrders: [], recentPayments: [], fulfilmentNote: "deferred" });
    dbMocks.updateSellerStorefront.mockResolvedValue(undefined);
    dbMocks.updateSellerPackage.mockResolvedValue({ success: true });
  });

  it("derives catalogue and operations scope from ctx.user.id", async () => {
    const caller = appRouter.createCaller(sellerContext());
    await caller.seller.catalogue.list();
    await caller.seller.operations.summary();
    expect(dbMocks.listSellerCatalogue).toHaveBeenCalledWith(4242);
    expect(dbMocks.getSellerOperationsSummary).toHaveBeenCalledWith(4242);
  });

  it("does not accept a browser storefront ID for seller writes", async () => {
    const caller = appRouter.createCaller(sellerContext());
    await caller.seller.storefront.update({ name: "Updated", supportPhone: "0712345678", status: "open" });
    await caller.seller.catalogue.update({ productId: 9, category: "Data", name: "1 GB", value: "1 GB", validity: "24 hours", description: null, priceKes: 99, available: true });
    expect(dbMocks.updateSellerStorefront).toHaveBeenCalledWith(4242, { name: "Updated", supportPhone: "0712345678", status: "open" });
    expect(dbMocks.updateSellerPackage).toHaveBeenCalledWith(4242, expect.objectContaining({ productId: 9 }));
    expect(dbMocks.updateSellerStorefront.mock.calls[0]?.[1]).not.toHaveProperty("storefrontId");
  });
});
