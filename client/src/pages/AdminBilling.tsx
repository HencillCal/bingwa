import { useState, type ReactNode } from "react";
import { format } from "date-fns";
import { AlertTriangle, Check, Coins, LogIn, RotateCcw, ShieldCheck, Wallet } from "lucide-react";
import { startGoogleLogin, googleConfigured } from "@/const";
import { useAuth } from "@/_core/hooks/useAuth";
import { trpc } from "@/lib/trpc";
import { SiteHeader } from "@/components/SiteHeader";
import { BackButton } from "@/components/BackButton";
import { Button } from "@/components/ui/button";

const statusTone: Record<string, string> = {
  ISSUED: "bg-[#fff7df] text-[#80651f]",
  PAID: "bg-[#e2f3e8] text-[#0f7a37]",
  VOID: "bg-[#f3f5f4] text-[#7b8a85]",
};

function Shell({ children }: { children: ReactNode }) {
  return <div className="min-h-screen bg-[#f6f7f6] text-[#1b2a26]"><SiteHeader /><main className="mx-auto max-w-6xl px-4 py-8 sm:px-6 sm:py-10"><div className="mb-4"><BackButton fallback="/" /></div>{children}</main></div>;
}

export default function AdminBilling() {
  const auth = useAuth();
  const isAdmin = auth.user?.role === "admin";
  const overview = trpc.admin.billing.overview.useQuery(undefined, { enabled: isAdmin });
  const closeWeek = trpc.admin.billing.closeWeek.useMutation({ onSuccess: () => overview.refetch() });
  const markPaid = trpc.admin.billing.markPaid.useMutation({ onSuccess: () => overview.refetch() });
  const topUp = trpc.admin.billing.topUp.useMutation({ onSuccess: () => { setTopUps({}); overview.refetch(); } });
  const reverse = trpc.admin.billing.reverseCharge.useMutation({ onSuccess: () => { setReversal({ order: "", reason: "" }); overview.refetch(); } });
  const [topUps, setTopUps] = useState<Record<number, { amount: string; reference: string }>>({});
  const [reversal, setReversal] = useState({ order: "", reason: "" });

  if (!auth.isAuthenticated) return <Shell><div className="mx-auto max-w-2xl rounded-3xl border border-[#d9e5df] bg-white p-8 shadow-sm"><LogIn className="size-6 text-[#128a3e]" /><h1 className="mt-5 text-3xl font-semibold">Admin sign-in required</h1><p className="mt-3 text-sm leading-6 text-[#66736f]">Billing controls are protected by the server-side admin role.</p>{googleConfigured() ? <Button type="button" onClick={() => startGoogleLogin()} className="mt-7 rounded-full bg-[#16a34a] text-white hover:bg-[#128a3e]">Continue with Google</Button> : <p className="mt-7 text-sm text-[#66736f]">Google sign-in is not set up yet — sign in with email on the <a className="font-semibold text-[#128a3e] hover:underline" href="/login">login page</a>.</p>}</div></Shell>;
  if (!isAdmin) return <Shell><div className="mx-auto max-w-2xl rounded-3xl border border-[#e3c7bf] bg-[#fff7f4] p-8"><ShieldCheck className="size-6 text-[#9b503d]" /><h1 className="mt-5 text-3xl font-semibold">Admin access required</h1><p className="mt-3 text-sm leading-6 text-[#9b503d]">Your account is not authorized to manage settlements.</p></div></Shell>;

  const data = overview.data;
  const actionError = closeWeek.error ?? markPaid.error ?? topUp.error ?? reverse.error;
  const actionMessage = closeWeek.data ? `Closed week for storefront ${closeWeek.data.settlement.storefrontId}: KES ${closeWeek.data.settlement.amountDueKes} due.` : null;

  return <Shell>
    <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
      <div>
        <div className="inline-flex items-center gap-2 rounded-full bg-[#eef4ef] px-3 py-1.5 text-xs font-bold text-[#31524a]"><ShieldCheck className="size-3.5 text-[#16a34a]" /> Super-admin accounting</div>
        <h1 className="mt-3 text-4xl font-semibold tracking-[-0.04em]">Billing &amp; settlements</h1>
        <p className="mt-2 max-w-2xl text-sm leading-6 text-[#66736f]">Close weekly statements, record token top-ups collected through your till, mark statements paid and reverse charges. Every action is audited.</p>
      </div>
      <a href="/admin/sellers" className="text-sm font-semibold text-[#16a34a] hover:underline">Seller applications</a>
    </div>

    {overview.error && <p className="mt-6 rounded-2xl border border-[#e3c7bf] bg-[#fff7f4] p-4 text-sm text-[#9b503d]">{overview.error.message}</p>}
    {actionError && <p className="mt-6 rounded-2xl border border-[#e3c7bf] bg-[#fff7f4] p-4 text-sm text-[#9b503d]">{actionError.message}</p>}
    {actionMessage && <p className="mt-6 rounded-2xl border border-[#cfe6d8] bg-[#f4fbf6] p-4 text-sm text-[#0f7a37]">{actionMessage}</p>}

    {data && data.reconciliation.length > 0 && <section className="mt-6 rounded-2xl border border-[#f0d9c9] bg-[#fffaf4] p-5">
      <h2 className="flex items-center gap-2 text-sm font-bold text-[#8a5a1f]"><AlertTriangle className="size-4" /> Reconciliation mismatches ({data.reconciliation.length})</h2>
      <ul className="mt-3 space-y-2 text-xs text-[#8a5a1f]">
        {data.reconciliation.map((mismatch, index) => <li key={`${mismatch.code}-${index}`}><strong>{mismatch.code}</strong> · {mismatch.reference} · {mismatch.detail}</li>)}
      </ul>
    </section>}

    {data && <section className="mt-6 overflow-hidden rounded-2xl border border-[#e7ebe8] bg-white shadow-sm">
      <div className="flex items-center justify-between border-b border-[#eef1ef] px-5 py-4">
        <h2 className="flex items-center gap-2 text-sm font-bold"><Coins className="size-4 text-[#7b8a85]" /> Seller billing accounts</h2>
        <span className="text-xs text-[#8a9791]">5% share or prepaid tokens</span>
      </div>
      {data.accounts.length === 0
        ? <p className="px-5 py-10 text-center text-sm text-[#8a9791]">No billing accounts yet — they are created when a seller's first order is delivered or when a week is closed.</p>
        : <ul className="divide-y divide-[#f0f3f1]">
          {data.accounts.map(account => {
            const draft = topUps[account.storefrontId] ?? { amount: "", reference: "" };
            return <li key={account.storefrontId} className="px-5 py-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="text-sm font-semibold">{account.storefront?.name ?? `Storefront ${account.storefrontId}`}</p>
                  <p className="text-xs text-[#8a9791]">/{account.storefront?.slug ?? account.storefrontId} · {account.mode.replaceAll("_", " ")} · balance KES {account.creditBalanceKes}</p>
                </div>
                <Button type="button" disabled={closeWeek.isPending} onClick={() => closeWeek.mutate({ storefrontId: account.storefrontId })} className="h-9 rounded-lg bg-[#16a34a] px-3 text-xs text-white hover:bg-[#128a3e]"><Wallet className="size-3.5" /> Close week</Button>
              </div>
              <form className="mt-3 flex flex-wrap items-center gap-2" onSubmit={event => {
                event.preventDefault();
                const amountKes = Number(draft.amount);
                if (!Number.isInteger(amountKes) || amountKes < 1 || draft.reference.trim().length < 4) return;
                topUp.mutate({ storefrontId: account.storefrontId, amountKes, reference: draft.reference.trim() });
              }}>
                <input inputMode="numeric" placeholder="Amount KES" value={draft.amount} onChange={event => setTopUps({ ...topUps, [account.storefrontId]: { ...draft, amount: event.target.value } })} className="h-9 w-28 rounded-lg border border-[#dfe7e2] px-2.5 text-xs" />
                <input placeholder="M-Pesa receipt" value={draft.reference} onChange={event => setTopUps({ ...topUps, [account.storefrontId]: { ...draft, reference: event.target.value } })} className="h-9 w-48 rounded-lg border border-[#dfe7e2] px-2.5 text-xs" />
                <Button type="submit" variant="outline" disabled={topUp.isPending} className="h-9 rounded-lg border-[#d7e3dc] px-3 text-xs">Record top-up</Button>
              </form>
            </li>;
          })}
        </ul>}
    </section>}

    {data && <section className="mt-6 overflow-hidden rounded-2xl border border-[#e7ebe8] bg-white shadow-sm">
      <div className="flex items-center justify-between border-b border-[#eef1ef] px-5 py-4">
        <h2 className="text-sm font-bold">Weekly statements</h2>
        <span className="text-xs text-[#8a9791]">{data.settlements.length} issued</span>
      </div>
      {data.settlements.length === 0
        ? <p className="px-5 py-10 text-center text-sm text-[#8a9791]">No statements have been closed yet.</p>
        : <ul className="divide-y divide-[#f0f3f1]">
          {data.settlements.map(statement => <li key={statement.publicId} className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
            <div className="min-w-0">
              <p className="font-mono text-xs text-[#8a9791]">{statement.publicId}</p>
              <p className="mt-1 text-sm font-semibold">{statement.storefront?.name ?? `Storefront ${statement.storefrontId}`} · {statement.periodStart} → {statement.periodEnd}</p>
              <p className="mt-1 text-xs text-[#8a9791]">Commission {statement.commissionKes} · tokens {statement.tokenUsageKes} · credit {statement.tokenCreditKes} · orders {statement.orderCount}</p>
            </div>
            <div className="flex items-center gap-3">
              <span className="text-sm font-bold">{statement.amountDueKes > 0 ? `KES ${statement.amountDueKes.toLocaleString()}` : "Nothing to pay"}</span>
              <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${statusTone[statement.status] ?? ""}`}>{statement.status}</span>
              {statement.status === "ISSUED" && <Button type="button" disabled={markPaid.isPending} onClick={() => markPaid.mutate({ settlementPublicId: statement.publicId })} className="h-8 rounded-lg bg-[#16a34a] px-2.5 text-xs text-white hover:bg-[#128a3e]"><Check className="size-3.5" /> Mark paid</Button>}
              <span className="text-[10px] text-[#a4afaa]">issued {format(new Date(statement.issuedAt), "d MMM HH:mm")}</span>
            </div>
          </li>)}
        </ul>}
    </section>}

    <section className="mt-6 rounded-2xl border border-[#e7ebe8] bg-white p-5 shadow-sm">
      <h2 className="flex items-center gap-2 text-sm font-bold"><RotateCcw className="size-4 text-[#7b8a85]" /> Reverse an order charge</h2>
      <p className="mt-1 text-xs text-[#8a9791]">Admin-only and audited. Reversals are refused once the commission is on an issued statement.</p>
      <form className="mt-3 flex flex-wrap items-center gap-2" onSubmit={event => {
        event.preventDefault();
        if (reversal.order.trim().length < 4 || reversal.reason.trim().length < 4) return;
        reverse.mutate({ orderPublicId: reversal.order.trim(), reason: reversal.reason.trim() });
      }}>
        <input placeholder="Order reference (BG-…)" value={reversal.order} onChange={event => setReversal({ ...reversal, order: event.target.value })} className="h-9 w-52 rounded-lg border border-[#dfe7e2] px-2.5 text-xs" />
        <input placeholder="Reason" value={reversal.reason} onChange={event => setReversal({ ...reversal, reason: event.target.value })} className="h-9 w-64 rounded-lg border border-[#dfe7e2] px-2.5 text-xs" />
        <Button type="submit" variant="outline" disabled={reverse.isPending} className="h-9 rounded-lg border-[#d7e3dc] px-3 text-xs">Reverse charge</Button>
      </form>
    </section>
  </Shell>;
}
