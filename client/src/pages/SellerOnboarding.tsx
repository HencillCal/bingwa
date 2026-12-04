import { useState } from "react";
import { ArrowRight, CheckCircle2, Clock3, ShieldAlert, Store, UserRoundPlus } from "lucide-react";
import { startGoogleLogin, googleConfigured } from "@/const";
import { useAuth } from "@/_core/hooks/useAuth";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { BackButton } from "@/components/BackButton";
import { SiteHeader } from "@/components/SiteHeader";
import { AuthCard, AuthLayout, primaryButtonClass, secondaryButtonClass } from "@/components/AuthFrame";

const statusCopy = {
  pending: { label: "Awaiting review", icon: Clock3, tone: "bg-[#fff7df] text-[#80651f]", body: "An admin will review your store details before seller access is activated." },
  approved: { label: "Approved", icon: CheckCircle2, tone: "bg-[#eaf6ef] text-[#128a3e]", body: "Your seller application is approved. Seller tools can now be enabled for your active storefront membership." },
  rejected: { label: "Needs changes", icon: ShieldAlert, tone: "bg-[#fff1ed] text-[#9b503d]", body: "This application was not approved. Review the details and submit a new application when ready." },
  suspended: { label: "Suspended", icon: ShieldAlert, tone: "bg-[#fff1ed] text-[#9b503d]", body: "Seller access is currently suspended. Contact an administrator before trying to operate the store." },
} as const;

const inputClass = "h-12 w-full rounded-xl border border-[#e2e6e3] bg-white px-4 text-sm text-[#1b2a26] placeholder:text-[#a4afaa] outline-none focus:border-[#16a34a] focus:ring-2 focus:ring-[#16a34a]/15";

function SignedOutGate() {
  return <AuthLayout title="Sign in to apply as a seller" subtitle="Seller applications stay tied to a signed-in account so approvals and storefront access can be reviewed.">
    <AuthCard>
      <div className="grid gap-3">
        <button type="button" onClick={() => { window.location.href = "/login"; }} className={`${primaryButtonClass} inline-flex items-center justify-center gap-2`}>
          Sign in <ArrowRight className="size-4" />
        </button>
        <button type="button" onClick={() => { window.location.href = "/signup"; }} className={`${secondaryButtonClass} inline-flex items-center justify-center gap-2`}>
          <UserRoundPlus className="size-4" /> Create a seller account
        </button>
        {googleConfigured() && <button type="button" onClick={() => startGoogleLogin()} className="h-10 text-sm font-medium text-[#66736f] hover:text-[#3f544d]">
          Or continue with Google
        </button>}
      </div>
    </AuthCard>
  </AuthLayout>;
}

export default function SellerOnboarding() {
  const auth = useAuth();
  const applicationQuery = trpc.seller.myApplication.useQuery(undefined, { enabled: auth.isAuthenticated });
  const applyMutation = trpc.seller.submitApplication.useMutation({ onSuccess: () => applicationQuery.refetch() });
  const [storeName, setStoreName] = useState("");
  const [requestedSlug, setRequestedSlug] = useState("");
  const [supportPhone, setSupportPhone] = useState("");
  const [notes, setNotes] = useState("");

  if (!auth.isAuthenticated) return <SignedOutGate />;

  const application = applicationQuery.data;
  const status = application ? statusCopy[application.status] : null;
  const StatusIcon = status?.icon;

  return <div className="min-h-screen bg-[#f6f7f6] text-[#1b2a26]">
    <SiteHeader />
    <main className="mx-auto max-w-5xl px-4 py-10 sm:px-6 sm:py-14">
      <div className="mb-4"><BackButton fallback="/" /></div>
      <div className="max-w-2xl">
        <p className="text-xs font-bold uppercase tracking-[0.14em] text-[#0b9563]">Seller onboarding</p>
        <h1 className="mt-3 text-3xl font-semibold tracking-[-0.03em] sm:text-4xl">Turn your mobile bundles into a storefront.</h1>
        <p className="mt-4 text-sm leading-7 text-[#66736f]">Applications are reviewed before seller access is activated. Your requested store details are kept separate from the platform catalogue.</p>
      </div>

      {application && status && StatusIcon
        ? <section className="mt-10 rounded-3xl border border-[#e7ebe8] bg-white p-7 shadow-sm sm:p-9">
          <div className="flex flex-col justify-between gap-5 sm:flex-row sm:items-start">
            <div>
              <div className={`inline-flex items-center gap-2 rounded-full px-3 py-1.5 text-xs font-bold ${status.tone}`}><StatusIcon className="size-3.5" /> {status.label}</div>
              <h2 className="mt-5 text-2xl font-semibold">{application.storeName}</h2>
              <p className="mt-2 font-mono text-sm text-[#7b8a89]">/{application.requestedSlug} · {application.supportPhone}</p>
            </div>
            <Store className="size-8 text-[#b6c4bc]" />
          </div>
          <p className="mt-6 max-w-2xl text-sm leading-6 text-[#66736f]">{status.body}</p>
          {application.status === "approved" && <div className="mt-7 rounded-2xl bg-[#f2f8f3] p-4 text-sm text-[#31524a]">Your storefront membership is approved. <a href="/seller/dashboard" className="font-bold underline underline-offset-4">Open your seller dashboard</a> to manage storefront settings and packages.</div>}
        </section>
        : <section className="mt-10 rounded-3xl border border-[#e7ebe8] bg-white p-7 shadow-sm sm:p-9">
          <h2 className="text-2xl font-semibold">Tell us about your store</h2>
          <p className="mt-2 text-sm text-[#66736f]">Use a clear public name and a simple lowercase slug. Kenyan mobile numbers are normalized before storage.</p>
          <form className="mt-7 grid gap-5 sm:grid-cols-2" onSubmit={event => { event.preventDefault(); applyMutation.mutate({ storeName, requestedSlug, supportPhone, notes }); }}>
            <label className="grid gap-2 text-sm font-semibold text-[#3f544d]">Store name
              <input required value={storeName} onChange={event => setStoreName(event.target.value)} className={inputClass} placeholder="Mwangaza Data" />
            </label>
            <label className="grid gap-2 text-sm font-semibold text-[#3f544d]">Store slug
              <input required pattern="[a-z0-9]+(?:-[a-z0-9]+)*" value={requestedSlug} onChange={event => setRequestedSlug(event.target.value.toLowerCase())} className={inputClass} placeholder="mwangaza-data" />
            </label>
            <label className="grid gap-2 text-sm font-semibold text-[#3f544d] sm:col-span-2">Support phone
              <input required value={supportPhone} onChange={event => setSupportPhone(event.target.value)} className={inputClass} placeholder="0712 345 678" />
            </label>
            <label className="grid gap-2 text-sm font-semibold text-[#3f544d] sm:col-span-2">Notes for the reviewer
              <textarea value={notes} onChange={event => setNotes(event.target.value)} className="min-h-24 rounded-xl border border-[#e2e6e3] bg-white p-4 text-sm outline-none placeholder:text-[#a4afaa] focus:border-[#16a34a] focus:ring-2 focus:ring-[#16a34a]/15" placeholder="What products do you plan to sell?" />
            </label>
            {applyMutation.error && <p className="text-sm text-[#b34037] sm:col-span-2">{applyMutation.error.message}</p>}
            <Button disabled={applyMutation.isPending} type="submit" className="h-11 rounded-lg bg-[#16a34a] text-sm font-semibold text-white hover:bg-[#128a3e] sm:col-span-2 sm:w-fit">
              {applyMutation.isPending ? "Submitting…" : "Submit seller application"}
            </Button>
          </form>
        </section>}
    </main>
  </div>;
}
