import { useEffect, useState } from "react";
import { format } from "date-fns";
import { ReceiptText, Search } from "lucide-react";
import { Link } from "wouter";
import { useAuth } from "@/_core/hooks/useAuth";
import { SellerShell } from "@/components/SellerShell";
import { SellerAccessShell } from "@/components/SellerAccessShell";
import { trpc } from "@/lib/trpc";
import { TRANSACTION_TIME_FILTER_LABELS, type TransactionStatusGroup, type TransactionTimeFilter } from "@shared/transactions";

const orderTone: Record<string, string> = {
  CREATED: "bg-[#f3f5f4] text-[#5d6f68]",
  AWAITING_PAYMENT: "bg-[#fff7df] text-[#80651f]",
  PAID: "bg-[#eaf6ef] text-[#15803d]",
  FULFILLMENT_QUEUED: "bg-[#eaf6ef] text-[#15803d]",
  FULFILLMENT_PROCESSING: "bg-[#eaf6ef] text-[#15803d]",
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

const statusFilters: { key: "ALL" | TransactionStatusGroup; label: string }[] = [
  { key: "ALL", label: "All" },
  { key: "PROCESSING", label: "Processing" },
  { key: "SUCCESSFUL", label: "Successful" },
  { key: "FAILED", label: "Failed" },
];

const timeFilters: TransactionTimeFilter[] = ["ALL_TIME", "TODAY", "YESTERDAY", "LAST_7_DAYS"];

export default function SellerOrders() {
  const auth = useAuth();
  const isSeller = auth.user?.role === "seller" || auth.user?.role === "admin";
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<"ALL" | TransactionStatusGroup>("ALL");
  const [timeFilter, setTimeFilter] = useState<TransactionTimeFilter>("ALL_TIME");
  const [page, setPage] = useState(1);
  const [resolvingId, setResolvingId] = useState<number | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  // Debounce the search box so every keystroke does not refetch.
  useEffect(() => {
    const timer = setTimeout(() => { setSearch(searchInput); setPage(1); }, 300);
    return () => clearTimeout(timer);
  }, [searchInput]);

  const ordersQuery = trpc.seller.orders.list.useQuery(
    { search: search || undefined, status, timeFilter, page, pageSize: 20 },
    { enabled: isSeller },
  );
  const utils = trpc.useUtils();

  // Phase 29 — manual-review resolution. Retry re-queues a fresh
  // fulfilment attempt (the customer is never charged again); Mark as
  // delivered records that the seller confirmed the bundle reached
  // the customer themselves (no token is charged).
  const retryMutation = trpc.seller.orders.retryManualReview.useMutation({
    onSuccess: result => {
      setActionNotice(result.queued
        ? `Fulfilment retried for ${result.publicId} — the executor will dial the USSD code again.`
        : result.reused
          ? `Fulfilment for ${result.publicId} is already queued.`
          : `Fulfilment could not be queued for ${result.publicId} — the plan has no USSD code configured.`);
      setActionError(null);
      setResolvingId(null);
      utils.seller.orders.list.invalidate();
    },
    onError: err => { setActionError(err.message); setActionNotice(null); setResolvingId(null); },
  });
  const markDeliveredMutation = trpc.seller.orders.markDelivered.useMutation({
    onSuccess: result => {
      setActionNotice(`${result.publicId} marked delivered. The customer gets the delivery confirmation SMS.`);
      setActionError(null);
      setResolvingId(null);
      utils.seller.orders.list.invalidate();
    },
    onError: err => { setActionError(err.message); setActionNotice(null); setResolvingId(null); },
  });

  const retryOrder = (orderId: number, publicId: string) => {
    if (!window.confirm(`Retry fulfilment for ${publicId}? The executor will dial the USSD code again. The customer is not charged again.`)) return;
    setResolvingId(orderId);
    retryMutation.mutate({ orderId });
  };
  const markDelivered = (orderId: number, publicId: string) => {
    if (!window.confirm(`Mark ${publicId} as delivered? Only do this if you have confirmed the customer received the bundle. This cannot be undone.`)) return;
    setResolvingId(orderId);
    markDeliveredMutation.mutate({ orderId });
  };

  if (!auth.isAuthenticated) return <SellerAccessShell title="Sign in to see your orders" body="Orders for your shop appear here once you sign in as a seller." action="Sign in" onAction={() => { window.location.href = "/login"; }} />;
  if (!isSeller) return <SellerAccessShell title="Seller access required" body="Complete seller onboarding before opening your orders." action="Open seller onboarding" onAction={() => { window.location.href = "/seller"; }} />;
  if (ordersQuery.error) return <SellerAccessShell title="Orders are unavailable" body={ordersQuery.error.message} action="Back to dashboard" onAction={() => { window.location.href = "/seller/dashboard"; }} />;

  const data = ordersQuery.data;
  const orders = data?.orders ?? [];
  const counts = data?.counts ?? { ALL: 0, PROCESSING: 0, SUCCESSFUL: 0, FAILED: 0 };
  const totalPages = data?.totalPages ?? 1;
  const currentPage = data?.page ?? 1;

  const pickFilter = (nextStatus: "ALL" | TransactionStatusGroup) => { setStatus(nextStatus); setPage(1); };
  const pickTime = (nextTime: TransactionTimeFilter) => { setTimeFilter(nextTime); setPage(1); };

  return <SellerShell title="Transactions" subtitle="Every order placed in your shop, newest first. Search by customer name, phone or amount; filter by payment state and by day. Payment and fulfilment states are separate — an order can be paid while its bundle is still being delivered.">
    {actionNotice ? <p className="mb-4 rounded-lg border border-[#cfe8d8] bg-[#eaf6ef] px-4 py-3 text-sm text-[#0f7a37]">{actionNotice}</p> : null}
    {actionError ? <p className="mb-4 rounded-lg border border-[#f3d2cf] bg-[#fdf4f2] px-4 py-3 text-sm text-[#b34037]">{actionError}</p> : null}
    <section className="overflow-hidden rounded-2xl border border-[#e7ebe8] bg-white shadow-sm">
      <div className="border-b border-[#eef1ef] px-5 py-4">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-[#5f7168]" />
          <input
            value={searchInput}
            onChange={event => setSearchInput(event.target.value)}
            placeholder="Search name, phone or amount — e.g. Wanjiru, 0712…, 120"
            className="h-11 w-full rounded-lg border border-[#d7e3dc] bg-white pl-9 pr-3 text-sm text-[#1b2a26] outline-none placeholder:text-[#5f7168] focus:border-[#15803d]"
          />
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          {statusFilters.map(filter => <button
            key={filter.key}
            type="button"
            onClick={() => pickFilter(filter.key)}
            className={`h-9 rounded-full px-3 text-xs font-bold ${status === filter.key ? "bg-[#1b2a26] text-white" : "bg-[#f3f5f4] text-[#5d6f68] hover:bg-[#e7ebe8]"}`}
          >
            {filter.label} · {counts[filter.key]}
          </button>)}
        </div>
        <div className="mt-2 flex flex-wrap gap-2">
          {timeFilters.map(filter => <button
            key={filter}
            type="button"
            onClick={() => pickTime(filter)}
            className={`h-8 rounded-full px-3 text-xs font-semibold ${timeFilter === filter ? "bg-[#eaf6ef] text-[#15803d] ring-1 ring-[#15803d]" : "bg-white text-[#5d6f68] ring-1 ring-[#d7e3dc] hover:bg-[#f6f8f7]"}`}
          >
            {TRANSACTION_TIME_FILTER_LABELS[filter]}
          </button>)}
        </div>
      </div>

      <div className="flex items-center justify-between border-b border-[#eef1ef] px-5 py-3">
        <h2 className="text-sm font-bold">Orders</h2>
        <span className="text-xs text-[#5f7168]">{data ? `${data.total} result${data.total === 1 ? "" : "s"}` : "Loading…"}</span>
      </div>

      {ordersQuery.isLoading
        ? <p className="px-5 py-10 text-center text-sm text-[#5f7168]">Loading orders…</p>
        : orders.length === 0
          ? <div className="px-5 py-12 text-center">
            <ReceiptText className="mx-auto size-8 text-[#b6c2bc]" />
            <p className="mt-3 text-sm font-semibold text-[#3f544d]">{search || status !== "ALL" || timeFilter !== "ALL_TIME" ? "No orders match these filters" : "No orders yet"}</p>
            <p className="mx-auto mt-1 max-w-sm text-sm text-[#5f7168]">{search || status !== "ALL" || timeFilter !== "ALL_TIME" ? "Try a different search or clear the filters." : "Share your shop link so customers can place their first order."}</p>
            {!(search || status !== "ALL" || timeFilter !== "ALL_TIME") && <Link href="/seller/qr" className="mt-4 inline-flex h-10 items-center rounded-lg bg-[#15803d] px-4 text-sm font-semibold text-white hover:bg-[#166534]">Get your shop QR</Link>}
          </div>
          : <ul className="divide-y divide-[#f0f3f1]">
            {orders.map(order => <li key={order.id} className="px-5 py-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-mono text-xs text-[#5f7168]">{order.publicId}</p>
                  <p className="mt-1 text-sm font-semibold text-[#1b2a26]">
                    {order.items[0] ? `${order.items[0].productNameSnapshot}${order.items[0].quantity > 1 ? ` × ${order.items[0].quantity}` : ""}` : "Order items pending"}
                    {order.items.length > 1 ? <span className="text-[#5f7168]"> +{order.items.length - 1} more</span> : null}
                  </p>
                  <p className="mt-1 text-xs text-[#5f7168]">
                    {order.customerName ? `${order.customerName} · ` : ""}Placed {format(new Date(order.createdAt), "d MMM yyyy, HH:mm")} · paying {order.payingPhone}
                  </p>
                </div>
                <div className="flex flex-col items-end gap-1.5">
                  <span className="text-sm font-bold">KES {order.totalKes.toLocaleString()}</span>
                  <div className="flex flex-wrap justify-end gap-1.5">
                    <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${orderTone[order.status] ?? "bg-[#f3f5f4] text-[#5d6f68]"}`}>{order.status.replaceAll("_", " ")}</span>
                    <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${fulfilmentTone[order.fulfillmentStatus] ?? "bg-[#f3f5f4] text-[#5d6f68]"}`}>{order.fulfillmentStatus.replaceAll("_", " ")}</span>
                  </div>
                </div>
              </div>
              <Link href={`/order/status?reference=${order.publicId}`} className="mt-2 inline-block text-xs font-semibold text-[#15803d] hover:underline">Track this order</Link>
              {order.latestAttemptError ? <p className="mt-1 whitespace-pre-line text-xs leading-5 text-[#8a6d1f]">What the phone saw: {order.latestAttemptError}</p> : null}
              {order.manualDeliveredAt ? <p className="mt-1 text-xs text-[#5f7168]">Marked delivered by you · {format(new Date(order.manualDeliveredAt), "d MMM yyyy, HH:mm")}</p> : null}
              {(order.status === "MANUAL_REVIEW" || order.status === "FAILED") && (
                <div className="mt-3 flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={resolvingId === order.id}
                    onClick={() => retryOrder(order.id, order.publicId)}
                    className="inline-flex h-9 items-center rounded-lg bg-[#15803d] px-3 text-xs font-bold text-white hover:bg-[#166534] disabled:opacity-60"
                  >
                    {resolvingId === order.id ? "Working…" : "Retry fulfilment"}
                  </button>
                  <button
                    type="button"
                    disabled={resolvingId === order.id}
                    onClick={() => markDelivered(order.id, order.publicId)}
                    className="inline-flex h-9 items-center rounded-lg border border-[#d7e3dc] bg-white px-3 text-xs font-bold text-[#2b3f39] hover:bg-[#f6f8f7] disabled:opacity-60"
                  >
                    {resolvingId === order.id ? "Working…" : "Mark as delivered"}
                  </button>
                  <span className="w-full text-xs leading-5 text-[#5f7168]">The payment is already verified — retrying never charges the customer again, and marking delivered never charges a token. There is no refund action here: the payment sits in your Till.</span>
                </div>
              )}
            </li>)}
          </ul>}

      {totalPages > 1 && <div className="flex items-center justify-between border-t border-[#eef1ef] px-5 py-3">
        <button type="button" disabled={currentPage <= 1} onClick={() => setPage(currentPage - 1)} className="h-9 rounded-lg border border-[#d7e3dc] px-3 text-xs font-bold text-[#2b3f39] disabled:opacity-40">Previous</button>
        <span className="text-xs text-[#5f7168]">Page {currentPage} of {totalPages}</span>
        <button type="button" disabled={currentPage >= totalPages} onClick={() => setPage(currentPage + 1)} className="h-9 rounded-lg border border-[#d7e3dc] px-3 text-xs font-bold text-[#2b3f39] disabled:opacity-40">Next</button>
      </div>}
    </section>
  </SellerShell>;
}
