import { format } from "date-fns";
import { ReceiptText } from "lucide-react";
import { Link } from "wouter";
import { useAuth } from "@/_core/hooks/useAuth";
import { SellerShell } from "@/components/SellerShell";
import { SellerAccessShell } from "@/components/SellerAccessShell";
import { trpc } from "@/lib/trpc";

const orderTone: Record<string, string> = {
  CREATED: "bg-[#f3f5f4] text-[#5d6f68]",
  AWAITING_PAYMENT: "bg-[#fff7df] text-[#80651f]",
  PAID: "bg-[#eaf6ef] text-[#128a3e]",
  FULFILLMENT_QUEUED: "bg-[#eaf6ef] text-[#128a3e]",
  FULFILLMENT_PROCESSING: "bg-[#eaf6ef] text-[#128a3e]",
  FULFILLED: "bg-[#e2f3e8] text-[#0f7a37]",
  FAILED: "bg-[#fdf4f2] text-[#b34037]",
  CANCELLED: "bg-[#f3f5f4] text-[#7b8a85]",
  MANUAL_REVIEW: "bg-[#fff7df] text-[#80651f]",
};

const fulfilmentTone: Record<string, string> = {
  NOT_STARTED: "bg-[#f3f5f4] text-[#7b8a85]",
  QUEUED: "bg-[#eef4ff] text-[#31518a]",
  PROCESSING: "bg-[#eef4ff] text-[#31518a]",
  SUCCESS: "bg-[#e2f3e8] text-[#0f7a37]",
  FAILED: "bg-[#fdf4f2] text-[#b34037]",
  UNKNOWN: "bg-[#fff7df] text-[#80651f]",
  MANUAL_REVIEW: "bg-[#fff7df] text-[#80651f]",
};

export default function SellerOrders() {
  const auth = useAuth();
  const isSeller = auth.user?.role === "seller";
  const ordersQuery = trpc.seller.orders.list.useQuery(undefined, { enabled: isSeller });

  if (!auth.isAuthenticated) return <SellerAccessShell title="Sign in to see your orders" body="Orders for your shop appear here once you sign in as a seller." action="Sign in" onAction={() => { window.location.href = "/login"; }} />;
  if (!isSeller) return <SellerAccessShell title="Seller access required" body="Complete seller onboarding before opening your orders." action="Open seller onboarding" onAction={() => { window.location.href = "/seller"; }} />;
  if (ordersQuery.error) return <SellerAccessShell title="Orders are unavailable" body={ordersQuery.error.message} action="Back to dashboard" onAction={() => { window.location.href = "/seller/dashboard"; }} />;

  const orders = ordersQuery.data ?? [];

  return <SellerShell title="Orders" subtitle="Every order placed in your shop, newest first. Payment and fulfilment states are separate — an order can be paid while its bundle is still being delivered.">
    <section className="overflow-hidden rounded-2xl border border-[#e7ebe8] bg-white shadow-sm">
      <div className="flex items-center justify-between border-b border-[#eef1ef] px-5 py-4">
        <h2 className="text-sm font-bold">Recent orders</h2>
        <span className="text-xs text-[#8a9791]">{orders.length} loaded</span>
      </div>

      {ordersQuery.isLoading
        ? <p className="px-5 py-10 text-center text-sm text-[#8a9791]">Loading orders…</p>
        : orders.length === 0
          ? <div className="px-5 py-12 text-center">
            <ReceiptText className="mx-auto size-8 text-[#b6c2bc]" />
            <p className="mt-3 text-sm font-semibold text-[#3f544d]">No orders yet</p>
            <p className="mx-auto mt-1 max-w-sm text-sm text-[#8a9791]">Share your shop link so customers can place their first order.</p>
            <Link href="/seller/qr" className="mt-4 inline-flex h-10 items-center rounded-lg bg-[#16a34a] px-4 text-sm font-semibold text-white hover:bg-[#128a3e]">Get your shop QR</Link>
          </div>
          : <ul className="divide-y divide-[#f0f3f1]">
            {orders.map(order => <li key={order.id} className="px-5 py-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-mono text-xs text-[#8a9791]">{order.publicId}</p>
                  <p className="mt-1 text-sm font-semibold text-[#1b2a26]">
                    {order.items[0] ? `${order.items[0].productNameSnapshot}${order.items[0].quantity > 1 ? ` × ${order.items[0].quantity}` : ""}` : "Order items pending"}
                    {order.items.length > 1 ? <span className="text-[#8a9791]"> +{order.items.length - 1} more</span> : null}
                  </p>
                  <p className="mt-1 text-xs text-[#8a9791]">Placed {format(new Date(order.createdAt), "d MMM yyyy, HH:mm")} · paying {order.payingPhone}</p>
                </div>
                <div className="flex flex-col items-end gap-1.5">
                  <span className="text-sm font-bold">KES {order.totalKes.toLocaleString()}</span>
                  <div className="flex flex-wrap justify-end gap-1.5">
                    <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${orderTone[order.status] ?? "bg-[#f3f5f4] text-[#5d6f68]"}`}>{order.status.replaceAll("_", " ")}</span>
                    <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${fulfilmentTone[order.fulfillmentStatus] ?? "bg-[#f3f5f4] text-[#5d6f68]"}`}>{order.fulfillmentStatus.replaceAll("_", " ")}</span>
                  </div>
                </div>
              </div>
              <Link href={`/order/status?reference=${order.publicId}`} className="mt-2 inline-block text-xs font-semibold text-[#16a34a] hover:underline">Track this order</Link>
            </li>)}
          </ul>}
    </section>
  </SellerShell>;
}
