import { LogIn } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SiteHeader } from "@/components/SiteHeader";
import { useDevLogin } from "@/lib/devLogin";

export function SellerAccessShell({ title, body, action, onAction, secondary }: { title: string; body: string; action: string; onAction: () => void; secondary?: { label: string; href: string } }) {
  const dev = useDevLogin();
  return <div className="min-h-screen bg-[#f6f7f6] text-[#1b2a26]">
    <SiteHeader />
    <main className="mx-auto w-full max-w-xl px-4 pb-16 pt-10 sm:px-6 sm:pt-14">
      <section className="rounded-3xl border border-[#e7ebe8] bg-white p-7 shadow-sm sm:p-9">
        <div className="grid size-12 place-items-center rounded-2xl bg-[#eaf6ef] text-[#16a34a]"><LogIn className="size-5" /></div>
        <h1 className="mt-5 text-2xl font-semibold tracking-[-0.03em] sm:text-3xl">{title}</h1>
        <p className="mt-3 text-sm leading-6 text-[#66736f]">{body}</p>
        <div className="mt-7 flex flex-wrap items-center gap-3">
          <Button type="button" onClick={onAction} className="h-11 rounded-lg bg-[#16a34a] px-5 text-sm font-semibold text-white hover:bg-[#128a3e]">{action}</Button>
          {secondary && <a href={secondary.href} className="inline-flex h-11 items-center rounded-lg border border-[#d7e3dc] bg-white px-4 text-sm font-semibold text-[#2b3f39] hover:bg-[#f6f8f7]">{secondary.label}</a>}
          {dev.available && <Button type="button" variant="outline" onClick={dev.signIn} disabled={dev.pending} className="h-11 rounded-lg">{dev.pending ? "Signing in…" : "Local dev sign in"}</Button>}
        </div>
      </section>
    </main>
  </div>;
}


export function Field({ label, value, onChange, placeholder, type = "text", hint, optional = false }: { label: string; value: string; onChange: (value: string) => void; placeholder: string; type?: string; hint?: string; optional?: boolean }) {
  return <label className="grid gap-2 text-sm font-semibold text-[#31524a]">
    {label}
    <input required={!optional} value={value} type={type} onChange={event => onChange(event.target.value)} placeholder={placeholder} className="h-11 rounded-xl border border-[#d7e3dc] px-3 font-normal outline-none focus:border-[#16a34a]" />
    {hint && <span className="text-xs font-normal text-[#8a9791]">{hint}</span>}
  </label>;
}

export function Metric({ icon, label, value }: { icon: React.ReactNode; label: string; value: string }) {
  return <div className="rounded-2xl border border-[#e7ebe8] bg-white p-4 shadow-sm">
    <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-[0.14em] text-[#7b8983]">{icon}{label}</div>
    <p className="mt-3 text-2xl font-bold text-[#128a3e]">{value}</p>
  </div>;
}
