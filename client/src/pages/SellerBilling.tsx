import { format } from "date-fns";
import { Coins, Percent, ReceiptText, Wallet } from "lucide-react";
import { useAuth } from "@/_core/hooks/useAuth";
import { SellerShell } from "@/components/SellerShell";
import { SellerAccessShell } from "@/components/SellerAccessShell";
import { trpc } from "@/lib/trpc";

const statusTone: Record<string, string> = {
  ISSUED: "bg-[#fff7df] text-[#80651f]",
  PAID: "bg-[#e2f3e8] text-[#0f7a37]",
  VOID: "bg-[#f3f5f4] text-[#7b8a85]",
};

const kindLabels: Record<string, string> = {
  COMMISSION: "Commission",
  TOKEN_USAGE: "Token usage",
  TOKEN_TOPUP: "Token credit",
  ADJUSTMENT: "Adjustment",
};

const shortDate = (value: string) => format(new Date(`${value}T00:00:00`), "d MMM");

export default function SellerBilling() {
  const auth = useAuth();
  const isSeller = auth.user?.role === "seller";
  const overview = trpc.seller.billing.overview.useQuery(undefined, { enabled: isSeller });
  const setMode = trpc.seller.billing.setMode.useMutation({ onSuccess: () => overview.refetch() });

  if (!auth.isAuthenticated) return <SellerAccessShell title="Sign in to see your billing" body="Your commission, token balance and weekly statements appear here once you sign in as a seller." action="Sign in" onAction={() => { window.location.href = "/login"; }} />;
  if (!isSeller) return <SellerAccessShell title="Seller access required" body="Billing is part of the seller workspace. Complete seller onboarding first." action="Open seller onboarding" onAction={() => { window.location.href = "/seller"; }} />;
  if (overview.error) return <SellerAccessShell title="Billing is unavailable" body={overview.error.message} action="Back to dashboard" onAction={() => { window.location.href = "/seller/dashboard"; }} />;

  const data = overview.data;
  const mode = data?.account.mode;
  const tokenOrderKes = data ? data.rules.tokenPriceKes * data.rules.tokensPerOrder : 0;
  const sharePercent = data ? data.rules.revenueShareBps / 100 : 0;
  const dueNow = data ? data.weekTotals.commissionKes + Math.max(0, -data.account.creditBalanceKes) : 0;
  const statements = data ? [...data.settlements].reverse() : [];

  return <SellerShell title="Billing" subtitle="Choose how Bingwa charges you, watch this week's usage and read every weekly statement. Customers pay into your own M-Pesa till — statements are invoices, not payouts.">
    {!data ? <p className="py-16 text-center text-sm text-[#8a9791]">Loading billing…</p> : <>
      <section className="grid gap-3 sm:grid-cols-2">
        <button type="button" disabled={setMode.isPending} onClick={() => setMode.mutate({ mode: "REVENUE_SHARE" })} className={`rounded-2xl border p-5 text-left transition ${mode === "REVENUE_SHARE" ? "border-[#16a34a] bg-[#f4fbf6] ring-1 ring-[#16a34a]" : "border-[#e7ebe8] bg-white hover:border-[#cfe0d6]"}`}>
          <div className="flex items-center justify-between"><span className="grid size-10 place-items-center rounded-xl bg-[#eaf6ef] text-[#128a3e]"><Percent className="size-5" /></span>{mode === "REVENUE_SHARE" && <span className="rounded-full bg-[#e2f3e8] px-2.5 py-1 text-[10px] font-bold text-[#0f7a37]">Active</span>}</div>
          <p className="mt-4 text-sm font-bold text-[#1b2a26]">{sharePercent}% of selling price</p>
          <p className="mt-1.5 text-xs leading-5 text-[#66736f]">Commission is billed on delivered orders and collected through your weekly statement.</p>
        </button>
        <button type="button" disabled={setMode.isPending} onClick={() => setMode.mutate({ mode: "TOKENS" })} className={`rounded-2xl border p-5 text-left transition ${mode === "TOKENS" ? "border-[#16a34a] bg-[#f4fbf6] ring-1 ring-[#16a34a]" : "border-[#e7ebe8] bg-white hover:border-[#cfe0d6]"}`}>
          <div className="flex items-center justify-between"><span className="grid size-10 place-items-center rounded-xl bg-[#eef4ff] text-[#31518a]"><Coins className="size-5" /></span>{mode === "TOKENS" && <span className="rounded-full bg-[#e2f3e8] px-2.5 py-1 text-[10px] font-bold text-[#0f7a37]">Active</span>}</div>
          <p className="mt-4 text-sm font-bold text-[#1b2a26]">Prepaid tokens</p>
          <p className="mt-1.5 text-xs leading-5 text-[#66736f]">KES {tokenOrderKes} is drawn from prepaid credit per delivered order. Top up via the Bingwa team.</p>
        </button>
      </section>
      {setMode.error && <p className="mt-3 text-sm text-[#b34037]">{setMode.error.message}</p>}

      <section className="mt-4 grid gap-3 sm:grid-cols-3">
        <div className="rounded-2xl border border-[#e7ebe8] bg-white p-5 shadow-sm">
          <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#a4afaa]">Token balance</p>
          <p className="mt-2 text-2xl font-semibold tracking-[-0.02em]">{`KES ${data.account.creditBalanceKes.toLocaleString()}`}</p>
          <p className="mt-1 text-xs text-[#8a9791]">{mode === "TOKENS" ? "Credit is used before anything is invoiced." : "Switch to tokens to spend prepaid credit."}</p>
        </div>
        <div className="rounded-2xl border border-[#e7ebe8] bg-white p-5 shadow-sm">
          <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#a4afaa]">This week</p>
          <p className="mt-2 text-sm font-semibold">{shortDate(data.period.periodStart)} – {shortDate(data.period.periodEnd)}</p>
          <p className="mt-1 text-xs text-[#8a9791]">{data.weekTotals.orderCount} delivered order{data.weekTotals.orderCount === 1 ? "" : "s"} · commission KES {data.weekTotals.commissionKes} · tokens KES {data.weekTotals.tokenUsageKes}</p>
        </div>
        <div className="rounded-2xl border border-[#e7ebe8] bg-white p-5 shadow-sm">
          <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#a4afaa]">Due so far</p>
          <p className="mt-2 text-2xl font-semibold tracking-[-0.02em] text-[#128a3e]">{`KES ${dueNow.toLocaleString()}`}</p>
          <p className="mt-1 text-xs text-[#8a9791]">Weekly statements are issued every Monday.</p>
        </div>
      </section>

      <section className="mt-4 overflow-hidden rounded-2xl border border-[#e7ebe8] bg-white shadow-sm">
        <div className="flex items-center justify-between border-b border-[#eef1ef] px-5 py-4">
          <h2 className="flex items-center gap-2 text-sm font-bold"><Wallet className="size-4 text-[#7b8a85]" /> Statements</h2>
          <span className="text-xs text-[#8a9791]">{statements.length} issued</span>
        </div>
        {statements.length === 0
          ? <div className="px-5 py-12 text-center"><ReceiptText className="mx-auto size-8 text-[#b6c2bc]" /><p className="mt-3 text-sm font-semibold text-[#3f544d]">No statements yet</p><p className="mx-auto mt-1 max-w-sm text-sm text-[#8a9791]">Your first weekly statement is issued after this week closes.</p></div>
          : <ul className="divide-y divide-[#f0f3f1]">
            {statements.map(statement => <li key={statement.publicId} className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
              <div className="min-w-0">
                <p className="font-mono text-xs text-[#8a9791]">{statement.publicId}</p>
                <p className="mt-1 text-sm font-semibold">{shortDate(statement.periodStart)} – {shortDate(statement.periodEnd)}</p>
                <p className="mt-1 text-xs text-[#8a9791]">Commission KES {statement.commissionKes} · token usage KES {statement.tokenUsageKes} · orders {statement.orderCount}</p>
              </div>
              <div className="flex flex-col items-end gap-1.5">
                <span className="text-sm font-bold">{statement.amountDueKes > 0 ? `KES ${statement.amountDueKes.toLocaleString()}` : "Nothing to pay"}</span>
                <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${statusTone[statement.status] ?? "bg-[#f3f5f4] text-[#5d6f68]"}`}>{statement.status}</span>
              </div>
            </li>)}
          </ul>}
      </section>

      {data.openCharges.length > 0 && <section className="mt-4 rounded-2xl border border-[#e7ebe8] bg-white p-5 shadow-sm">
        <h2 className="text-sm font-bold">Charges not yet on a statement</h2>
        <ul className="mt-3 divide-y divide-[#f0f3f1]">
          {data.openCharges.map(charge => <li key={charge.ledgerPublicId} className="flex items-center justify-between gap-3 py-2.5">
            <div><p className="font-mono text-xs text-[#8a9791]">{charge.orderPublicId}</p><p className="text-xs text-[#66736f]">{kindLabels[charge.kind] ?? charge.kind}</p></div>
            <span className="text-sm font-semibold">KES {charge.amountKes.toLocaleString()}</span>
          </li>)}
        </ul>
      </section>}
    </>}
  </SellerShell>;
}
