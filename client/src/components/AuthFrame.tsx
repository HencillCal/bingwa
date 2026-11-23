import { Check } from "lucide-react";
import { SiteHeader } from "@/components/SiteHeader";

/**
 * Shared shell for account pages: the same full-width header as every other page,
 * one intro column beside one card so the form never floats in a sea of margin.
 */
export function AuthLayout({ title, subtitle, points, children, footer }: { title: string; subtitle?: string; points?: string[]; children: React.ReactNode; footer?: React.ReactNode }) {
  const list = points ?? ["Prices always in KES", "Payment and delivery shown separately", "Built for Kenyan mobile-data sellers"];
  return <div className="min-h-screen bg-[#f6f7f6] text-[#1b2a26]">
    <SiteHeader />
    <main className="mx-auto grid w-full max-w-5xl gap-8 px-4 pb-16 pt-8 sm:px-6 sm:pt-12 lg:grid-cols-[0.85fr_1fr] lg:items-start lg:gap-14 lg:pt-14">
      <div className="text-center lg:sticky lg:top-24 lg:text-left">
        <img src="/brand/icon-192.png" alt="" width={56} height={56} className="mx-auto size-14 rounded-2xl shadow-[0_8px_24px_rgba(24,134,67,0.25)] lg:mx-0" />
        <h1 className="mt-5 text-2xl font-semibold tracking-[-0.03em] sm:text-3xl">{title}</h1>
        {subtitle && <p className="mx-auto mt-2 max-w-sm text-sm leading-6 text-[#66736f] lg:mx-0">{subtitle}</p>}
        <ul className="mt-6 hidden gap-2 text-left text-xs text-[#7b8a89] lg:grid">
          {list.map(point => <li key={point} className="flex items-center gap-2">
            <Check className="size-3.5 shrink-0 text-[#16a34a]" /> {point}
          </li>)}
        </ul>
      </div>
      <div>
        {children}
        {footer && <div className="mt-6 text-center text-sm text-[#8a9791]">{footer}</div>}
      </div>
    </main>
  </div>;
}

export function AuthCard({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return <section className={`rounded-2xl border border-[#e2e6e3] bg-white p-6 shadow-[0_10px_30px_rgba(24,134,67,0.06)] sm:p-8 ${className}`}>{children}</section>;
}

export const inputClass = "h-12 w-full rounded-xl border border-[#e2e6e3] bg-white px-4 text-sm text-[#1b2a26] placeholder:text-[#a4afaa] outline-none transition focus:border-[#16a34a] focus:ring-2 focus:ring-[#16a34a]/15 disabled:bg-[#f6f7f6] disabled:text-[#8b9892]";

export const primaryButtonClass = "h-12 w-full rounded-xl bg-[#16a34a] text-sm font-semibold text-white shadow-sm transition hover:bg-[#128a3e] disabled:opacity-60";

export const secondaryButtonClass = "h-12 w-full rounded-xl border border-[#e2e6e3] bg-white text-sm font-semibold text-[#2b3f39] transition hover:bg-[#f6f8f7]";

export function FieldShell({ label, hint, error, className = "", children }: { label: string; hint?: React.ReactNode; error?: string; className?: string; children: React.ReactNode }) {
  return <label className={`grid content-start gap-2 ${className}`}>
    <span className="text-sm font-medium text-[#3f544d]">{label}</span>
    {children}
    {error ? <span className="text-xs font-medium text-[#c2413b]">{error}</span> : hint ? <span className="text-xs leading-5 text-[#98a4a0]">{hint}</span> : null}
  </label>;
}

export function SectionDivider({ label, className = "" }: { label: string; className?: string }) {
  return <div className={`flex items-center gap-3 ${className}`}>
    <span className="text-xs font-bold uppercase tracking-[0.12em] text-[#8b9892]">{label}</span>
    <span className="h-px flex-1 bg-[#edf0ee]" />
  </div>;
}

export function StepHeader() {
  return <div className="flex items-center gap-3">
    <span className="grid size-8 shrink-0 place-items-center rounded-full bg-[#16a34a] text-xs font-bold text-white">1</span>
    <span className="text-sm font-semibold text-[#2b3f39]">Account details</span>
    <span className="h-px min-w-4 flex-1 bg-[#e8ecea]" />
    <span className="grid size-8 shrink-0 place-items-center rounded-full bg-[#eef1ef] text-xs font-bold text-[#9aa6a1]">2</span>
    <span className="text-sm font-semibold text-[#9aa6a1]">Verify email</span>
  </div>;
}
