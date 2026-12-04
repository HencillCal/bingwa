import {
  ArrowRight,
  Check,
  CreditCard,
  Download,
  LayoutDashboard,
  Layers,
  QrCode,
  ShieldCheck,
  Smartphone,
  UserRoundPlus,
} from "lucide-react";
import { Link } from "wouter";
import { SiteHeader } from "@/components/SiteHeader";

const steps = [
  { icon: UserRoundPlus, title: "Create your account", body: "One form sets up your shop, your till and the number that gets order alerts.", href: "/signup", action: "Create account" },
  { icon: Layers, title: "Add your plans", body: "Each plan carries a price, a USSD code with *pn* for the customer number, and a SIM slot.", href: "/seller/plans", action: "Manage plans" },
  { icon: Smartphone, title: "Pair the executor phone", body: "The seller's phone dials the plan's USSD code once M-Pesa confirms the payment.", href: "/seller/devices", action: "Pair a phone" },
];

const shortcuts = [
  { href: "/seller/dashboard", label: "Overview", icon: LayoutDashboard },
  { href: "/seller/till", label: "Till & payments", icon: CreditCard },
  { href: "/seller/qr", label: "Shop QR code", icon: QrCode },
  { href: "/order/status", label: "Track an order", icon: ShieldCheck },
];

export default function Home() {
  return (
    <div className="min-h-screen bg-[#f6f7f6] text-[#1b2a26]">
      <SiteHeader />

      <main className="mx-auto max-w-6xl px-4 pb-16 pt-10 sm:px-6 sm:pt-14">
        <section className="grid gap-10 lg:grid-cols-[1.05fr_0.95fr] lg:items-center">
          <div>
            <p className="inline-flex items-center gap-2 rounded-full border border-[#d5e6dc] bg-white px-3 py-1.5 text-xs font-semibold text-[#128a3e]">
              <span className="size-1.5 rounded-full bg-[#16a34a]" />
              For Kenyan mobile-data sellers
            </p>
            <h1 className="mt-5 max-w-2xl text-3xl font-semibold leading-tight tracking-[-0.03em] sm:text-5xl sm:leading-[1.05]">
              Sell mobile bundles with <span className="text-[#128a3e]">clarity.</span>
            </h1>
            <p className="mt-4 max-w-xl text-sm leading-7 text-[#66736f] sm:text-base">
              Bingwa gives you a storefront customers can understand, plans priced in KES, and a phone that delivers each bundle automatically once M-Pesa confirms the payment.
            </p>
            <div className="mt-7 flex flex-wrap items-center gap-3">
              <Link href="/signup" className="inline-flex h-11 items-center gap-2 rounded-lg bg-[#16a34a] px-5 text-sm font-semibold text-white hover:bg-[#128a3e]">
                Create a seller account <ArrowRight className="size-4" />
              </Link>
              <Link href="/login" className="inline-flex h-11 items-center rounded-lg border border-[#d7e3dc] bg-white px-5 text-sm font-semibold text-[#2b3f39] hover:bg-[#f3f5f4]">
                Sign in
              </Link>
            </div>
            <div className="mt-6 flex flex-wrap gap-x-6 gap-y-2 text-xs text-[#7b8a89]">
              <span className="inline-flex items-center gap-1.5"><Check className="size-3.5 text-[#16a34a]" /> No customer account needed</span>
              <span className="inline-flex items-center gap-1.5"><Check className="size-3.5 text-[#16a34a]" /> Prices stay in KES</span>
              <span className="inline-flex items-center gap-1.5"><Check className="size-3.5 text-[#16a34a]" /> Payment and delivery shown separately</span>
            </div>
          </div>

          <div className="hidden rounded-3xl border border-[#e3ece6] bg-white p-6 shadow-[0_18px_50px_rgba(24,134,67,0.08)] lg:block">
            <p className="text-xs font-bold uppercase tracking-[0.14em] text-[#0b9563]">From payment to delivery</p>
            <ol className="mt-5 grid gap-5">
              {[
                { icon: CreditCard, title: "M-Pesa confirms", body: "The customer pays into the seller's own till." },
                { icon: Layers, title: "The plan is matched", body: "Each plan carries its USSD code and SIM slot." },
                { icon: Smartphone, title: "The phone dials it", body: "The paired executor sends the bundle and reports the receipt." },
              ].map(({ icon: Icon, title, body }, index) => <li key={title} className="relative flex gap-4">
                <div className="flex flex-col items-center">
                  <span className="grid size-10 place-items-center rounded-xl bg-[#eaf6ef] text-[#16a34a]"><Icon className="size-5" /></span>
                  {index < 2 && <span className="mt-2 w-px flex-1 bg-[#e3ece6]" />}
                </div>
                <div className="pb-1">
                  <p className="text-sm font-bold">{title}</p>
                  <p className="mt-1 text-sm leading-6 text-[#66736f]">{body}</p>
                </div>
              </li>)}
            </ol>
          </div>
        </section>

        <section className="mt-10 flex flex-col gap-4 rounded-2xl border border-[#d5e6dc] bg-[#eef7f1] p-5 sm:flex-row sm:items-center sm:justify-between sm:p-6">
          <div className="flex items-center gap-3">
            <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-[#16a34a] text-white"><Download className="size-5" /></span>
            <div>
              <p className="text-sm font-bold">Get the Bingwa app</p>
              <p className="mt-0.5 text-xs leading-5 text-[#5f7168]">Android app for the storefront — it opens this site without typing an address.</p>
            </div>
          </div>
          <a href="/api/apps/bingwa.apk" download className="inline-flex h-11 shrink-0 items-center justify-center gap-2 rounded-lg bg-[#128a3e] px-5 text-sm font-semibold text-white hover:bg-[#0d6b5d]">
            <Download className="size-4" /> Download app
          </a>
        </section>

        <section className="mt-4 flex flex-col gap-4 rounded-2xl border border-[#d5e6dc] bg-[#eef7f1] p-5 sm:flex-row sm:items-center sm:justify-between sm:p-6">
          <div className="flex items-center gap-3">
            <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-[#0d6b5d] text-white"><Download className="size-5" /></span>
            <div>
              <p className="text-sm font-bold">Get the executor app</p>
              <p className="mt-0.5 text-xs leading-5 text-[#5f7168]">Android app for the seller's phone — it dials USSD, sends Bulk SMS and runs automation for paid orders. Pair it from Executor phones after installing.</p>
            </div>
          </div>
          <a href="/api/executor/apk" download className="inline-flex h-11 shrink-0 items-center justify-center gap-2 rounded-lg bg-[#0d6b5d] px-5 text-sm font-semibold text-white hover:bg-[#0a4f46]">
            <Download className="size-4" /> Download executor
          </a>
        </section>

        <section className="mt-12">
          <p className="text-xs font-bold uppercase tracking-[0.14em] text-[#0b9563]">How it works</p>
          <h2 className="mt-2 text-xl font-semibold tracking-[-0.02em] sm:text-2xl">Three steps, one dashboard.</h2>
          <div className="mt-5 grid gap-4 md:grid-cols-3">
            {steps.map(({ icon: Icon, title, body, href, action }, index) => (
              <article key={title} className="flex flex-col rounded-2xl border border-[#e7ebe8] bg-white p-5 shadow-sm">
                <div className="flex items-center justify-between">
                  <span className="grid size-10 place-items-center rounded-xl bg-[#eaf6ef] text-[#16a34a]"><Icon className="size-5" /></span>
                  <span className="text-xs font-bold text-[#b6c4bc]">0{index + 1}</span>
                </div>
                <h3 className="mt-4 text-sm font-bold">{title}</h3>
                <p className="mt-1.5 flex-1 text-sm leading-6 text-[#66736f]">{body}</p>
                <Link href={href} className="mt-4 inline-flex items-center gap-1.5 text-xs font-semibold text-[#128a3e] hover:underline">
                  {action} <ArrowRight className="size-3.5" />
                </Link>
              </article>
            ))}
          </div>
        </section>

        <section className="mt-6 grid gap-4 md:grid-cols-[1.15fr_1fr]">
          <div className="rounded-2xl border border-[#e7ebe8] bg-white p-5 shadow-sm">
            <p className="text-xs font-bold uppercase tracking-[0.14em] text-[#0b9563]">Jump back in</p>
            <div className="mt-3 grid gap-1 sm:grid-cols-2">
              {shortcuts.map(({ href, label, icon: Icon }) => (
                <Link key={href} href={href} className="flex items-center gap-2.5 rounded-xl px-3 py-2.5 text-sm font-medium text-[#42554f] hover:bg-[#f3f5f4]">
                  <Icon className="size-[18px] text-[#7b8a85]" /> {label}
                </Link>
              ))}
            </div>
          </div>

          <div className="rounded-2xl border border-[#d5e6dc] bg-[#eef7f1] p-5">
            <div className="flex items-center gap-3">
              <span className="grid size-10 place-items-center rounded-xl bg-[#16a34a] text-white"><ShieldCheck className="size-5" /></span>
              <div>
                <p className="text-sm font-bold">Bought a bundle?</p>
                <p className="text-xs text-[#7b8a89]">Payment and delivery shown separately</p>
              </div>
            </div>
            <p className="mt-3 text-sm leading-6 text-[#4d625a]">Look up any order with the reference from checkout, or sign in to see every purchase on your account.</p>
            <div className="mt-4 flex flex-wrap gap-2">
              <Link href="/order/status" className="inline-flex h-10 items-center gap-2 rounded-lg bg-[#128a3e] px-4 text-sm font-semibold text-white hover:bg-[#0d6b5d]">
                Track an order <ArrowRight className="size-4" />
              </Link>
              <Link href="/account/orders" className="inline-flex h-10 items-center rounded-lg border border-[#c7ded1] bg-white px-4 text-sm font-semibold text-[#2b3f39] hover:bg-[#f6f8f7]">
                My orders
              </Link>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-[#e7ebe8] bg-white px-4 py-6 sm:px-6">
        <div className="mx-auto flex max-w-6xl flex-col gap-2 text-xs text-[#8a9791] sm:flex-row sm:items-center sm:justify-between">
          <p>© 2026 Bingwa Commerce. Built for independent mobile sellers.</p>
          <p>Prices in KES · M-Pesa till payments</p>
        </div>
      </footer>
    </div>
  );
}
