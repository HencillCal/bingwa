import { Fragment, useEffect, useState, type ReactNode } from "react";
import { Link, useLocation } from "wouter";
import {
  CalendarClock,
  ClipboardCheck,
  CreditCard,
  Coins,
  Headphones,
  Inbox,
  Layers,
  LayoutDashboard,
  LogIn,
  LogOut,
  Menu,
  MessageSquareText,
  QrCode,
  ReceiptText,
  ShieldCheck,
  SlidersHorizontal,
  Smartphone,
  Store,
  UserRound,
  UserRoundPlus,
  X,
} from "lucide-react";
import { useAuth } from "@/_core/hooks/useAuth";

type NavItem = { href: string; label: string; icon: typeof Store };

const sections: { label: string; items: NavItem[] }[] = [
  {
    label: "Store",
    items: [
      { href: "/", label: "Home", icon: Store },
    ],
  },
  {
    label: "Seller",
    items: [
      { href: "/seller/dashboard", label: "Overview", icon: LayoutDashboard },
      { href: "/seller/subscription", label: "Subscription", icon: Coins },
      { href: "/seller/orders", label: "Orders", icon: ReceiptText },
      { href: "/seller/customers", label: "Customers", icon: UserRoundPlus },
      { href: "/seller/scheduler", label: "Job Scheduler", icon: CalendarClock },
      { href: "/seller/bulk-sms", label: "Bulk SMS", icon: MessageSquareText },
      { href: "/seller/mpesa-messages", label: "M-PESA Messages", icon: Inbox },
      { href: "/seller/permissions", label: "Permissions", icon: ShieldCheck },
      { href: "/seller/advanced-setup", label: "Advanced Setup", icon: SlidersHorizontal },
      { href: "/seller/shop", label: "Packages", icon: Store },
      { href: "/seller/plans", label: "Data plans", icon: Layers },
      { href: "/seller/till", label: "Till & payments", icon: CreditCard },
      { href: "/seller/devices", label: "Executor phones", icon: Smartphone },
      { href: "/seller/qr", label: "QR code", icon: QrCode },
      { href: "/seller/profile", label: "Profile", icon: UserRound },
      { href: "/seller/support", label: "Support & Help", icon: Headphones },
      { href: "/seller", label: "Seller onboarding", icon: ClipboardCheck },
    ],
  },
  {
    label: "Customer",
    items: [
      { href: "/order/status", label: "Track an order", icon: ReceiptText },
      { href: "/account/orders", label: "My orders", icon: ReceiptText },
    ],
  },
];

export function SiteHeader({ trailing, drawerFooter }: { trailing?: ReactNode; drawerFooter?: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [location] = useLocation();
  const auth = useAuth();

  const signOut = async () => {
    setSigningOut(true);
    try {
      await auth.logout();
      window.location.href = "/login";
    } catch {
      setSigningOut(false);
    }
  };

  useEffect(() => setOpen(false), [location]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  const visibleSections = auth.user?.role === "admin"
    ? [sections[0], { label: "Admin", items: [{ href: "/admin", label: "Admin panel", icon: ShieldCheck }] }, ...sections.slice(1)]
    : sections;

  const isActive = (href: string) => href === "/" || href === "/seller" || href === "/seller/dashboard"
    ? location === href
    : location === href || location.startsWith(`${href}/`);

  return <>
    <header className="sticky top-0 z-30 border-b border-[#e7ebe8] bg-white">
        <div className="flex h-14 w-full items-center justify-between gap-2 px-4 sm:px-6">
        <button type="button" aria-label="Open menu" aria-expanded={open} onClick={() => setOpen(true)} className="grid size-10 place-items-center rounded-xl text-[#3f544d] hover:bg-[#f1f4f2]">
          <Menu className="size-5" />
        </button>
        <Link href="/" className="text-lg font-bold tracking-[-0.01em] text-[#1b2a26]">Bingwa Store</Link>
        <div className="flex items-center gap-2">
          {trailing}
          {/* Phase 17 — the header help button opens Support & Help (FAQ,
              setup guide, WhatsApp) instead of seller onboarding. */}
          <Link href="/seller/support" aria-label="Support and help" title="Support & Help" className="inline-flex h-10 items-center gap-1.5 rounded-full bg-[#15803d] px-3.5 text-sm font-bold text-white shadow-sm transition hover:bg-[#166534] sm:px-4">
            <Headphones className="size-4" />
            Support
          </Link>
        </div>
      </div>
    </header>

    <button type="button" tabIndex={open ? 0 : -1} aria-label="Close menu" onClick={() => setOpen(false)} className={`fixed inset-0 z-40 bg-black/30 transition-opacity duration-200 ${open ? "opacity-100" : "pointer-events-none opacity-0"}`} />

    <aside aria-label="Site navigation" aria-hidden={!open} inert={!open} className={`fixed inset-y-0 left-0 z-50 flex w-[290px] max-w-[85vw] flex-col bg-white shadow-[0_0_48px_rgba(15,23,18,0.18)] transition-transform duration-200 ${open ? "translate-x-0" : "-translate-x-full"}`}>
      <div className="flex items-start justify-between gap-3 border-b border-[#eef1ef] px-5 py-4">
        <div className="min-w-0">
          <p className="truncate text-sm font-bold text-[#1b2a26]">Bingwa Store</p>
          <p className="mt-0.5 truncate text-[11px] text-[#5f7168]">Commerce for mobile sellers</p>
        </div>
        <button type="button" onClick={() => setOpen(false)} aria-label="Close menu" className="grid size-8 shrink-0 place-items-center rounded-lg text-[#7b8a85] hover:bg-[#f3f5f4]">
          <X className="size-4" />
        </button>
      </div>

      {!auth.isAuthenticated && <div className="grid gap-1 border-b border-[#eef1ef] px-3 py-3">
        <Link href="/login" className="flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold text-[#15803d] hover:bg-[#eaf6ef]">
          <LogIn className="size-[18px]" /> Sign in
        </Link>
        <Link href="/signup" className="flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium text-[#42554f] hover:bg-[#f3f5f4]">
          <UserRoundPlus className="size-[18px] text-[#7b8a85]" /> Create a seller account
        </Link>
      </div>}

      <div className="flex-1 overflow-y-auto px-3 py-4">
        {visibleSections.map((section, index) => <Fragment key={section.label}>
          <p className={`px-3 pb-2 text-[10px] font-bold uppercase tracking-[0.16em] text-[#5f7168] ${index === 0 ? "" : "pt-5"}`}>{section.label}</p>
          <nav className="grid gap-0.5">
            {section.items.map(item => {
              const Icon = item.icon;
              const active = isActive(item.href);
              return <Link key={item.href} href={item.href} className={`flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition ${active ? "bg-[#eaf6ef] text-[#15803d]" : "text-[#42554f] hover:bg-[#f3f5f4]"}`} aria-current={active ? "page" : undefined}>
                <Icon className={`size-[18px] ${active ? "text-[#15803d]" : "text-[#7b8a85]"}`} /> {item.label}
              </Link>;
            })}
          </nav>
        </Fragment>)}
      </div>

      {(drawerFooter || auth.isAuthenticated) && <div className="border-t border-[#eef1ef] px-3 py-3">
        {drawerFooter}
        {auth.isAuthenticated && <button type="button" onClick={signOut} disabled={signingOut} className="mt-0.5 flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm font-medium text-[#b34037] hover:bg-[#fdf4f2] disabled:opacity-60">
          <LogOut className="size-[18px]" /> {signingOut ? "Signing out…" : "Sign out"}
        </button>}
      </div>}
    </aside>
  </>;
}
