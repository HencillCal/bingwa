import { useState } from "react";
import { format } from "date-fns";
import { Link } from "wouter";
import { CalendarClock, Phone, Search, UsersRound } from "lucide-react";
import { useAuth } from "@/_core/hooks/useAuth";
import { SellerShell } from "@/components/SellerShell";
import { Select } from "@/components/Select";
import { SellerAccessShell } from "@/components/SellerAccessShell";
import { trpc } from "@/lib/trpc";

type CustomerStatus = "ACTIVE" | "AUTO_OFF" | "BLACKLISTED";
type StatusFilter = "ALL" | CustomerStatus;

const statusLabels: Record<StatusFilter, string> = {
  ALL: "All",
  ACTIVE: "Active",
  AUTO_OFF: "Auto Off",
  BLACKLISTED: "Blacklisted",
};

const statusTone: Record<CustomerStatus, string> = {
  ACTIVE: "bg-[#eaf6ef] text-[#15803d]",
  AUTO_OFF: "bg-[#fff7df] text-[#80651f]",
  BLACKLISTED: "bg-[#fdf4f2] text-[#b34037]",
};

export default function SellerCustomers() {
  const auth = useAuth();
  const isSeller = auth.user?.role === "seller" || auth.user?.role === "admin";
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<StatusFilter>("ALL");
  // Phase 29 — Purchased filter: undefined shows everyone, true shows
  // buyers only, false shows rows with no purchases yet.
  const [purchased, setPurchased] = useState<boolean | undefined>(undefined);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [nameDraft, setNameDraft] = useState("");

  const customersQuery = trpc.seller.customers.list.useQuery({ search: search || undefined, status, purchased }, { enabled: isSeller });
  const utils = trpc.useUtils();

  const updateMutation = trpc.seller.customers.update.useMutation({
    onSuccess: () => { utils.seller.customers.list.invalidate(); setEditingId(null); setError(null); },
    onError: err => setError(err.message),
  });
  const backfillMutation = trpc.seller.customers.backfill.useMutation({
    onSuccess: result => {
      setNotice(`Backfilled ${result.customers} customers from your orders (${result.purchases} purchases, KES ${result.totalSpentKes.toLocaleString()} total).`);
      utils.seller.customers.list.invalidate();
    },
    onError: err => setError(err.message),
  });
  const syncMutation = trpc.seller.customers.requestContactsSync.useMutation({
    onSuccess: result => {
      setNotice(`Names refresh requested. Your executor phone will read its contacts and send them here on its next check-in (about 15 seconds). Only a missing name for a customer who has already bought is filled in — no new customers are added from the phone book. Last refreshed: ${result.lastSyncedAt ? format(new Date(result.lastSyncedAt), "d MMM yyyy, HH:mm") : "never"}.`);
      utils.seller.customers.list.invalidate();
    },
    onError: err => setError(err.message),
  });

  if (!auth.isAuthenticated) return <SellerAccessShell title="Sign in to see your customers" body="Customers built from your orders appear here once you sign in as a seller." action="Sign in" onAction={() => { window.location.href = "/login"; }} />;
  if (!isSeller) return <SellerAccessShell title="Seller access required" body="Complete seller onboarding before opening your customers." action="Open seller onboarding" onAction={() => { window.location.href = "/seller"; }} />;
  if (customersQuery.error) return <SellerAccessShell title="Customers are unavailable" body={customersQuery.error.message} action="Back to dashboard" onAction={() => { window.location.href = "/seller/dashboard"; }} />;

  const data = customersQuery.data;
  const customers = data?.customers ?? [];
  const counts = data?.counts ?? { ALL: 0, ACTIVE: 0, AUTO_OFF: 0, BLACKLISTED: 0 };
  const purchaseCounts = data?.purchaseCounts ?? { purchased: 0, neverPurchased: 0 };
  const lastSyncedAt = data?.contactsSync.lastSyncedAt ? new Date(data.contactsSync.lastSyncedAt) : null;
  const syncRequested = Boolean(data?.contactsSync.requestedAt) && !lastSyncedAt;

  const changeStatus = (customerId: number, next: CustomerStatus, current: CustomerStatus) => {
    if (next === current) return;
    if (next === "BLACKLISTED" && !window.confirm("Blacklist this customer? They will be excluded from scheduled sales and future bulk messages.")) return;
    updateMutation.mutate({ customerId, status: next });
  };

  return <SellerShell title="Customers" subtitle="Only buyers appear here — every customer number is saved automatically when they purchase a plan. Blacklisted customers are excluded from scheduled sales.">
    <div className="mb-4 flex flex-wrap items-center gap-2">
      <Link href="/seller/scheduler" className="inline-flex h-10 items-center gap-2 rounded-lg bg-[#15803d] px-4 text-sm font-semibold text-white hover:bg-[#166534]">
        <CalendarClock className="size-4" /> Schedule a sale
      </Link>
      <button
        type="button"
        className="inline-flex h-10 items-center rounded-lg border border-[#dfe6e1] bg-white px-4 text-sm font-semibold text-[#1b2a26] hover:bg-[#f3f5f4] disabled:opacity-60"
        disabled={syncMutation.isPending}
        onClick={() => syncMutation.mutate()}
        title="Ask the executor phone to send its contacts. Only a missing name for a customer who has already bought is filled in — the phone book is never imported into this list."
      >
        {syncMutation.isPending ? "Requesting refresh…" : "Refresh names from phone"}
      </button>
      <button
        type="button"
        className="inline-flex h-10 items-center rounded-lg border border-[#dfe6e1] bg-white px-4 text-sm font-semibold text-[#1b2a26] hover:bg-[#f3f5f4] disabled:opacity-60"
        disabled={backfillMutation.isPending}
        onClick={() => backfillMutation.mutate()}
      >
        {backfillMutation.isPending ? "Backfilling…" : "Backfill from orders"}
      </button>
      <span className="text-xs text-[#5f7168]">
        {lastSyncedAt ? `Contact names last refreshed ${format(lastSyncedAt, "d MMM yyyy, HH:mm")}` : syncRequested ? "Names refresh requested — waiting for your executor phone" : "Contact names never refreshed"}
      </span>
    </div>

    {notice ? <p className="mb-4 rounded-lg border border-[#cfe8d8] bg-[#eaf6ef] px-4 py-3 text-sm text-[#0f7a37]">{notice}</p> : null}
    {error ? <p className="mb-4 rounded-lg border border-[#f3d2cf] bg-[#fdf4f2] px-4 py-3 text-sm text-[#b34037]">{error}</p> : null}

    <section className="overflow-hidden rounded-2xl border border-[#e7ebe8] bg-white shadow-sm">
      <div className="flex flex-wrap items-center gap-3 border-b border-[#eef1ef] px-5 py-4">
        <div className="relative min-w-56 flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-[#5f7168]" />
          <input
            value={search}
            onChange={event => setSearch(event.target.value)}
            placeholder="Search by name or phone…"
            className="h-10 w-full rounded-lg border border-[#dfe6e1] bg-white pl-9 pr-3 text-sm outline-none focus:border-[#15803d]"
          />
        </div>
        <div className="flex flex-wrap gap-1.5">
          {(Object.keys(statusLabels) as StatusFilter[]).map(filter => (
            <button
              key={filter}
              type="button"
              onClick={() => setStatus(filter)}
              className={`h-9 rounded-full px-3 text-xs font-bold ${status === filter ? "bg-[#1b2a26] text-white" : "bg-[#f3f5f4] text-[#5d6f68] hover:bg-[#e7ebe8]"}`}
            >
              {statusLabels[filter]} ({counts[filter]})
            </button>
          ))}
        </div>
        <div className="flex flex-wrap gap-1.5">
          {([
            { key: "ALL_CUSTOMERS", label: "All customers", count: counts.ALL, value: undefined },
            { key: "PURCHASED", label: "Purchased", count: purchaseCounts.purchased, value: true },
            { key: "NO_PURCHASE", label: "No purchases yet", count: purchaseCounts.neverPurchased, value: false },
          ] as const).map(filter => (
            <button
              key={filter.key}
              type="button"
              onClick={() => setPurchased(filter.value)}
              className={`h-9 rounded-full px-3 text-xs font-bold ${purchased === filter.value ? "bg-[#15803d] text-white" : "bg-[#f3f5f4] text-[#5d6f68] hover:bg-[#e7ebe8]"}`}
            >
              {filter.label} ({filter.count})
            </button>
          ))}
        </div>
      </div>

      {customersQuery.isLoading
        ? <p className="px-5 py-10 text-center text-sm text-[#5f7168]">Loading customers…</p>
        : customers.length === 0
          ? <div className="px-5 py-12 text-center">
            <UsersRound className="mx-auto size-8 text-[#b6c2bc]" />
            <p className="mt-3 text-sm font-semibold text-[#3f544d]">No customers yet</p>
            <p className="mx-auto mt-1 max-w-sm text-sm text-[#5f7168]">Customer numbers appear here automatically when they purchase a plan.</p>
          </div>
          : <ul className="divide-y divide-[#f0f3f1]">
            {customers.map(customer => (
              <li key={customer.id} className="px-5 py-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    {editingId === customer.id ? (
                      <span className="flex flex-wrap items-center gap-2">
                        <input
                          value={nameDraft}
                          onChange={event => setNameDraft(event.target.value)}
                          placeholder="Customer name"
                          maxLength={120}
                          className="h-9 rounded-lg border border-[#dfe6e1] px-3 text-sm outline-none focus:border-[#15803d]"
                        />
                        <button type="button" className="h-9 rounded-lg bg-[#15803d] px-3 text-xs font-bold text-white disabled:opacity-60" disabled={updateMutation.isPending} onClick={() => updateMutation.mutate({ customerId: customer.id, name: nameDraft })}>Save</button>
                        <button type="button" className="h-9 rounded-lg border border-[#dfe6e1] px-3 text-xs font-bold text-[#5d6f68]" onClick={() => setEditingId(null)}>Cancel</button>
                      </span>
                    ) : (
                      <p className="text-sm font-semibold text-[#1b2a26]">
                        {customer.name ?? "Unnamed customer"}
                        <button type="button" className="ml-2 text-xs font-semibold text-[#15803d] hover:underline" onClick={() => { setEditingId(customer.id); setNameDraft(customer.name ?? ""); }}>Edit name</button>
                      </p>
                    )}
                    <p className="mt-1 font-mono text-xs text-[#5f7168]">{customer.phone}</p>
                    <p className="mt-1 text-xs text-[#5f7168]">
                      {customer.totalPurchases} purchase{customer.totalPurchases === 1 ? "" : "s"} · KES {customer.totalSpentKes.toLocaleString()} total
                      {customer.lastPurchaseAt ? ` · last ${format(new Date(customer.lastPurchaseAt), "d MMM yyyy")}` : ""}
                    </p>
                  </div>
                  <div className="flex flex-col items-end gap-2">
                    <span className="flex items-center gap-1.5">
                      {customer.totalPurchases > 0 ? <span className="rounded-full bg-[#eaf6ef] px-2 py-0.5 text-[10px] font-bold text-[#15803d]">Purchased</span> : null}
                      {/* Phase 49 — client-metrics bucket from Advanced Setup thresholds. */}
                      {customer.insight === "NEW" ? <span className="rounded-full bg-[#eef3ff] px-2 py-0.5 text-[10px] font-bold text-[#3455a8]">New client</span> : null}
                      {customer.insight === "CHURN_RISK" ? <span className="rounded-full bg-[#fff7df] px-2 py-0.5 text-[10px] font-bold text-[#80651f]">Churn risk</span> : null}
                      <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${statusTone[customer.status]}`}>{statusLabels[customer.status]}</span>
                    </span>
                    <span className="flex items-center gap-2">
                      <a href={`tel:${customer.phone}`} className="inline-flex h-8 items-center gap-1 rounded-lg border border-[#dfe6e1] px-3 text-xs font-semibold text-[#1b2a26] hover:bg-[#f3f5f4]">
                        <Phone className="size-3.5" /> Call
                      </a>
                      <Select
                        ariaLabel={`Status for ${customer.name ?? customer.phone}`}
                        value={customer.status}
                        disabled={updateMutation.isPending}
                        onChange={value => changeStatus(customer.id, value as CustomerStatus, customer.status)}
                        options={[
                          { value: "ACTIVE", label: "Active" },
                          { value: "AUTO_OFF", label: "Auto Off" },
                          { value: "BLACKLISTED", label: "Blacklisted" },
                        ]}
                        size="sm"
                        className="w-36"
                      />
                    </span>
                  </div>
                </div>
              </li>
            ))}
          </ul>}
    </section>
  </SellerShell>;
}
