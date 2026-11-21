import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TrpcContext } from "./_core/context";
import { normalizeKenyanPhone } from "./sellerValidation";

const dbMocks = vi.hoisted(() => ({
  createCustomerOrder: vi.fn(),
  getPublicOrderStatus: vi.fn(),
  listPublicCatalogueBySlug: vi.fn(),
  listOrdersForUser: vi.fn(),
  listItemsForOrders: vi.fn(),
  getActiveSellerMembership: vi.fn(),
  getSellerApplicationForUser: vi.fn(),
  createSellerApplication: vi.fn(),
  listSellerApplications: vi.fn(),
  reviewSellerApplication: vi.fn(),
  listSellerCatalogue: vi.fn(),
  createSellerPackage: vi.fn(),
  updateSellerPackage: vi.fn(),
  updateSellerStorefront: vi.fn(),
  getSellerOperationsSummary: vi.fn(),
}));

vi.mock("./db", () => dbMocks);

const { appRouter } = await import("./routers");

function context(): TrpcContext {
  return {
    user: null,
    req: { protocol: "https", headers: {} } as TrpcContext["req"],
    res: {} as TrpcContext["res"],
  };
}

describe("public v1 checkout orchestration", () => {
  beforeEach(() => vi.clearAllMocks());

  it("normalizes Kenyan mobile formats and rejects invalid numbers", () => {
    expect(normalizeKenyanPhone("0712 345 678")).toBe("+254712345678");
    expect(normalizeKenyanPhone("254712345678")).toBe("+254712345678");
    expect(() => normalizeKenyanPhone("020 123 4567")).toThrow("valid Kenyan mobile");
  });

  it("passes only the authoritative checkout contract and returns the original order for idempotent retries", async () => {
    dbMocks.createCustomerOrder.mockResolvedValue({ reference: "MB-ABC123456789", reused: true, status: "AWAITING_PAYMENT" });
    const caller = appRouter.createCaller(context());
    const result = await caller.publicV1.checkout.createOrder({
      storefrontSlug: "samirdatasolutions",
      offerId: 7,
      quantity: 2,
      payingPhone: "0712345678",
      receivingPhone: "0712345678",
      idempotencyKey: "checkout-key-123456",
    });
    expect(result).toMatchObject({ reference: "MB-ABC123456789", reused: true });
    expect(dbMocks.createCustomerOrder).toHaveBeenCalledWith({
      storefrontSlug: "samirdatasolutions",
      offerId: 7,
      quantity: 2,
      payingPhone: "0712345678",
      receivingPhone: "0712345678",
      idempotencyKey: "checkout-key-123456",
      userId: undefined,
    });
  });

  it("rejects browser-supplied price or product snapshots instead of accepting them", async () => {
    const caller = appRouter.createCaller(context());
    await expect(caller.publicV1.checkout.createOrder({
      storefrontSlug: "samirdatasolutions",
      offerId: 7,
      quantity: 1,
      payingPhone: "0712345678",
      receivingPhone: "0712345678",
      idempotencyKey: "checkout-key-123457",
      priceKes: 1,
    } as never)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(dbMocks.createCustomerOrder).not.toHaveBeenCalled();
  });

  it("looks up status by public reference without exposing a sequential database ID", async () => {
    dbMocks.getPublicOrderStatus.mockResolvedValue({ reference: "MB-ABC123456789", status: "AWAITING_PAYMENT", payment: { state: "INITIATED" } });
    const caller = appRouter.createCaller(context());
    const result = await caller.publicV1.orders.status({ reference: "MB-ABC123456789" });
    expect(result).toMatchObject({ reference: "MB-ABC123456789", status: "AWAITING_PAYMENT" });
    expect(dbMocks.getPublicOrderStatus).toHaveBeenCalledWith("MB-ABC123456789");
  });
});
