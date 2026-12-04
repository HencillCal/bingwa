import { useEffect, useState } from "react";
import { format } from "date-fns";
import { LogOut, Mail, MapPin, Pause, Phone, Play, Save, ShieldCheck, Smartphone, Store } from "lucide-react";
import { useAuth } from "@/_core/hooks/useAuth";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { SellerShell } from "@/components/SellerShell";
import { Field, SellerAccessShell } from "@/components/SellerAccessShell";

export default function SellerProfile() {
  const auth = useAuth();
  const isSeller = auth.user?.role === "seller";
  const dashboardQuery = trpc.seller.dashboard.useQuery(undefined, { enabled: isSeller });
  const storefrontMutation = trpc.seller.storefront.update.useMutation({ onSuccess: () => dashboardQuery.refetch() });
  const securityQuery = trpc.seller.security.status.useQuery();
  // Phase 17 — automation pause. The flag lives on the storefront: while
  // it is set, the executor claims no USSD jobs and sends no Bulk SMS
  // batches, and scheduled sales stay pending instead of promoting.
  // Signing back in never clears it; only Resume here (or the dashboard
  // banner) does.
  const profileQuery = trpc.seller.profile.get.useQuery(undefined, { enabled: isSeller });
  const pauseMutation = trpc.seller.profile.setAutomationPaused.useMutation({ onSuccess: () => profileQuery.refetch() });
  const [signingOutPaused, setSigningOutPaused] = useState(false);
  const signOutAndPause = async () => {
    setSigningOutPaused(true);
    try {
      await pauseMutation.mutateAsync({ paused: true });
      await auth.logout();
      window.location.href = "/login";
    } catch {
      setSigningOutPaused(false);
    }
  };
  const setPasswordMutation = trpc.seller.security.setPassword.useMutation({
    onSuccess: () => { securityQuery.refetch(); setPasswordSaved(true); setCurrentPassword(""); setNewPassword(""); },
  });
  const [storeName, setStoreName] = useState("");
  const [contactEmail, setContactEmail] = useState("");
  const [supportPhone, setSupportPhone] = useState("");
  const [saved, setSaved] = useState(false);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [passwordSaved, setPasswordSaved] = useState(false);

  const store = dashboardQuery.data?.storefront;
  useEffect(() => {
    if (!store) return;
    setStoreName(store.name);
    setContactEmail(store.contactEmail || "");
    setSupportPhone(store.supportPhone || "");
  }, [store]);

  if (!auth.isAuthenticated) return <SellerAccessShell title="Sign in to see your profile" body="Your profile keeps the phone and email customers reach you on." action="Sign in" onAction={() => { window.location.href = "/login"; }} secondary={{ label: "Create an account", href: "/signup" }} />;
  if (!isSeller) return <SellerAccessShell title="Seller access required" body="Complete seller onboarding before setting up a profile." action="Open seller onboarding" onAction={() => { window.location.href = "/seller"; }} />;
  if (dashboardQuery.error) return <SellerAccessShell title="Seller access is not active" body={dashboardQuery.error.message} action="Review onboarding" onAction={() => { window.location.href = "/seller"; }} />;

  return <SellerShell title="Profile" subtitle="Your contact details and the shop number customers reach you on. The account email is the one you signed in with.">
    <div className="grid gap-6 lg:grid-cols-[1.15fr_0.85fr]">
      <section className="rounded-3xl border border-[#dfe9e2] bg-white p-6 shadow-sm sm:p-8">
        <div className="flex items-center gap-4">
          <div className="grid size-16 place-items-center rounded-full bg-[#0aa468] text-xl font-bold text-white">
            {(storeName || auth.user?.name || "B").slice(0, 2).toUpperCase()}
          </div>
          <div>
            <p className="text-lg font-semibold">{auth.user?.name || "Seller"}</p>
            <p className="text-sm text-[#66736f]">{auth.user?.email || "Signed in with Manus"}</p>
            <span className="mt-1 inline-flex items-center gap-1 rounded-full bg-[#eaf6ee] px-2.5 py-0.5 text-[11px] font-bold text-[#0d6b5d]"><ShieldCheck className="size-3" /> Seller account</span>
          </div>
        </div>

        <form className="mt-8 grid gap-4" onSubmit={event => {
          event.preventDefault();
          setSaved(false);
          storefrontMutation.mutate({
            name: storeName,
            supportPhone,
            contactEmail,
            tillNumber: store?.tillNumber || "",
            c2bShortcode: store?.c2bShortcode || "",
            status: store?.status || "draft",
          }, { onSuccess: () => setSaved(true) });
        }}>
          <Field label="Organization / shop name" value={storeName} onChange={setStoreName} placeholder="Mwangaza Data" hint="Shown on your storefront and order messages." />
          <Field label="Contact email" value={contactEmail} onChange={setContactEmail} placeholder="orders@your-shop.co.ke" hint="Where order questions are sent. Kept separate from your sign-in email." />
          <Field label="Support phone" value={supportPhone} onChange={setSupportPhone} placeholder="0712 345 678" hint="The number customers call when an order needs help." />
          <div className="flex items-center gap-3">
            <Button disabled={storefrontMutation.isPending} type="submit" className="rounded-full bg-[#0aa468] text-white hover:bg-[#087e58]"><Save className="size-4" /> Save profile</Button>
            {saved && !storefrontMutation.isPending && <span className="text-xs font-semibold text-[#0b7a52]">Saved</span>}
          </div>
          {storefrontMutation.error && <p className="text-xs text-[#b14e38]">{storefrontMutation.error.message}</p>}
        </form>
      </section>

      <div className="grid content-start gap-6">
        {/* Phase 17 — automation pause (Bingwa Auto APK port). The APK's
            Profile sign-out pauses automation; the repo's sign-out used to
            end only the web session while the executor kept dialling. */}
        <section className={`rounded-3xl border p-6 shadow-sm ${profileQuery.data?.storefront.automationPaused ? "border-[#f0d9a8] bg-[#fffaf0]" : "border-[#dfe9e2] bg-white"}`}>
          <h2 className="inline-flex items-center gap-2 text-lg font-bold"><Pause className="size-4 text-[#0aa468]" /> Automation</h2>
          {profileQuery.isLoading
            ? <p className="mt-2 text-sm text-[#8a9791]">Loading automation state…</p>
            : profileQuery.data && <>
              <p className="mt-2 text-sm leading-6 text-[#66736f]">
                {profileQuery.data.storefront.automationPaused
                  ? `Paused${profileQuery.data.storefront.automationPausedAt ? ` since ${format(new Date(profileQuery.data.storefront.automationPausedAt), "EEE d MMM, HH:mm")}` : ""} — the executor claims no USSD jobs and sends no Bulk SMS batches. Scheduled sales stay scheduled; they simply do not promote while paused.`
                  : "Running — the executor claims USSD jobs and sends queued Bulk SMS batches."}
              </p>
              <div className="mt-4 grid gap-3">
                {profileQuery.data.storefront.automationPaused
                  ? <Button disabled={pauseMutation.isPending} onClick={() => pauseMutation.mutate({ paused: false })} className="rounded-full bg-[#0aa468] text-white hover:bg-[#087e58]"><Play className="size-4" /> Resume automation</Button>
                  : <Button disabled={pauseMutation.isPending} onClick={() => pauseMutation.mutate({ paused: true })} className="rounded-full border border-[#b9d6c4] bg-white text-[#0d6b5d] hover:bg-[#eef7f1]"><Pause className="size-4" /> Pause automation</Button>}
                <Button disabled={signingOutPaused || pauseMutation.isPending} onClick={signOutAndPause} className="rounded-full bg-[#b34037] text-white hover:bg-[#9a3227]"><LogOut className="size-4" /> {signingOutPaused ? "Signing out…" : "Sign out & pause automation"}</Button>
              </div>
              <p className="mt-3 text-xs leading-5 text-[#7b8a85]">Signing back in does not resume automation — only Resume here (or the dashboard banner) does. The menu's plain Sign out ends only your web session and leaves automation as it is.</p>
              {pauseMutation.error && <p className="mt-2 text-xs text-[#b14e38]">{pauseMutation.error.message}</p>}
            </>}
        </section>
        <section className="rounded-3xl border border-[#dfe9e2] bg-white p-6">
          <h2 className="inline-flex items-center gap-2 text-lg font-bold"><ShieldCheck className="size-4 text-[#0aa468]" /> Account security</h2>
          <p className="mt-2 text-sm leading-6 text-[#66736f]">A password confirms sensitive actions, including editing or removing a paired executor phone.</p>
          <p className={`mt-3 rounded-xl px-3 py-2 text-xs font-semibold ${securityQuery.data?.hasPassword ? "bg-[#eef7f1] text-[#0d6b5d]" : "bg-[#fdf1ec] text-[#8a4634]"}`}>
            {securityQuery.data?.hasPassword ? "Password set. Removing a phone will ask for it." : "No password yet — without one, removing a phone asks you to type the phone's label instead."}
          </p>
          <form className="mt-4 grid gap-3" onSubmit={event => {
            event.preventDefault();
            setPasswordSaved(false);
            setPasswordMutation.mutate({ currentPassword: securityQuery.data?.hasPassword ? currentPassword : undefined, newPassword });
          }}>
            {securityQuery.data?.hasPassword && <Field label="Current password" value={currentPassword} onChange={setCurrentPassword} placeholder="Current password" type="password" />}
            <Field label={securityQuery.data?.hasPassword ? "New password" : "Password"} value={newPassword} onChange={setNewPassword} placeholder="At least 8 characters" type="password" hint="Used to confirm revoking a phone. Sign-in stays as it is." />
            <div className="flex items-center gap-3">
              <Button disabled={setPasswordMutation.isPending} type="submit" className="rounded-full bg-[#0aa468] text-white hover:bg-[#087e58]"><Save className="size-4" /> Save password</Button>
              {passwordSaved && !setPasswordMutation.isPending && <span className="text-xs font-semibold text-[#0b7a52]">Password set</span>}
            </div>
            {setPasswordMutation.error && <p className="text-xs text-[#b14e38]">{setPasswordMutation.error.message}</p>}
          </form>
        </section>
        <section className="rounded-3xl border border-[#dfe9e2] bg-[#f2f8f4] p-6">
          <h2 className="text-lg font-bold">How customers reach you</h2>
          <ul className="mt-4 grid gap-3 text-sm leading-6 text-[#53635d]">
            <li className="flex gap-3"><Store className="mt-0.5 size-4 shrink-0 text-[#0aa468]" /> {storeName || "Your shop"} appears on every order page.</li>
            <li className="flex gap-3"><Phone className="mt-0.5 size-4 shrink-0 text-[#0aa468]" /> {supportPhone || "Add a support phone"} is shown when a payment needs attention.</li>
            <li className="flex gap-3"><Mail className="mt-0.5 size-4 shrink-0 text-[#0aa468]" /> {contactEmail || "Add a contact email"} receives order questions.</li>
            <li className="flex gap-3"><MapPin className="mt-0.5 size-4 shrink-0 text-[#0aa468]" /> Kenya · prices in KES</li>
          </ul>
        </section>
        <section className="rounded-3xl border border-[#dfe9e2] bg-white p-6">
          <h2 className="inline-flex items-center gap-2 text-lg font-bold"><Smartphone className="size-4 text-[#0aa468]" /> Executor phone</h2>
          <p className="mt-2 text-sm leading-6 text-[#66736f]">The executor app detects this phone's SIM lines. Open <span className="font-semibold text-[#31524a]">Executor phones</span> to pair it, then pick the line that dials USSD in the app.</p>
          <a href="/seller/devices" className="mt-4 inline-flex text-sm font-bold text-[#0d6b5d] underline underline-offset-4">Open executor phones</a>
        </section>
      </div>
    </div>
  </SellerShell>;
}
