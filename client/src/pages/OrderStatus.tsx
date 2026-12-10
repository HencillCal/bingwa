import { useState } from "react";
import { CheckCircle2, Clock3, Search, ShieldCheck } from "lucide-react";
import { SiteHeader } from "@/components/SiteHeader";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/_core/hooks/useAuth";
import { trpc } from "@/lib/trpc";

type TrackedOrder = {
  reference: string;
  totalKes: number;
  status: string;
  fulfillmentStatus: string;
  receivingPhone: string;
  items: { productName: string }[];
  payment: { state: string } | null;
};

/** Plain-language status for the customer, derived from the order's own
 * payment and fulfilment states — never a generic "you will pay" line
 * on an order that is already paid. */
function trackOrderBanner(order: TrackedOrder): { tone: string; text: string } {
  const paymentState = order.payment?.state ?? "INITIATED";
  if (paymentState === "CANCELLED") {
    return { tone: "bg-[#fdf4f2] text-[#b34037]", text: "You cancelled the M-Pesa payment. You can place the order again when you're ready." };
  }
  if (paymentState === "FAILED") {
    return { tone: "bg-[#fdf4f2] text-[#b34037]", text: "This payment didn't go through. You can place the order again, or contact the seller for help." };
  }
  if (paymentState === "UNKNOWN" || paymentState === "RECONCILIATION_REQUIRED") {
    return { tone: "bg-[#fdf7e7] text-[#8a6d1f]", text: "Your payment is being checked. This page will update once it's confirmed." };
  }
  if (order.status === "FULFILLED" || order.fulfillmentStatus === "SUCCESS") {
    return { tone: "bg-[#eaf6ef] text-[#0f7a37]", text: "Delivered. Your bundle has been sent — thank you for choosing us." };
  }
  if (order.status === "MANUAL_REVIEW" || order.fulfillmentStatus === "UNKNOWN") {
    return { tone: "bg-[#fdf7e7] text-[#8a6d1f]", text: "We've received your payment and we're checking your order. Your bundle hasn't been confirmed as delivered yet — this page will update once it's confirmed." };
  }
  if (paymentState === "SUCCESS") {
    return { tone: "bg-[#eef4ff] text-[#31518a]", text: "Payment received. Your bundle is being sent — check back shortly." };
  }
  return { tone: "bg-[#fdf7e7] text-[#8a6d1f]", text: "You will pay using M-Pesa. Your package is sent after payment is confirmed." };
}

export default function OrderStatus() {
  const auth = useAuth();
  const isSeller = auth.user?.role === "seller" || auth.user?.role === "admin";
  const [reference, setReference] = useState(() => new URLSearchParams(window.location.search).get("reference") || "");
  const [submittedReference, setSubmittedReference] = useState(() => new URLSearchParams(window.location.search).get("reference") || "");
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const statusQuery = trpc.publicV1.orders.status.useQuery({ reference: submittedReference }, { enabled: submittedReference.length > 0 });
  const order = statusQuery.data;
  const utils = trpc.useUtils();

  // Phase 29 — the seller resolving their own order from this view
  // (the executor opens it in a WebView while signed in). The query
  // throws for any order outside the seller's shop, so customers
  // never see resolve actions for someone else's order.
  const ownerQuery = trpc.seller.orders.get.useQuery(
    { reference: submittedReference },
    { enabled: isSeller && submittedReference.length > 0 && Boolean(order) },
  );
  const ownerOrder = ownerQuery.data;
  const canResolve = Boolean(ownerOrder) && (ownerOrder?.status === "MANUAL_REVIEW" || ownerOrder?.status === "FAILED");

  const retryMutation = trpc.seller.orders.retryManualReview.useMutation({
    onSuccess: result => {
      setActionNotice(result.queued
        ? `Fulfilment retried for ${result.publicId} — the executor will dial the USSD code again.`
        : `Fulfilment for ${result.publicId} is already queued.`);
      setActionError(null);
      utils.publicV1.orders.status.invalidate({ reference: submittedReference });
      utils.seller.orders.get.invalidate({ reference: submittedReference });
    },
    onError: err => { setActionError(err.message); setActionNotice(null); },
  });
  const markDeliveredMutation = trpc.seller.orders.markDelivered.useMutation({
    onSuccess: result => {
      setActionNotice(`${result.publicId} marked delivered. The customer gets the delivery confirmation SMS.`);
      setActionError(null);
      utils.publicV1.orders.status.invalidate({ reference: submittedReference });
      utils.seller.orders.get.invalidate({ reference: submittedReference });
    },
    onError: err => { setActionError(err.message); setActionNotice(null); },
  });

  const banner = order ? trackOrderBanner(order as TrackedOrder) : null;
  const delivered = Boolean(order && (order.status === "FULFILLED" || order.fulfillmentStatus === "SUCCESS"));

  return (
    <div className="min-h-screen bg-[#f6f7f6] text-[#1b2a26]">
      <SiteHeader />
      <main className="mx-auto max-w-3xl px-5 py-12 sm:px-8 sm:py-16">
        <div className="max-w-xl">
          <p className="text-xs font-bold uppercase tracking-[0.18em] text-[#128a3e]">Order status</p>
          <h1 className="mt-3 text-4xl font-semibold tracking-[-0.05em]">Track an order reference.</h1>
          <p className="mt-4 text-sm leading-6 text-[#5c6b63]">Enter the reference from checkout to see your payment and delivery status.</p>
        </div>
        <form className="mt-8 flex flex-col gap-3 sm:flex-row" onSubmit={event => { event.preventDefault(); setSubmittedReference(reference.trim()); }}>
          <input required value={reference} onChange={event => setReference(event.target.value)} className="h-12 flex-1 rounded-full border border-[#e2e6e3] bg-white px-5 text-sm outline-none placeholder:text-[#a4afaa] focus:border-[#16a34a] focus:ring-2 focus:ring-[#16a34a]/15" placeholder="MB-AB12CD34EF56" aria-label="Order reference" />
          <Button type="submit" className="h-12 rounded-full bg-[#16a34a] text-white hover:bg-[#128a3e]"><Search className="size-4" /> Look up</Button>
        </form>
        {statusQuery.isFetching && <p className="mt-6 text-sm text-[#5c6b63]">Looking up the order…</p>}
        {statusQuery.error && <div className="mt-6 rounded-2xl border border-[#f0d5cd] bg-[#fdf3f0] p-4 text-sm text-[#b14e38]">{statusQuery.error.message}</div>}
        {submittedReference && !statusQuery.isFetching && !statusQuery.error && !order && <div className="mt-6 rounded-2xl border border-dashed border-[#cfd8d2] bg-white p-6 text-sm text-[#5c6b63]">No order was found for that reference.</div>}
        {order && banner && (
          <section className="mt-8 rounded-3xl border border-[#e2e6e3] bg-white p-7 shadow-sm">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-xs font-bold uppercase tracking-[0.16em] text-[#128a3e]">{order.reference}</p>
                <h2 className="mt-2 text-2xl font-semibold">KES {order.totalKes.toLocaleString()}</h2>
                <p className="mt-1 text-sm text-[#5c6b63]">{order.items.length} item{order.items.length === 1 ? "" : "s"} · receiving {order.receivingPhone}</p>
              </div>
              <div className={`grid size-11 place-items-center rounded-2xl ${delivered ? "bg-[#e8f5ec] text-[#16a34a]" : "bg-[#fdf7e7] text-[#8a6d1f]"}`}>{delivered ? <CheckCircle2 className="size-5" /> : <Clock3 className="size-5" />}</div>
            </div>
            <div className="mt-7 grid gap-3 sm:grid-cols-3">
              <StatusCard label="Order" value={order.status} />
              <StatusCard label="Payment" value={order.payment?.state || "INITIATED"} />
              <StatusCard label="Fulfilment" value={order.fulfillmentStatus} />
            </div>
            <div className={`mt-6 flex items-start gap-3 rounded-2xl p-4 text-sm leading-6 ${banner.tone}`}><Clock3 className="mt-0.5 size-4 shrink-0" /> {banner.text}</div>
            {canResolve && ownerOrder && (
              <div className="mt-6 rounded-2xl border border-[#e2e6e3] bg-[#f6f7f6] p-4">
                <p className="text-sm font-bold">This is your order — it needs a decision</p>
                <p className="mt-1 text-sm leading-6 text-[#5c6b63]">The payment is already verified. Retry to dial the USSD code again, or mark it delivered if you confirmed the bundle reached the customer. Neither charges the customer again, and marking delivered never charges a token.</p>
                {ownerOrder.latestAttempt?.errorMessage ? <p className="mt-3 whitespace-pre-line rounded-xl bg-white p-3 text-xs leading-5 text-[#8a6d1f]">What the phone saw: {ownerOrder.latestAttempt.errorMessage}</p> : null}
                <div className="mt-3 flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={retryMutation.isPending || markDeliveredMutation.isPending}
                    onClick={() => {
                      if (!window.confirm(`Retry fulfilment for ${ownerOrder.publicId}? The executor will dial the USSD code again. The customer is not charged again.`)) return;
                      retryMutation.mutate({ orderId: ownerOrder.id });
                    }}
                    className="inline-flex h-10 items-center rounded-lg bg-[#16a34a] px-4 text-sm font-bold text-white hover:bg-[#128a3e] disabled:opacity-60"
                  >
                    {retryMutation.isPending ? "Working…" : "Retry fulfilment"}
                  </button>
                  <button
                    type="button"
                    disabled={retryMutation.isPending || markDeliveredMutation.isPending}
                    onClick={() => {
                      if (!window.confirm(`Mark ${ownerOrder.publicId} as delivered? Only do this if you have confirmed the customer received the bundle. This cannot be undone.`)) return;
                      markDeliveredMutation.mutate({ orderId: ownerOrder.id });
                    }}
                    className="inline-flex h-10 items-center rounded-lg border border-[#d7e3dc] bg-white px-4 text-sm font-bold text-[#2b3f39] hover:bg-[#f6f8f7] disabled:opacity-60"
                  >
                    {markDeliveredMutation.isPending ? "Working…" : "Mark as delivered"}
                  </button>
                </div>
                {actionNotice ? <p className="mt-3 text-sm font-semibold text-[#0f7a37]">{actionNotice}</p> : null}
                {actionError ? <p className="mt-3 text-sm font-semibold text-[#b34037]">{actionError}</p> : null}
              </div>
            )}
            <div className="mt-6 flex items-center gap-2 text-xs text-[#5c6b63]"><ShieldCheck className="size-4 text-[#16a34a]" /> Public lookup — no account required.</div>
          </section>
        )}
      </main>
    </div>
  );
}

function StatusCard({ label, value }: { label: string; value: string }) {
  return <div className="rounded-2xl bg-[#f6f7f6] p-4"><p className="text-xs font-bold uppercase tracking-[0.12em] text-[#8b9892]">{label}</p><p className="mt-2 text-sm font-semibold text-[#1b2a26]">{value}</p></div>;
}
