import { useMemo, useState } from "react";
import { format } from "date-fns";
import { Link } from "wouter";
import { CalendarClock, Plus, UsersRound } from "lucide-react";
import { useAuth } from "@/_core/hooks/useAuth";
import { SellerShell } from "@/components/SellerShell";
import { SellerAccessShell } from "@/components/SellerAccessShell";
import { trpc } from "@/lib/trpc";

type Tab = "pending" | "history";

const saleTone: Record<string, string> = {
  PENDING: "bg-[#fff7df] text-[#80651f]",
  EXECUTED: "bg-[#eaf6ef] text-[#128a3e]",
  CANCELLED: "bg-[#f3f5f4] text-[#7b8a85]",
  FAILED: "bg-[#fdf4f2] text-[#b34037]",
};

function toLocalInputValue(date: Date) {
  const pad = (n: number) => String(n).padStart(2, "0");
  return {
    date: `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`,
    time: `${pad(date.getHours())}:${pad(date.getMinutes())}`,
  };
}

export default function SellerScheduler() {
  const auth = useAuth();
  const isSeller = auth.user?.role === "seller";
  const [tab, setTab] = useState<Tab>("pending");
  const [formOpen, setFormOpen] = useState(false);
  const [phone, setPhone] = useState("");
  const [customerName, setCustomerName] = useState("");
  const [offerId, setOfferId] = useState("");
  const [notes, setNotes] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const tomorrow = useMemo(() => {
    const date = new Date();
    date.setDate(date.getDate() + 1);
    date.setHours(9, 0, 0, 0);
    return toLocalInputValue(date);
  }, []);
  const [date, setDate] = useState(tomorrow.date);
  const [time, setTime] = useState(tomorrow.time);

  const salesQuery = trpc.seller.scheduler.list.useQuery({ tab }, { enabled: isSeller });
  const catalogueQuery = trpc.seller.catalogue.list.useQuery(undefined, { enabled: isSeller });
  const utils = trpc.useUtils();

  const createMutation = trpc.seller.scheduler.create.useMutation({
    onSuccess: sale => {
      setNotice(`Sale scheduled for ${sale.customerPhone} on ${format(new Date(sale.scheduledFor), "d MMM yyyy, HH:mm")}. We will ask the customer to pay by M-Pesa at that time — nothing is charged until they approve it.`);
      setError(null);
      setFormOpen(false);
      setPhone("");
      setCustomerName("");
      setOfferId("");
      setNotes("");
      utils.seller.scheduler.list.invalidate();
    },
    onError: err => setError(err.message),
  });
  const cancelMutation = trpc.seller.scheduler.cancel.useMutation({
    onSuccess: () => { setError(null); utils.seller.scheduler.list.invalidate(); },
    onError: err => setError(err.message),
  });
  const promoteMutation = trpc.seller.scheduler.promoteDue.useMutation({
    onSuccess: result => {
      setNotice(`Checked ${result.checked} due sale${result.checked === 1 ? "" : "s"}: ${result.promoted} payment request${result.promoted === 1 ? "" : "s"} sent, ${result.blocked} waiting on subscription, ${result.failed} failed.`);
      utils.seller.scheduler.list.invalidate();
    },
    onError: err => setError(err.message),
  });

  if (!auth.isAuthenticated) return <SellerAccessShell title="Sign in to schedule sales" body="Schedule future sales once you sign in as a seller." action="Sign in" onAction={() => { window.location.href = "/login"; }} />;
  if (!isSeller) return <SellerAccessShell title="Seller access required" body="Complete seller onboarding before scheduling sales." action="Open seller onboarding" onAction={() => { window.location.href = "/seller"; }} />;
  if (salesQuery.error) return <SellerAccessShell title="Scheduled sales are unavailable" body={salesQuery.error.message} action="Back to dashboard" onAction={() => { window.location.href = "/seller/dashboard"; }} />;

  const sales = salesQuery.data ?? [];
  const offers = (catalogueQuery.data ?? []) as { offer: { id: number; priceKes: number; available: boolean }; product: { name: string; category: string; value: string; validity: string } }[];
  const availableOffers = offers.filter(row => row.offer.available);

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!offerId) { setError("Choose a bundle offer."); return; }
    if (!date || !time) { setError("Choose a date and time."); return; }
    const scheduledFor = new Date(`${date}T${time}:00`).toISOString();
    createMutation.mutate({
      customerPhone: phone,
      customerName: customerName || undefined,
      sellerOfferId: Number(offerId),
      scheduledFor,
      notes: notes || undefined,
    });
  };

  return <SellerShell title="Job Scheduler" subtitle="Schedule a bundle sale for a customer. At the scheduled time we send them an M-Pesa payment request — the bundle is only delivered once they have paid.">
    <div className="mb-4 flex flex-wrap items-center gap-2">
      <button
        type="button"
        className="inline-flex h-10 items-center gap-2 rounded-lg bg-[#16a34a] px-4 text-sm font-semibold text-white hover:bg-[#128a3e]"
        onClick={() => setFormOpen(open => !open)}
      >
        <Plus className="size-4" /> {formOpen ? "Close form" : "Schedule Future Sale"}
      </button>
      <button
        type="button"
        className="inline-flex h-10 items-center rounded-lg border border-[#dfe6e1] bg-white px-4 text-sm font-semibold text-[#1b2a26] hover:bg-[#f3f5f4] disabled:opacity-60"
        disabled={promoteMutation.isPending}
        onClick={() => promoteMutation.mutate()}
      >
        {promoteMutation.isPending ? "Checking due sales…" : "Run due sales now"}
      </button>
      <Link href="/seller/customers" className="inline-flex h-10 items-center gap-2 rounded-lg border border-[#dfe6e1] bg-white px-4 text-sm font-semibold text-[#1b2a26] hover:bg-[#f3f5f4]">
        <UsersRound className="size-4" /> Customers
      </Link>
    </div>

    {notice ? <p className="mb-4 rounded-lg border border-[#cfe8d8] bg-[#eaf6ef] px-4 py-3 text-sm text-[#0f7a37]">{notice}</p> : null}
    {error ? <p className="mb-4 rounded-lg border border-[#f3d2cf] bg-[#fdf4f2] px-4 py-3 text-sm text-[#b34037]">{error}</p> : null}

    {formOpen ? (
      <form onSubmit={submit} className="mb-4 rounded-2xl border border-[#e7ebe8] bg-white p-5 shadow-sm">
        <h2 className="text-sm font-bold">Schedule Future Sale</h2>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <label className="block">
            <span className="text-xs font-semibold text-[#5d6f68]">Customer Phone Number *</span>
            <input
              value={phone}
              onChange={event => setPhone(event.target.value)}
              placeholder="0712345678"
              inputMode="tel"
              required
              className="mt-1 h-10 w-full rounded-lg border border-[#dfe6e1] px-3 text-sm outline-none focus:border-[#16a34a]"
            />
          </label>
          <label className="block">
            <span className="text-xs font-semibold text-[#5d6f68]">Customer Name (optional)</span>
            <input
              value={customerName}
              onChange={event => setCustomerName(event.target.value)}
              placeholder="e.g. Wanjiru"
              maxLength={120}
              className="mt-1 h-10 w-full rounded-lg border border-[#dfe6e1] px-3 text-sm outline-none focus:border-[#16a34a]"
            />
          </label>
          <label className="block sm:col-span-2">
            <span className="text-xs font-semibold text-[#5d6f68]">Select Bundle Offer *</span>
            <select
              value={offerId}
              onChange={event => setOfferId(event.target.value)}
              required
              className="mt-1 h-10 w-full rounded-lg border border-[#dfe6e1] bg-white px-3 text-sm outline-none focus:border-[#16a34a]"
            >
              <option value="">Choose a package…</option>
              {availableOffers.map(row => (
                <option key={row.offer.id} value={row.offer.id}>
                  {row.product.name} — {row.product.value} · {row.product.validity} · KES {row.offer.priceKes.toLocaleString()}
                </option>
              ))}
            </select>
            {catalogueQuery.data && availableOffers.length === 0 ? <span className="mt-1 block text-xs text-[#b34037]">No packages are available. Add one from Data plans first.</span> : null}
          </label>
          <label className="block">
            <span className="text-xs font-semibold text-[#5d6f68]">Scheduled date *</span>
            <input
              type="date"
              value={date}
              onChange={event => setDate(event.target.value)}
              required
              className="mt-1 h-10 w-full rounded-lg border border-[#dfe6e1] px-3 text-sm outline-none focus:border-[#16a34a]"
            />
          </label>
          <label className="block">
            <span className="text-xs font-semibold text-[#5d6f68]">Scheduled time *</span>
            <input
              type="time"
              value={time}
              onChange={event => setTime(event.target.value)}
              required
              className="mt-1 h-10 w-full rounded-lg border border-[#dfe6e1] px-3 text-sm outline-none focus:border-[#16a34a]"
            />
          </label>
          <label className="block sm:col-span-2">
            <span className="text-xs font-semibold text-[#5d6f68]">Notes (optional)</span>
            <textarea
              value={notes}
              onChange={event => setNotes(event.target.value)}
              placeholder="Anything to remember about this sale"
              maxLength={500}
              rows={2}
              className="mt-1 w-full rounded-lg border border-[#dfe6e1] px-3 py-2 text-sm outline-none focus:border-[#16a34a]"
            />
          </label>
        </div>
        <div className="mt-4 flex gap-2">
          <button type="submit" disabled={createMutation.isPending} className="inline-flex h-10 items-center rounded-lg bg-[#16a34a] px-4 text-sm font-semibold text-white hover:bg-[#128a3e] disabled:opacity-60">
            {createMutation.isPending ? "Scheduling…" : "Schedule Sale"}
          </button>
          <button type="button" className="inline-flex h-10 items-center rounded-lg border border-[#dfe6e1] px-4 text-sm font-semibold text-[#1b2a26] hover:bg-[#f3f5f4]" onClick={() => setFormOpen(false)}>Cancel</button>
        </div>
      </form>
    ) : null}

    <section className="overflow-hidden rounded-2xl border border-[#e7ebe8] bg-white shadow-sm">
      <div className="flex items-center gap-2 border-b border-[#eef1ef] px-5 py-3">
        {(["pending", "history"] as Tab[]).map(t => (
          <button
            key={t}
            type="button"
            onClick={() => setTab(t)}
            className={`h-9 rounded-full px-4 text-xs font-bold ${tab === t ? "bg-[#1b2a26] text-white" : "bg-[#f3f5f4] text-[#5d6f68] hover:bg-[#e7ebe8]"}`}
          >
            {t === "pending" ? "Pending Orders" : "Order History"}
          </button>
        ))}
        <span className="ml-auto text-xs text-[#8a9791]">{sales.length} sale{sales.length === 1 ? "" : "s"}</span>
      </div>

      {salesQuery.isLoading
        ? <p className="px-5 py-10 text-center text-sm text-[#8a9791]">Loading scheduled sales…</p>
        : sales.length === 0
          ? <div className="px-5 py-12 text-center">
            <CalendarClock className="mx-auto size-8 text-[#b6c2bc]" />
            <p className="mt-3 text-sm font-semibold text-[#3f544d]">{tab === "pending" ? "No pending sales" : "No sales history yet"}</p>
            <p className="mx-auto mt-1 max-w-sm text-sm text-[#8a9791]">{tab === "pending" ? "Schedule a future sale and it will appear here until it runs." : "Executed, cancelled and failed sales appear here."}</p>
          </div>
          : <ul className="divide-y divide-[#f0f3f1]">
            {sales.map(sale => (
              <li key={sale.id} className="px-5 py-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-[#1b2a26]">
                      {sale.offerName ?? "Package"} {sale.offerPriceKes !== null ? <span className="text-[#8a9791]">· KES {sale.offerPriceKes.toLocaleString()}</span> : null}
                    </p>
                    <p className="mt-1 text-xs text-[#8a9791]">
                      {sale.customerName ? `${sale.customerName} · ` : ""}{sale.customerPhone} · {format(new Date(sale.scheduledFor), "d MMM yyyy, HH:mm")}
                    </p>
                    {sale.notes ? <p className="mt-1 text-xs text-[#5d6f68]">{sale.notes}</p> : null}
                    {sale.blockedReason === "SUBSCRIPTION_REQUIRED" && sale.status === "PENDING" ? (
                      <p className="mt-2 rounded-lg bg-[#fff7df] px-3 py-2 text-xs font-semibold text-[#80651f]">
                        Blocked by subscription — this sale will run once you have an active plan or tokens. <Link href="/seller/subscription" className="underline">Buy a plan</Link>
                      </p>
                    ) : null}
                    {sale.failureReason ? <p className="mt-2 text-xs text-[#b34037]">{sale.failureReason}</p> : null}
                    {sale.executedOrderPublicId ? (
                      <Link href={`/order/status?reference=${sale.executedOrderPublicId}`} className="mt-2 inline-block text-xs font-semibold text-[#16a34a] hover:underline">
                        Track order {sale.executedOrderPublicId}
                      </Link>
                    ) : null}
                  </div>
                  <div className="flex flex-col items-end gap-2">
                    <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${saleTone[sale.status] ?? "bg-[#f3f5f4] text-[#5d6f68]"}`}>{sale.status}</span>
                    {sale.status === "PENDING" ? (
                      <button
                        type="button"
                        disabled={cancelMutation.isPending}
                        onClick={() => { if (window.confirm("Cancel this scheduled sale?")) cancelMutation.mutate({ saleId: sale.id }); }}
                        className="inline-flex h-8 items-center rounded-lg border border-[#dfe6e1] px-3 text-xs font-semibold text-[#b34037] hover:bg-[#fdf4f2] disabled:opacity-60"
                      >
                        Cancel sale
                      </button>
                    ) : null}
                  </div>
                </div>
              </li>
            ))}
          </ul>}
    </section>
    <p className="mt-4 text-xs text-[#8a9791]">
      A scheduled sale never charges the customer on its own: at the scheduled time we send an M-Pesa payment request, and the bundle is delivered only after the customer approves and pays. A sale marked “Executed” means the payment request was sent, not that the bundle was delivered.
    </p>
  </SellerShell>;
}
