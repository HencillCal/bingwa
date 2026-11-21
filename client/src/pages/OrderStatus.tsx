import { useState } from "react";
import { CheckCircle2, Clock3, Search, ShieldCheck } from "lucide-react";
import { SiteHeader } from "@/components/SiteHeader";
import { Button } from "@/components/ui/button";
import { trpc } from "@/lib/trpc";

export default function OrderStatus() {
  const [reference, setReference] = useState(() => new URLSearchParams(window.location.search).get("reference") || "");
  const [submittedReference, setSubmittedReference] = useState(() => new URLSearchParams(window.location.search).get("reference") || "");
  const statusQuery = trpc.publicV1.orders.status.useQuery({ reference: submittedReference }, { enabled: submittedReference.length > 0 });
  const order = statusQuery.data;

  return (
    <div className="min-h-screen bg-[#f6f7f6] text-[#1b2a26]">
      <SiteHeader />
      <main className="mx-auto max-w-3xl px-5 py-12 sm:px-8 sm:py-16">
        <div className="max-w-xl">
          <p className="text-xs font-bold uppercase tracking-[0.18em] text-[#128a3e]">Order status</p>
          <h1 className="mt-3 text-4xl font-semibold tracking-[-0.05em]">Track an order reference.</h1>
          <p className="mt-4 text-sm leading-6 text-[#5c6b63]">Enter the non-sequential reference from checkout. Payment and fulfilment statuses are separate and are never inferred from an initiation request.</p>
        </div>
        <form className="mt-8 flex flex-col gap-3 sm:flex-row" onSubmit={event => { event.preventDefault(); setSubmittedReference(reference.trim()); }}>
          <input required value={reference} onChange={event => setReference(event.target.value)} className="h-12 flex-1 rounded-full border border-[#e2e6e3] bg-white px-5 text-sm outline-none placeholder:text-[#a4afaa] focus:border-[#16a34a] focus:ring-2 focus:ring-[#16a34a]/15" placeholder="MB-AB12CD34EF56" aria-label="Order reference" />
          <Button type="submit" className="h-12 rounded-full bg-[#16a34a] text-white hover:bg-[#128a3e]"><Search className="size-4" /> Look up</Button>
        </form>
        {statusQuery.isFetching && <p className="mt-6 text-sm text-[#5c6b63]">Looking up the order…</p>}
        {statusQuery.error && <div className="mt-6 rounded-2xl border border-[#f0d5cd] bg-[#fdf3f0] p-4 text-sm text-[#b14e38]">{statusQuery.error.message}</div>}
        {submittedReference && !statusQuery.isFetching && !statusQuery.error && !order && <div className="mt-6 rounded-2xl border border-dashed border-[#cfd8d2] bg-white p-6 text-sm text-[#5c6b63]">No order was found for that reference.</div>}
        {order && (
          <section className="mt-8 rounded-3xl border border-[#e2e6e3] bg-white p-7 shadow-sm">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-xs font-bold uppercase tracking-[0.16em] text-[#128a3e]">{order.reference}</p>
                <h2 className="mt-2 text-2xl font-semibold">KES {order.totalKes.toLocaleString()}</h2>
                <p className="mt-1 text-sm text-[#5c6b63]">{order.items.length} item{order.items.length === 1 ? "" : "s"} · receiving {order.receivingPhone}</p>
              </div>
              <div className="grid size-11 place-items-center rounded-2xl bg-[#e8f5ec] text-[#16a34a]"><CheckCircle2 className="size-5" /></div>
            </div>
            <div className="mt-7 grid gap-3 sm:grid-cols-3">
              <StatusCard label="Order" value={order.status} />
              <StatusCard label="Payment" value={order.payment?.state || "INITIATED"} />
              <StatusCard label="Fulfilment" value={order.fulfillmentStatus} />
            </div>
            <div className="mt-6 flex items-start gap-3 rounded-2xl bg-[#fdf7e7] p-4 text-sm leading-6 text-[#8a6d1f]"><Clock3 className="mt-0.5 size-4 shrink-0" /> Payment initiation is not proof of payment. Live Daraja callbacks and fulfilment updates arrive in later phases.</div>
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
