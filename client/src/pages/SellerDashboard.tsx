import { useEffect, useRef, useState } from "react";
import { format } from "date-fns";
import { ArrowRight, Coins, CreditCard, Download, ExternalLink, Headphones, Layers, Package, Play, QrCode, ReceiptText, ShieldCheck, Smartphone, Store, UserRound, X } from "lucide-react";
import { Link } from "wouter";
import { useAuth } from "@/_core/hooks/useAuth";
import { trpc } from "@/lib/trpc";
import { SellerShell } from "@/components/SellerShell";
import { ShopLinkCard } from "@/components/ShopLinkCard";
import { Metric, SellerAccessShell } from "@/components/SellerAccessShell";
import { TRANSACTION_TIME_FILTER_LABELS, type TransactionTimeFilter } from "@shared/transactions";

const shortcuts = [
  { href: "/seller/subscription", icon: Coins, title: "Subscription", body: "Buy a daily, weekly or monthly plan, or token packs that never expire. USSD stops when both run out." },
  { href: "/seller/orders", icon: ReceiptText, title: "Orders", body: "Every order in your shop with payment and fulfilment status side by side." },
  { href: "/seller/till", icon: CreditCard, title: "Till & payments", body: "Set the M-Pesa till customers pay into." },
  { href: "/seller/plans", icon: Layers, title: "Data plans", body: "Create USSD plans with the *pn* placeholder, prices, SIM slots and auto-retry." },
  { href: "/seller/devices", icon: Smartphone, title: "Executor phones", body: "Pair the phone that dials USSD codes and watch it connect." },
  { href: "/seller/shop", icon: Store, title: "Packages", body: "Packages, plan cards and what customers see on your public shop page." },
  { href: "/seller/qr", icon: QrCode, title: "Shop QR code", body: "Print or share a QR code that opens your shop for customers." },
  { href: "/seller/mpesa-messages", icon: CreditCard, title: "M-PESA Messages", body: "Payment messages synced from your executor phone, with Rerun to re-check a payment." },
  { href: "/seller/profile", icon: UserRound, title: "Profile", body: "Your shop name, contact email, support phone and how customers reach you." },
  { href: "/seller/support", icon: Headphones, title: "Support & Help", body: "FAQs written from how Bingwa works, a setup guide that checks your shop, and WhatsApp support." },
];

const statusLabels: Record<string, string> = { draft: "Draft — not taking orders", open: "Open and accepting orders", paused: "Paused" };

export default function SellerDashboard() {
  const auth = useAuth();
  const isSeller = auth.user?.role === "seller" || auth.user?.role === "admin";
  const dashboardQuery = trpc.seller.dashboard.useQuery(undefined, { enabled: isSeller });
  const catalogueQuery = trpc.seller.catalogue.list.useQuery(undefined, { enabled: isSeller });
  const summaryQuery = trpc.seller.operations.summary.useQuery(undefined, { enabled: isSeller });
  const subscriptionQuery = trpc.seller.subscription.status.useQuery(undefined, { enabled: isSeller });
  // Phase 17 — Support & Help + Profile. The setup guide banner is
  // dismissible per browser; the paused banner is not — automation stays
  // paused until the seller explicitly resumes it.
  const profileQuery = trpc.seller.profile.get.useQuery(undefined, { enabled: isSeller });
  const setupGuideQuery = trpc.seller.profile.setupGuide.useQuery(undefined, { enabled: isSeller });
  const resumeMutation = trpc.seller.profile.setAutomationPaused.useMutation({ onSuccess: () => profileQuery.refetch() });
  const [setupBannerDismissed, setSetupBannerDismissed] = useState(() => {
    try { return localStorage.getItem("bingwa-setup-banner-dismissed") === "1"; } catch { return false; }
  });
  const dismissSetupBanner = () => {
    setSetupBannerDismissed(true);
    try { localStorage.setItem("bingwa-setup-banner-dismissed", "1"); } catch { /* private mode — banner returns next visit */ }
  };
  const [overviewTimeFilter, setOverviewTimeFilter] = useState<TransactionTimeFilter>("LAST_7_DAYS");
  // Phase 49 — Home data range (Advanced Setup) is the overview's
  // starting range; the chips below still change it for this visit.
  const settingsQuery = trpc.seller.settings.get.useQuery(undefined, { enabled: isSeller });
  const homeRangeApplied = useRef(false);
  useEffect(() => {
    if (homeRangeApplied.current || !settingsQuery.data) return;
    homeRangeApplied.current = true;
    setOverviewTimeFilter(settingsQuery.data.homeDataRange);
  }, [settingsQuery.data]);
  const overviewQuery = trpc.seller.dashboardOverview.useQuery({ timeFilter: overviewTimeFilter }, { enabled: isSeller });
  const executorQuery = trpc.seller.executor.status.useQuery(undefined, { enabled: isSeller });

  if (!auth.isAuthenticated) return <SellerAccessShell title="Sign in to your seller dashboard" body="Manage your till, USSD plans, executor phone and shop from one place." action="Sign in" onAction={() => { window.location.href = "/login"; }} secondary={{ label: "Create an account", href: "/signup" }} />;
  if (!isSeller) return <SellerAccessShell title="Seller access required" body="Complete seller onboarding before opening your dashboard." action="Open seller onboarding" onAction={() => { window.location.href = "/seller"; }} />;
  if (dashboardQuery.error) return <SellerAccessShell title="Seller access is not active" body={dashboardQuery.error.message} action="Review onboarding" onAction={() => { window.location.href = "/seller"; }} />;

  const visibleShortcuts = auth.user?.role === "admin"
    ? [{ href: "/admin", icon: ShieldCheck, title: "Admin panel", body: "Accept seller applications and manage every seller account." }, ...shortcuts]
    : shortcuts;
  const storefront = dashboardQuery.data?.storefront;
  const catalogue = catalogueQuery.data ?? [];
  const missingTill = !storefront?.tillNumber;

  return <SellerShell
    title="Overview"
    subtitle={storefront?.name ? `${storefront.name} — everything about your shop, one page per task.` : "Everything about your shop is split into pages — open a card to manage just that part."}
    actions={storefront && <a href={`/store/${storefront.slug}`} className="inline-flex items-center gap-2 rounded-full bg-[#15803d] px-5 py-3 text-sm font-bold text-white hover:bg-[#166534]"><ExternalLink className="size-4" /> View customer shop</a>}
  >
    {auth.user && !auth.user.emailVerifiedAt && auth.user.emailCodesConfigured && <VerifyEmailBanner email={auth.user.email} />}

    <section className="grid gap-4 sm:grid-cols-3">
      <Metric icon={<Package className="size-4" />} label="Packages" value={String(catalogue.length)} />
      <Metric icon={<Store className="size-4" />} label="Orders" value={String(summaryQuery.data?.orderCount ?? 0)} />
      <Metric icon={<span className="text-sm font-bold">KES</span>} label="Payment records" value={String(summaryQuery.data?.paymentCount ?? 0)} />
    </section>

    {/* Phase 17 — automation paused (Profile sign-out). Not dismissible:
        USSD jobs and Bulk SMS stay paused until the seller resumes them.
        Signing back in alone never clears this. */}
    {profileQuery.data?.storefront.automationPaused && <section className="mt-4 rounded-3xl border border-[#f0d9a8] bg-[#fffaf0] p-6 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-lg font-bold">Automation is paused</p>
          <p className="mt-1 text-sm text-[#66736f]">The executor claims no USSD jobs and sends no Bulk SMS batches. Scheduled sales stay scheduled — they do not promote while paused.</p>
        </div>
        <div className="flex items-center gap-2">
          <button type="button" disabled={resumeMutation.isPending} onClick={() => resumeMutation.mutate({ paused: false })} className="inline-flex items-center gap-2 rounded-full bg-[#087e58] px-4 py-2 text-sm font-bold text-white hover:bg-[#065f43] disabled:opacity-60"><Play className="size-4" /> Resume automation</button>
          <Link href="/seller/profile" className="inline-flex items-center gap-2 rounded-full border border-[#b9d6c4] px-4 py-2 text-sm font-bold text-[#0d6b5d] hover:bg-[#eef7f1]">Profile</Link>
        </div>
      </div>
    </section>}

    {/* Phase 17 — guided-setup banner (Support & Help). Shows the live
        step count and the first unfinished step; dismissible, and hidden
        entirely once every step is done. */}
    {!setupBannerDismissed && setupGuideQuery.data && !setupGuideQuery.data.allDone && <section className="mt-4 rounded-3xl border border-[#dfe9e2] bg-white p-6 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-lg font-bold">Finish setting up your shop</p>
          <p className="mt-1 text-sm text-[#66736f]">
            {setupGuideQuery.data.doneCount} of {setupGuideQuery.data.totalCount} steps done
            {(() => {
              const next = setupGuideQuery.data.steps.find(step => step.status !== "done");
              return next ? ` — next: ${next.title}.` : ".";
            })()}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Link href="/seller/support" className="inline-flex items-center gap-2 rounded-full bg-[#087e58] px-4 py-2 text-sm font-bold text-white hover:bg-[#065f43]">Open setup guide <ArrowRight className="size-4" /></Link>
          <button type="button" aria-label="Dismiss setup banner" onClick={dismissSetupBanner} className="grid size-9 place-items-center rounded-full text-[#7b8a85] hover:bg-[#f3f5f4]"><X className="size-4" /></button>
        </div>
      </div>
    </section>}

    {/* Phase 12 — subscription badge: active plan + expiry, token balance, or the expired/no-subscription warning. */}
    <section className={`mt-4 rounded-3xl border p-6 shadow-sm ${subscriptionQuery.data && !subscriptionQuery.data.canUseUssd ? "border-[#f0d9a8] bg-[#fffaf0]" : "border-[#dfe9e2] bg-white"}`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="flex items-center gap-2 text-xs font-bold uppercase tracking-[0.14em] text-[#0a7a52]"><Coins className="size-4" /> Subscription</p>
          <p className="mt-2 text-lg font-bold">
            {subscriptionQuery.data
              ? subscriptionQuery.data.activeSubscription
                ? `${subscriptionQuery.data.activeSubscription.planCode === "DAILY" ? "Daily" : subscriptionQuery.data.activeSubscription.planCode === "WEEKLY" ? "Weekly" : "Monthly"} plan · active until ${format(new Date(subscriptionQuery.data.activeSubscription.expiresAt), "EEE d MMM, HH:mm")}`
                : subscriptionQuery.data.tokenBalance > 0
                  ? `No active plan · ${subscriptionQuery.data.tokenBalance.toLocaleString()} USSD tokens remaining`
                  : "No active subscription — USSD is paused"
              : "Loading subscription…"}
          </p>
          <p className="mt-1 text-sm text-[#66736f]">
            {subscriptionQuery.data && !subscriptionQuery.data.canUseUssd
              ? "Quick Dial and order fulfilment are disabled until you subscribe or buy tokens."
              : subscriptionQuery.data
                ? `${subscriptionQuery.data.tokenBalance.toLocaleString()} tokens in balance.`
                : ""}
          </p>
        </div>
        <Link href="/seller/subscription" className="inline-flex items-center gap-2 rounded-full border border-[#b9d6c4] px-4 py-2 text-sm font-bold text-[#0d6b5d] hover:bg-[#eef7f1]">Buy a plan <ArrowRight className="size-4" /></Link>
      </div>
    </section>

    {/* Phase 22 — Executor app download + update notice. The download lives
        on the dashboard (where sellers work), not only on the home page.
        The latest published build comes from the server; each paired phone
        reports the version it runs on every job poll, so the card shows
        "Update available" per phone when it is behind. A phone that never
        reported (0.4.0 and older) shows "Unknown" — never guessed. */}
    <section className={`mt-4 rounded-3xl border p-6 shadow-sm ${executorQuery.data && executorQuery.data.devices.some(d => d.appVersionCode !== null && d.appVersionCode < executorQuery.data.latest.versionCode) ? "border-[#f0d9a8] bg-[#fffaf0]" : "border-[#dfe9e2] bg-white"}`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="flex items-center gap-2 text-xs font-bold uppercase tracking-[0.14em] text-[#0a7a52]"><Smartphone className="size-4" /> Executor app</p>
          <p className="mt-2 text-lg font-bold">
            {executorQuery.data
              ? executorQuery.data.devices.some(d => d.appVersionCode !== null && d.appVersionCode < executorQuery.data.latest.versionCode)
                ? `Update available — latest is v${executorQuery.data.latest.versionName}`
                : `Executor v${executorQuery.data.latest.versionName} — latest`
              : "Loading executor…"}
          </p>
          <p className="mt-1 text-sm text-[#66736f]">
            {executorQuery.data
              ? executorQuery.data.devices.length === 0
                ? "No executor phone paired yet — download the app, install it on your phone and pair it to start automation."
                : executorQuery.data.devices.map(d => d.appVersionCode === null
                  ? `${d.label}: version unknown — open the executor app so it can report its version.`
                  : d.appVersionCode < executorQuery.data.latest.versionCode
                    ? `${d.label} runs v${d.appVersionName ?? d.appVersionCode} — download the update below.`
                    : `${d.label} is up to date (v${d.appVersionName ?? d.appVersionCode}).`).join(" ")
              : ""}
          </p>
        </div>
        <a href="/api/executor/apk" download className="inline-flex items-center gap-2 rounded-full bg-[#087e58] px-4 py-2 text-sm font-bold text-white hover:bg-[#065f43]"><Download className="size-4" /> Download executor</a>
      </div>
    </section>

    {/* Phase 15 — sales overview (Bingwa Auto APK port): Success/Failed/
        Unmatched counts, airtime used, weekly chart and recent
        transactions. Bingwa earns from subscriptions and tokens; there
        is no commission or separate Billing page. */}
    <section className="mt-6 rounded-3xl border border-[#dfe9e2] bg-white p-6 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-bold">Sales overview</h2>
        <div className="flex flex-wrap gap-2">
          {(["TODAY", "YESTERDAY", "LAST_7_DAYS", "LAST_30_DAYS", "ALL_TIME"] as TransactionTimeFilter[]).map(filter => <button
            key={filter}
            type="button"
            onClick={() => setOverviewTimeFilter(filter)}
            className={`h-8 rounded-full px-3 text-xs font-semibold ${overviewTimeFilter === filter ? "bg-[#eaf6ef] text-[#15803d] ring-1 ring-[#15803d]" : "bg-white text-[#5d6f68] ring-1 ring-[#d7e3dc] hover:bg-[#f6f8f7]"}`}
          >
            {TRANSACTION_TIME_FILTER_LABELS[filter]}
          </button>)}
        </div>
      </div>

      {overviewQuery.isLoading
        ? <p className="mt-4 text-sm text-[#5f7168]">Loading sales overview…</p>
        : overviewQuery.error
          ? <p className="mt-4 text-sm text-[#b34037]">Sales overview is unavailable: {overviewQuery.error.message}</p>
          : overviewQuery.data && <>
            <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div className="rounded-2xl border border-[#e4ece6] p-4">
                <p className="text-xs font-bold uppercase tracking-[0.14em] text-[#7b8983]">Successful</p>
                <p className="mt-2 text-2xl font-bold text-[#15803d]">{overviewQuery.data.counts.successful}</p>
                <p className="mt-1 text-xs text-[#66736f]">Paid orders in this period</p>
              </div>
              <div className="rounded-2xl border border-[#e4ece6] p-4">
                <p className="text-xs font-bold uppercase tracking-[0.14em] text-[#7b8983]">Failed</p>
                <p className="mt-2 text-2xl font-bold text-[#b34037]">{overviewQuery.data.counts.failed}</p>
                <p className="mt-1 text-xs text-[#66736f]">Failed, cancelled or refunded</p>
              </div>
              <div className="rounded-2xl border border-[#e4ece6] p-4">
                <p className="text-xs font-bold uppercase tracking-[0.14em] text-[#7b8983]">Unmatched</p>
                <p className="mt-2 text-2xl font-bold">{overviewQuery.data.hasC2bShortcode ? overviewQuery.data.counts.unmatched : "—"}</p>
                <p className="mt-1 text-xs text-[#66736f]">{overviewQuery.data.hasC2bShortcode ? "Till payments with no matching order" : "Set your M-Pesa payment number on the Till page"}</p>
              </div>
              <div className="rounded-2xl border border-[#e4ece6] p-4">
                <p className="text-xs font-bold uppercase tracking-[0.14em] text-[#7b8983]">Airtime used</p>
                <p className="mt-2 text-2xl font-bold">KES {overviewQuery.data.airtimeUsedKes.toLocaleString()}</p>
                <p className="mt-1 text-xs text-[#66736f]">Value of successful orders — the airtime your SIM spent</p>
              </div>
            </div>

            <div className="mt-6">
              <div className="flex items-baseline justify-between">
                <h3 className="text-sm font-bold">Successful sales — last 7 days</h3>
                <span className="text-xs text-[#7b8983]">KES per day</span>
              </div>
              {(() => {
                const max = Math.max(1, ...overviewQuery.data.weekly.map(day => day.successfulAmountKes));
                return <div className="mt-3 flex items-end gap-2" role="img" aria-label={`Successful sales per day, highest KES ${Math.max(...overviewQuery.data.weekly.map(day => day.successfulAmountKes)).toLocaleString()}`}>
                  {overviewQuery.data.weekly.map(day => <div key={day.date} className="flex min-w-0 flex-1 flex-col items-center gap-1.5">
                    <span className="text-[10px] font-bold text-[#5d6f68]">{day.successfulAmountKes > 0 ? day.successfulAmountKes.toLocaleString() : ""}</span>
                    <div className="flex h-24 w-full items-end rounded-lg bg-[#f3f5f4]">
                      <div className="w-full rounded-lg bg-[#15803d]" style={{ height: `${Math.max(day.successfulAmountKes > 0 ? 6 : 0, (day.successfulAmountKes / max) * 100)}%` }} />
                    </div>
                    <span className="text-[10px] text-[#5f7168]">{day.label}</span>
                  </div>)}
                </div>;
              })()}
            </div>

            <div className="mt-6">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold">Recent transactions</h3>
                <Link href="/seller/orders" className="text-xs font-semibold text-[#15803d] hover:underline">View all</Link>
              </div>
              {overviewQuery.data.recentTransactions.length === 0
                ? <p className="mt-4 rounded-2xl border border-dashed border-[#bfd4c8] p-6 text-center text-sm text-[#66736f]">No orders in this period. Share your shop link to start selling.</p>
                : <ul className="mt-4 grid gap-2">{overviewQuery.data.recentTransactions.map(order => <li key={order.id} className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#e4ece6] px-4 py-3 text-sm">
                  <span className="min-w-0">
                    <span className="font-semibold">{order.customerName ?? order.phone}</span>
                    <span className="text-[#66736f]"> · {order.offerName ?? order.publicId}</span>
                  </span>
                  <span className="flex items-center gap-3">
                    <span className="font-bold">KES {order.totalKes.toLocaleString()}</span>
                    <span className="text-[#66736f]">{order.status.replaceAll("_", " ")}</span>
                  </span>
                </li>)}</ul>}
            </div>
          </>}
    </section>

    <section className="mt-6 rounded-3xl border border-[#dfe9e2] bg-white p-6 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs font-bold uppercase tracking-[0.14em] text-[#0a7a52]">Shop status</p>
          <p className="mt-2 text-lg font-bold">{storefront ? statusLabels[storefront.status] ?? storefront.status : "Loading…"}</p>
          <p className="mt-1 text-sm text-[#66736f]">{storefront?.tillNumber ? `Payments go to till ${storefront.tillNumber}` : "No till number set yet — customers cannot pay until you add one."}</p>
        </div>
        {missingTill && <Link href="/seller/till" className="inline-flex items-center gap-2 rounded-full border border-[#b9d6c4] px-4 py-2 text-sm font-bold text-[#0d6b5d] hover:bg-[#eef7f1]">Set your till <ArrowRight className="size-4" /></Link>}
      </div>
    </section>

    <div className="mt-6">
      <ShopLinkCard slug={storefront?.slug} name={storefront?.name} status={storefront?.status} compact />
    </div>

    <section className="mt-6 grid gap-4 sm:grid-cols-2">
      {visibleShortcuts.map(item => {
        const Icon = item.icon;
        return <Link key={item.href} href={item.href} className="group rounded-3xl border border-[#dfe9e2] bg-white p-6 shadow-sm transition hover:border-[#9fd3b6] hover:shadow-md">
          <div className="flex items-center justify-between">
            <span className="grid size-11 place-items-center rounded-2xl bg-[#eef7f1] text-[#087e58]"><Icon className="size-5" /></span>
            <ArrowRight className="size-4 text-[#9aa8a2] transition group-hover:translate-x-1 group-hover:text-[#087e58]" />
          </div>
          <h2 className="mt-4 text-lg font-bold">{item.title}</h2>
          <p className="mt-2 text-sm leading-6 text-[#66736f]">{item.body}</p>
        </Link>;
      })}
    </section>

  </SellerShell>;
}


/** Phase 37 — email verification banner (kit-style 6-digit code). */
function VerifyEmailBanner({ email }: { email: string | null }) {
  const utils = trpc.useUtils();
  const [code, setCode] = useState("");
  const [sentTo, setSentTo] = useState<string | null>(null);
  const requestMutation = trpc.auth.requestEmailVerification.useMutation({
    onSuccess: result => setSentTo(("sentTo" in result ? result.sentTo : email) ?? "your email"),
  });
  const verifyMutation = trpc.auth.verifyEmail.useMutation({
    onSuccess: () => utils.auth.me.invalidate(),
  });
  return (
    <section className="mb-4 rounded-3xl border border-[#bfe8ca] bg-[#f2fbf5] p-6 shadow-sm">
      <p className="text-lg font-bold">Verify your email</p>
      <p className="mt-1 text-sm text-[#66736f]">
        {sentTo
          ? `We sent a 6-digit code to ${sentTo}. Enter it here — it expires in 10 minutes.`
          : `Confirm ${email || "your email address"} is really yours. We will email you a 6-digit code.`}
      </p>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        {!sentTo && (
          <button
            type="button"
            disabled={requestMutation.isPending}
            onClick={() => requestMutation.mutate()}
            className="inline-flex items-center gap-2 rounded-full bg-[#087e58] px-4 py-2 text-sm font-bold text-white hover:bg-[#065f43] disabled:opacity-60"
          >
            {requestMutation.isPending ? "Sending code..." : "Email me a code"}
          </button>
        )}
        {sentTo && (
          <>
            <input
              value={code}
              onChange={event => setCode(event.target.value.replace(/\D/g, "").slice(0, 6))}
              inputMode="numeric"
              placeholder="123456"
              aria-label="6-digit verification code"
              className="h-11 w-36 rounded-xl border border-[#b9d6c4] bg-white px-3 text-center text-lg font-bold tracking-[0.3em] outline-none focus:border-[#087e58]"
            />
            <button
              type="button"
              disabled={code.length !== 6 || verifyMutation.isPending}
              onClick={() => verifyMutation.mutate({ code })}
              className="inline-flex items-center gap-2 rounded-full bg-[#087e58] px-4 py-2.5 text-sm font-bold text-white hover:bg-[#065f43] disabled:opacity-60"
            >
              {verifyMutation.isPending ? "Verifying..." : "Verify email"}
            </button>
            <button
              type="button"
              disabled={requestMutation.isPending}
              onClick={() => requestMutation.mutate()}
              className="inline-flex items-center gap-2 rounded-full border border-[#b9d6c4] px-4 py-2.5 text-sm font-bold text-[#0d6b5d] hover:bg-[#eef7f1] disabled:opacity-60"
            >
              Resend code
            </button>
          </>
        )}
      </div>
      {(requestMutation.error || verifyMutation.error) && (
        <p className="mt-3 text-sm text-[#b14e38]">{(requestMutation.error || verifyMutation.error)?.message}</p>
      )}
    </section>
  );
}
