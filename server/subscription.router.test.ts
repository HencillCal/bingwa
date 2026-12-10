import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TrpcContext } from "./_core/context";

// Phase 12 — subscription router contract. The db module is mocked for
// the whole file (same pattern as checkout.test.ts), so the real db
// functions are covered in subscription.test.ts instead.
const dbMocks = vi.hoisted(() => ({
  getUssdSubscriptionStatus: vi.fn(),
  buyUssdPlan: vi.fn(),
  getWalletStatement: vi.fn(),
  getActiveSellerMembership: vi.fn(),
}));

vi.mock("./db", () => dbMocks);

const { appRouter } = await import("./routers");

function context(): TrpcContext {
  return {
    user: { id: 9, role: "seller" } as TrpcContext["user"],
    req: { protocol: "https", headers: {} } as TrpcContext["req"],
    res: {} as TrpcContext["res"],
  };
}

describe("subscription router contract (Phase 12)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    dbMocks.getActiveSellerMembership.mockResolvedValue({ storefront: { id: 3 } });
  });

  it("accepts only a plan code and phone, and passes no price to the server function", async () => {
    dbMocks.buyUssdPlan.mockResolvedValue({ purchaseId: 1, status: "PENDING", checkoutRequestId: "c-1", message: "Sent" });
    const caller = appRouter.createCaller(context());
    const result = await caller.seller.subscription.buy({ planCode: "DAILY", phone: "0712345678" });
    expect(result).toMatchObject({ purchaseId: 1, status: "PENDING" });
    // The price is looked up server-side from the plan code; the browser
    // never supplies one.
    expect(dbMocks.buyUssdPlan).toHaveBeenCalledWith(9, { planCode: "DAILY", phone: "0712345678" });
  });

  it("rejects a browser-supplied price and an unknown plan code", async () => {
    const caller = appRouter.createCaller(context());
    await expect(caller.seller.subscription.buy({ planCode: "DAILY", phone: "0712345678", amountKes: 1 } as never))
      .rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(caller.seller.subscription.buy({ planCode: "TOKENS_999", phone: "0712345678" } as never))
      .rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(dbMocks.buyUssdPlan).not.toHaveBeenCalled();
  });

  it("exposes the subscription status query", async () => {
    dbMocks.getUssdSubscriptionStatus.mockResolvedValue({ plans: [], tokenBalance: 0, canUseUssd: false });
    const caller = appRouter.createCaller(context());
    await expect(caller.seller.subscription.status()).resolves.toMatchObject({ tokenBalance: 0 });
    expect(dbMocks.getUssdSubscriptionStatus).toHaveBeenCalledWith(9);
  });

  it("passes the buy idempotency key through (Phase 28)", async () => {
    dbMocks.buyUssdPlan.mockResolvedValue({ purchaseId: 1, status: "PENDING", checkoutRequestId: "c-1", message: "Sent" });
    const caller = appRouter.createCaller(context());
    const key = "11111111-1111-4111-8111-111111111111";
    const result = await caller.seller.subscription.buy({ planCode: "TOKENS_150", phone: "0712345678", idempotencyKey: key });
    expect(result).toMatchObject({ purchaseId: 1, status: "PENDING" });
    expect(dbMocks.buyUssdPlan).toHaveBeenCalledWith(9, { planCode: "TOKENS_150", phone: "0712345678", idempotencyKey: key });
  });

  it("rejects a malformed idempotency key", async () => {
    const caller = appRouter.createCaller(context());
    await expect(caller.seller.subscription.buy({ planCode: "DAILY", phone: "0712345678", idempotencyKey: "not-a-uuid" } as never))
      .rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(dbMocks.buyUssdPlan).not.toHaveBeenCalled();
  });

  it("exposes the read-only wallet statement query (Phase 28)", async () => {
    dbMocks.getWalletStatement.mockResolvedValue({ balance: 149, reserved: 0, available: 149, hasMore: false, entries: [] });
    const caller = appRouter.createCaller(context());
    await expect(caller.seller.subscription.walletStatement({ limit: 20 })).resolves.toMatchObject({ balance: 149, available: 149 });
    expect(dbMocks.getWalletStatement).toHaveBeenCalledWith(9, { limit: 20 });
  });
});
