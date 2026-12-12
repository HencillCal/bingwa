import { format } from "date-fns";
import { CheckCircle2, Coins, Infinity as InfinityIcon, Smartphone, Timer, XCircle } from "lucide-react";
import { useEffect, useState } from "react";
import { useAuth } from "@/_core/hooks/useAuth";
import { SellerShell } from "@/components/SellerShell";
import { SellerAccessShell } from "@/components/SellerAccessShell";
import { trpc } from "@/lib/trpc";

type PlanCode = "DAILY" | "WEEKLY" | "MONTHLY" | "TOKENS_150" | "TOKENS_300" | "TOKENS_600";

const statusTone: Record<string, string> = {
  PAID: "bg-[#e2f3e8] text-[#0f7a37]",
  PENDING: "bg-[#fff7df] text-[#80651f]",
  FAILED: "bg-[#fdecea] text-[#b34037]",
  CANCELLED: "bg-[#f3f5f4] text-[#7b8a85]",
};

// Phase 28 — wallet history labels for the token ledger.
const walletKindLabel: Record<string, string> = {
  CREDIT: "Tokens bought",
  DEBIT: "Delivery",
  RESERVE: "Held for delivery",
  RELEASE: "Hold released",
  SETTLEMENT: "Delivery settled",
  ADJUSTMENT: "Adjustment",
};

export default function SellerSubscription() {
  const auth = useAuth();
  const isSeller = auth.user?.role === "seller" || auth.user?.role === "admin";
  const [phone, setPhone] = useState("");
  const [selectedPlan, setSelectedPlan] = useState<PlanCode | null>(null);
  const [pendingPurchaseId, setPendingPurchaseId] = useState<number | null>(null);
  const [buyMessage, setBuyMessage] = useState<string | null>(null);
  const [buyFailed, setBuyFailed] = useState(false);
  // Phase 29 — the phone-number field sits below the plan cards, so a
  // first tap on a plan with an empty number used to look like nothing
  // happened: the only feedback ("Enter the M-Pesa number…") rendered
  // below the fold. The buy message now also shows above the plans, and
  // a tap with no number scrolls to the field, focuses it and marks it.
  const [phoneError, setPhoneError] = useState(false);
  // Phase 28 — the idempotency key for the current buy tap, kept
  // while the M-Pesa prompt is outstanding and cleared once the
  // purchase settles. Retrying the same plan+phone after a failed
  // send reuses the key, so the server replays the original purchase
  // instead of charging twice.
  const [buyAttempt, setBuyAttempt] = useState<{ key: string; planCode: PlanCode; phone: string } | null>(null);
  const [statementLimit, setStatementLimit] = useState(20);

  const statusQuery = trpc.seller.subscription.status.useQuery(undefined, {
    enabled: isSeller,
    // While an M-Pesa prompt is outstanding, keep asking the server for
    // the verified outcome. The page never declares success from the
    // buy call alone — only a PAID purchase in this query counts.
    refetchInterval: pendingPurchaseId !== null ? 3000 : false,
  });
  const walletQuery = trpc.seller.subscription.walletStatement.useQuery({ limit: statementLimit }, { enabled: isSeller });
  const buy = trpc.seller.subscription.buy.useMutation({
    onSuccess: result => {
      // A PENDING buy starts the poll, with or without a checkout id
      // yet: a replayed buy (same idempotency key) can arrive before
      // the first call has stored the checkout id.
      if (result.status === "PENDING") {
        setBuyFailed(false);
        setPendingPurchaseId(result.purchaseId);
        setBuyMessage("M-Pesa prompt sent. Confirm it on your phone — the plan activates as soon as Safaricom confirms the payment.");
      } else {
        // A FAILED buy returns normally (the server records it); it must
        // look like a failure, not a success — the old code styled it
        // green because the purchase was never tracked as pending.
        setBuyFailed(result.status === "FAILED");
        setBuyMessage(result.message);
        setBuyAttempt(null);
      }
    },
    onError: error => {
      setBuyFailed(true);
      setBuyMessage(error.message);
      // Do not clear the attempt: the next tap retries the same
      // plan+phone with the same key, so the server replays the
      // original purchase if it was already created.
    },
  });

  const pendingPurchase = pendingPurchaseId !== null
    ? statusQuery.data?.purchases.find(purchase => purchase.id === pendingPurchaseId)
    : undefined;

  useEffect(() => {
    if (!pendingPurchase) return;
    if (pendingPurchase.status === "PAID") {
      setBuyFailed(false);
      setBuyMessage("Payment confirmed — your plan is active.");
      setPendingPurchaseId(null);
      setBuyAttempt(null);
      void statusQuery.refetch();
      void walletQuery.refetch();
    } else if (pendingPurchase.status === "FAILED" || pendingPurchase.status === "CANCELLED") {
      setBuyFailed(true);
      setBuyMessage(pendingPurchase.resultDescription ?? "The payment did not go through. Nothing was activated — try again.");
      setPendingPurchaseId(null);
      setBuyAttempt(null);
    }
  }, [pendingPurchase?.status]);

  if (!auth.isAuthenticated) return <SellerAccessShell title="Sign in to buy a subscription" body="Time plans and token packs are sold to sellers. Sign in first." action="Sign in" onAction={() => { window.location.href = "/login"; }} />;
  if (!isSeller) return <SellerAccessShell title="Seller access required" body="Subscriptions are part of the seller workspace. Complete seller onboarding first." action="Open seller onboarding" onAction={() => { window.location.href = "/seller"; }} />;
  if (statusQuery.error) return <SellerAccessShell title="Subscription is unavailable" body={statusQuery.error.message} action="Back to dashboard" onAction={() => { window.location.href = "/seller/dashboard"; }} />;

  const data = statusQuery.data;
  const plans = data?.plans ?? [];
  const timePlans = plans.filter(plan => plan.kind === "TIME");
  const tokenPlans = plans.filter(plan => plan.kind === "TOKENS");
  const active = data?.activeSubscription ?? null;

  const buyPlan = (code: PlanCode) => {
    setBuyMessage(null);
    setBuyFailed(false);
    setPhoneError(false);
    if (!phone.trim()) {
      // Phase 29 — never a silent tap: highlight the plan that was
      // tapped, say so where the seller can see it (above the plans),
      // and take them to the number field instead of leaving the
      // message below the fold.
      setSelectedPlan(code);
      setBuyFailed(true);
      setPhoneError(true);
      setBuyMessage("Enter the M-Pesa number to pay from first, e.g. 0712345678.");
      document.getElementById("subscription-phone")?.scrollIntoView({ behavior: "smooth", block: "center" });
      document.getElementById("subscription-phone")?.focus({ preventScroll: true });
      return;
    }
    setSelectedPlan(code);
    // Phase 28 — one UUID per buy tap. Retrying the same plan+phone
    // reuses the key, so the server replays the original purchase
    // instead of charging twice.
    const trimmedPhone = phone.trim();
    const idempotencyKey = buyAttempt && buyAttempt.planCode === code && buyAttempt.phone === trimmedPhone
      ? buyAttempt.key
      : crypto.randomUUID();
    setBuyAttempt({ key: idempotencyKey, planCode: code, phone: trimmedPhone });
    buy.mutate({ planCode: code, phone: trimmedPhone, idempotencyKey });
  };

  const planCard = (plan: (typeof plans)[number]) => {
    const selected = selectedPlan === plan.code;
    return <button key={plan.code} type="button" disabled={buy.isPending} onClick={() => buyPlan(plan.code as PlanCode)} className={`rounded-2xl border p-5 text-left transition ${selected ? "border-[#15803d] bg-[#f4fbf6] ring-1 ring-[#15803d]" : "border-[#e7ebe8] bg-white hover:border-[#cfe0d6]"} disabled:opacity-60`}>
      <div className="flex items-center justify-between">
        <span className="grid size-10 place-items-center rounded-xl bg-[#eaf6ef] text-[#15803d]">{plan.kind === "TIME" ? <Timer className="size-5" /> : <Coins className="size-5" />}</span>
        {(plan.badge || plan.code === "MONTHLY") && <span className="rounded-full bg-[#e2f3e8] px-2.5 py-1 text-[10px] font-bold text-[#0f7a37]">{plan.badge || "Best value"}</span>}
      </div>
      <p className="mt-4 text-lg font-bold">{plan.label}</p>
      <p className="mt-1 text-2xl font-semibold tracking-[-0.02em]">KES {plan.amountKes.toLocaleString()}</p>
      <p className="mt-1 text-xs text-[#5f7168]">
        {plan.kind === "TIME"
          ? `${plan.validityLabel} of unlimited USSD · KES ${plan.perDayKes}/day`
          : `${plan.tokensGranted} USSD executions · KES ${plan.perTokenKes}/token · ${plan.validityLabel}`}
      </p>
      <p className="mt-3 text-xs font-bold text-[#15803d]">{buy.isPending && selected ? "Sending M-Pesa prompt…" : "Tap to buy"}</p>
    </button>;
  };

  return <SellerShell title="Subscription" subtitle="Buy unlimited USSD for a day, a week or a month — or buy tokens that never expire. One token pays for one USSD execution.">
    {!data ? <p className="py-16 text-center text-sm text-[#5f7168]">Loading subscription…</p> : <>
      <section className={`rounded-3xl border p-6 shadow-sm ${data.canUseUssd ? "border-[#cfe8d8] bg-[#f4fbf6]" : "border-[#f0d9a8] bg-[#fffaf0]"}`}>
        {active
          ? <>
            <p className="text-xs font-bold uppercase tracking-[0.14em] text-[#0a7a52]">Active subscription</p>
            <p className="mt-2 text-lg font-bold">{active.planCode === "DAILY" ? "Daily plan" : active.planCode === "WEEKLY" ? "Weekly plan" : "Monthly plan"} · active until {format(new Date(active.expiresAt), "EEE d MMM yyyy, HH:mm")}</p>
            <p className="mt-1 text-sm text-[#66736f]">Unlimited USSD until then. Buying another plan extends it from the current expiry — no day is lost.</p>
          </>
          // Phase 29 — the old text said automation was paused whenever
          // there was no subscription, even with tokens in hand (the
          // seller held 150 and still read "paused"). Paused means no
          // subscription AND no tokens to spend — data.canUseUssd is
          // exactly that test, server-side. With tokens and no plan,
          // automation is running on tokens.
          : data.canUseUssd
            ? <>
              <p className="text-xs font-bold uppercase tracking-[0.14em] text-[#0a7a52]">No active subscription</p>
              <p className="mt-2 text-lg font-bold">USSD automation is running on your tokens.</p>
              <p className="mt-1 text-sm text-[#66736f]">No time plan, but each delivery uses one token from your balance. Buy a plan for unlimited USSD, or top up tokens below.</p>
            </>
            : <>
              <p className="text-xs font-bold uppercase tracking-[0.14em] text-[#8a6d1f]">No active subscription</p>
              <p className="mt-2 text-lg font-bold">USSD automation is paused until you subscribe or hold tokens.</p>
              <p className="mt-1 text-sm text-[#66736f]">Quick Dial and order fulfilment stay off while you have neither a plan nor tokens.</p>
            </>}
        <p className="mt-3 flex items-center gap-2 text-sm font-semibold"><Coins className="size-4 text-[#31518a]" /> {data.tokenBalance.toLocaleString()} USSD token{data.tokenBalance === 1 ? "" : "s"} remaining</p>
        {data.reservedTokens > 0 && <p className="mt-1 text-xs text-[#66736f]">{data.reservedTokens.toLocaleString()} token{data.reservedTokens === 1 ? "" : "s"} held for deliveries in progress · {data.availableTokens.toLocaleString()} available to spend</p>}
      </section>

      {buyMessage && <p className={`mt-6 flex items-start gap-2 rounded-xl px-4 py-3 text-sm font-semibold ${buyFailed ? "bg-[#fdecea] text-[#b34037]" : "bg-[#eaf6ef] text-[#0f7a37]"}`}>
        {buyFailed ? <XCircle className="mt-0.5 size-4 shrink-0" /> : <CheckCircle2 className="mt-0.5 size-4 shrink-0" />} {buyMessage}
      </p>}

      <section className="mt-6">
        <h2 className="text-lg font-bold">Time-Based Plans · Unlimited USSD</h2>
        <div className="mt-3 grid gap-3 sm:grid-cols-3">{timePlans.map(planCard)}</div>
      </section>

      <section className="mt-6">
        <h2 className="text-lg font-bold">Prepaid Token Packages · No Expiry</h2>
        <p className="mt-1 text-sm text-[#66736f]">1 token = 1 USSD execution. Tokens are spent only when a bundle is actually delivered; a time plan covers executions for free while it is active.</p>
        <div className="mt-3 grid gap-3 sm:grid-cols-3">{tokenPlans.map(planCard)}</div>
      </section>

      <section className="mt-6 rounded-3xl border border-[#dfe9e2] bg-white p-6 shadow-sm">
        <h2 className="text-lg font-bold">Buy with M-Pesa</h2>
        <label className="mt-4 block text-sm font-semibold" htmlFor="subscription-phone">M-Pesa number to pay from</label>
        <input id="subscription-phone" value={phone} onChange={event => { setPhone(event.target.value); if (phoneError) setPhoneError(false); }} placeholder="0712345678" inputMode="tel" aria-invalid={phoneError} className={`mt-2 w-full max-w-sm rounded-xl border px-4 py-3 text-sm outline-none focus:border-[#15803d] ${phoneError ? "border-[#b34037] bg-[#fff7f5]" : "border-[#dfe9e2]"}`} />
        <p className="mt-2 text-xs text-[#5f7168]">Tap a plan above to send the M-Pesa prompt to this number. The price is set by the server — the plan you tap is the plan you pay for.</p>
        {pendingPurchaseId !== null && <p className="mt-3 flex items-center gap-2 rounded-xl bg-[#fff7df] px-4 py-3 text-sm font-semibold text-[#80651f]"><Smartphone className="size-4" /> Waiting for M-Pesa confirmation… do not close this page.</p>}
        <ol className="mt-5 grid gap-2 text-sm text-[#66736f] sm:grid-cols-4">
          <li><span className="font-bold text-[#1b2a26]">1 · Tap Buy</span><br />Pick a plan or token pack.</li>
          <li><span className="font-bold text-[#1b2a26]">2 · Pay</span><br />You will pay using M-Pesa.</li>
          <li><span className="font-bold text-[#1b2a26]">3 · Confirm</span><br />Enter your M-Pesa PIN.</li>
          <li><span className="font-bold text-[#1b2a26]">4 · Activates instantly</span><br />Safaricom confirms and your plan starts.</li>
        </ol>
        <p className="mt-4 flex items-center gap-2 text-xs text-[#5f7168]"><InfinityIcon className="size-4" /> Bingwa earns from these subscription plans and token packs. There is no commission and no separate Billing page.</p>
      </section>

      <section className="mt-6 overflow-hidden rounded-2xl border border-[#e7ebe8] bg-white shadow-sm">
        <div className="flex items-center justify-between border-b border-[#eef1ef] px-5 py-4">
          <h2 className="text-sm font-bold">Purchase history</h2>
          <span className="text-xs text-[#5f7168]">{data.purchases.length} purchase{data.purchases.length === 1 ? "" : "s"}</span>
        </div>
        {data.purchases.length === 0
          ? <p className="px-5 py-12 text-center text-sm text-[#66736f]">No purchases yet. Your first plan or token pack will appear here.</p>
          : <ul className="divide-y divide-[#f0f3f1]">{data.purchases.map(purchase => <li key={purchase.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
            <div>
              <p className="text-sm font-semibold">{purchase.planCode === "DAILY" ? "Daily plan" : purchase.planCode === "WEEKLY" ? "Weekly plan" : purchase.planCode === "MONTHLY" ? "Monthly plan" : `${purchase.tokensGranted} tokens`}</p>
              <p className="mt-0.5 text-xs text-[#5f7168]">{format(new Date(purchase.createdAt), "d MMM yyyy, HH:mm")} · {purchase.phone}{purchase.receipt ? ` · Receipt ${purchase.receipt}` : ""}</p>
            </div>
            <div className="flex flex-col items-end gap-1.5">
              <span className="text-sm font-bold">KES {purchase.amountKes.toLocaleString()}</span>
              <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${statusTone[purchase.status] ?? "bg-[#f3f5f4] text-[#5d6f68]"}`}>{purchase.status}</span>
            </div>
          </li>)}</ul>}
      </section>

      <section className="mt-6 overflow-hidden rounded-2xl border border-[#e7ebe8] bg-white shadow-sm">
        <div className="flex items-center justify-between border-b border-[#eef1ef] px-5 py-4">
          <h2 className="text-sm font-bold">Wallet history</h2>
          <span className="text-xs text-[#5f7168]">{walletQuery.data ? `${walletQuery.data.available.toLocaleString()} available · ${walletQuery.data.reserved.toLocaleString()} held` : ""}</span>
        </div>
        {!walletQuery.data
          ? <p className="px-5 py-12 text-center text-sm text-[#66736f]">Loading wallet history…</p>
          : walletQuery.data.entries.length === 0
            ? <p className="px-5 py-12 text-center text-sm text-[#66736f]">No token movements yet. Buying tokens or spending one on a delivery will appear here.</p>
            : <>
              <ul className="divide-y divide-[#f0f3f1]">{walletQuery.data.entries.map(entry => <li key={entry.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
                <div>
                  <p className="text-sm font-semibold">{walletKindLabel[entry.kind] ?? entry.kind}{entry.referenceType === "PURCHASE" ? ` · purchase #${entry.referenceId}` : ""}</p>
                  <p className="mt-0.5 text-xs text-[#5f7168]">{format(new Date(entry.createdAt), "d MMM yyyy, HH:mm")} · Balance after {entry.balanceAfter.toLocaleString()}</p>
                </div>
                <span className={`text-sm font-bold ${entry.tokens > 0 ? "text-[#0f7a37]" : "text-[#b34037]"}`}>{entry.tokens > 0 ? "+" : ""}{entry.tokens.toLocaleString()}</span>
              </li>)}</ul>
              {walletQuery.data.hasMore && <div className="border-t border-[#eef1ef] px-5 py-3 text-center"><button type="button" onClick={() => setStatementLimit(limit => limit + 20)} className="text-sm font-bold text-[#15803d]">Show more</button></div>}
            </>}
      </section>
    </>}
  </SellerShell>;
}
