import { format } from "date-fns";
import { ArrowRight, Coins, CreditCard, ExternalLink, Layers, Package, QrCode, ReceiptText, Smartphone, Store, UserRound, Wallet } from "lucide-react";
import { Link } from "wouter";
import { useAuth } from "@/_core/hooks/useAuth";
import { trpc } from "@/lib/trpc";
import { SellerShell } from "@/components/SellerShell";
import { ShopLinkCard } from "@/components/ShopLinkCard";
import { Metric, SellerAccessShell } from "@/components/SellerAccessShell";

const shortcuts = [
  { href: "/seller/subscription", icon: Coins, title: "Subscription", body: "Buy a daily, weekly or monthly plan, or token packs that never expire. USSD stops when both run out." },
  { href: "/seller/orders", icon: ReceiptText, title: "Orders", body: "Every order in your shop with payment and fulfilment status side by side." },
  { href: "/seller/billing", icon: Wallet, title: "Billing", body: "Your commission or token balance, this week's usage and every weekly statement." },
  { href: "/seller/till", icon: CreditCard, title: "Till & payments", body: "Set the M-Pesa till customers pay into and the Daraja C2B shortcode that confirms payments." },
  { href: "/seller/plans", icon: Layers, title: "Data plans", body: "Create USSD plans with the *pn* placeholder, prices, SIM slots and auto-retry." },
  { href: "/seller/devices", icon: Smartphone, title: "Executor phones", body: "Pair the phone that dials USSD codes and watch it connect." },
  { href: "/seller/shop", icon: Store, title: "Packages", body: "Packages, plan cards and what customers see on your public shop page." },
  { href: "/seller/qr", icon: QrCode, title: "Shop QR code", body: "Print or share a QR code that opens your shop for customers." },
  { href: "/seller/profile", icon: UserRound, title: "Profile", body: "Your shop name, contact email, support phone and how customers reach you." },
];

const statusLabels: Record<string, string> = { draft: "Draft — not taking orders", open: "Open and accepting orders", paused: "Paused" };

export default function SellerDashboard() {
  const auth = useAuth();
  const isSeller = auth.user?.role === "seller";
  const dashboardQuery = trpc.seller.dashboard.useQuery(undefined, { enabled: isSeller });
  const catalogueQuery = trpc.seller.catalogue.list.useQuery(undefined, { enabled: isSeller });
  const summaryQuery = trpc.seller.operations.summary.useQuery(undefined, { enabled: isSeller });
  const subscriptionQuery = trpc.seller.subscription.status.useQuery(undefined, { enabled: isSeller });

  if (!auth.isAuthenticated) return <SellerAccessShell title="Sign in to your seller dashboard" body="Manage your till, USSD plans, executor phone and shop from one place." action="Sign in" onAction={() => { window.location.href = "/login"; }} secondary={{ label: "Create an account", href: "/signup" }} />;
  if (!isSeller) return <SellerAccessShell title="Seller access required" body="Complete seller onboarding before opening your dashboard." action="Open seller onboarding" onAction={() => { window.location.href = "/seller"; }} />;
  if (dashboardQuery.error) return <SellerAccessShell title="Seller access is not active" body={dashboardQuery.error.message} action="Review onboarding" onAction={() => { window.location.href = "/seller"; }} />;

  const storefront = dashboardQuery.data?.storefront;
  const catalogue = catalogueQuery.data ?? [];
  const missingTill = !storefront?.tillNumber;

  return <SellerShell
    title="Overview"
    subtitle={storefront?.name ? `${storefront.name} — everything about your shop, one page per task.` : "Everything about your shop is split into pages — open a card to manage just that part."}
    actions={storefront && <a href={`/store/${storefront.slug}`} className="inline-flex items-center gap-2 rounded-full bg-[#16a34a] px-5 py-3 text-sm font-bold text-white hover:bg-[#128a3e]"><ExternalLink className="size-4" /> View customer shop</a>}
  >
    <section className="grid gap-4 sm:grid-cols-3">
      <Metric icon={<Package className="size-4" />} label="Packages" value={String(catalogue.length)} />
      <Metric icon={<Store className="size-4" />} label="Orders" value={String(summaryQuery.data?.orderCount ?? 0)} />
      <Metric icon={<span className="text-sm font-bold">KES</span>} label="Payment records" value={String(summaryQuery.data?.paymentCount ?? 0)} />
    </section>

    {/* Phase 12 — subscription badge: active plan + expiry, token balance, or the expired/no-subscription warning. */}
    <section className={`mt-4 rounded-3xl border p-6 shadow-sm ${subscriptionQuery.data && !subscriptionQuery.data.canUseUssd ? "border-[#f0d9a8] bg-[#fffaf0]" : "border-[#dfe9e2] bg-white"}`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="flex items-center gap-2 text-xs font-bold uppercase tracking-[0.14em] text-[#0b9563]"><Coins className="size-4" /> Subscription</p>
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

    <section className="mt-6 rounded-3xl border border-[#dfe9e2] bg-white p-6 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs font-bold uppercase tracking-[0.14em] text-[#0b9563]">Shop status</p>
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
      {shortcuts.map(item => {
        const Icon = item.icon;
        return <Link key={item.href} href={item.href} className="group rounded-3xl border border-[#dfe9e2] bg-white p-6 shadow-sm transition hover:border-[#9fd3b6] hover:shadow-md">
          <div className="flex items-center justify-between">
            <span className="grid size-11 place-items-center rounded-2xl bg-[#eef7f1] text-[#0aa468]"><Icon className="size-5" /></span>
            <ArrowRight className="size-4 text-[#9aa8a2] transition group-hover:translate-x-1 group-hover:text-[#0aa468]" />
          </div>
          <h2 className="mt-4 text-lg font-bold">{item.title}</h2>
          <p className="mt-2 text-sm leading-6 text-[#66736f]">{item.body}</p>
        </Link>;
      })}
    </section>

    <section className="mt-6 rounded-3xl border border-[#dfe9e2] bg-white p-6 shadow-sm">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-bold">Recent orders</h2>
        <span className="text-xs text-[#7b8983]">{summaryQuery.data?.orderCount ?? 0} total</span>
      </div>
      {(summaryQuery.data?.recentOrders ?? []).length === 0
        ? <p className="mt-4 rounded-2xl border border-dashed border-[#bfd4c8] p-6 text-center text-sm text-[#66736f]">No orders yet. Share your shop link to start selling.</p>
        : <ul className="mt-4 grid gap-2">{(summaryQuery.data?.recentOrders ?? []).slice(0, 5).map(order => <li key={order.id} className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#e4ece6] px-4 py-3 text-sm">
          <span className="font-semibold">{order.publicId}</span>
          <span className="text-[#66736f]">{order.status}</span>
        </li>)}</ul>}
    </section>
  </SellerShell>;
}
