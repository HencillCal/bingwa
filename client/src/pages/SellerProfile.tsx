import { useEffect, useState } from "react";
import { format } from "date-fns";
import { Fingerprint, LogOut, Mail, MapPin, Pause, Phone, Play, Save, ShieldCheck, Smartphone, Store } from "lucide-react";
import { useAuth } from "@/_core/hooks/useAuth";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { SellerShell } from "@/components/SellerShell";
import { Field, SellerAccessShell } from "@/components/SellerAccessShell";
import { createPasskey, passkeysSupported } from "@/lib/passkey";

export default function SellerProfile() {
  const auth = useAuth();
  const isSeller = auth.user?.role === "seller" || auth.user?.role === "admin";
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
  const passkeyOptionsMutation = trpc.seller.security.passkeyRegistrationOptions.useMutation();
  const passkeyFinishMutation = trpc.seller.security.finishPasskeyRegistration.useMutation({
    onSuccess: () => { securityQuery.refetch(); setPasskeySaved(true); setCurrentPassword(""); },
  });
  const setPasswordMutation = trpc.seller.security.setPassword.useMutation({
    onSuccess: () => { securityQuery.refetch(); setPasswordSaved(true); setCurrentPassword(""); setNewPassword(""); },
  });
  const [storeName, setStoreName] = useState("");
  const [organization, setOrganization] = useState("");
  const [contactEmail, setContactEmail] = useState("");
  const [supportPhone, setSupportPhone] = useState("");
  const [saved, setSaved] = useState(false);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [passwordSaved, setPasswordSaved] = useState(false);
  const [passkeySaved, setPasskeySaved] = useState(false);
  const [passkeyBusy, setPasskeyBusy] = useState(false);
  const [passkeyError, setPasskeyError] = useState<string | null>(null);
  const setupPasskey = async () => {
    setPasskeyBusy(true);
    setPasskeyError(null);
    setPasskeySaved(false);
    try {
      const options = await passkeyOptionsMutation.mutateAsync();
      const credential = await createPasskey(options);
      await passkeyFinishMutation.mutateAsync({
        ...credential,
        confirmation: { password: currentPassword },
      });
    } catch (error) {
      setPasskeyError(error instanceof Error ? error.message : "Passkey setup was cancelled.");
    } finally {
      setPasskeyBusy(false);
    }
  };

  const store = dashboardQuery.data?.storefront;
  useEffect(() => {
    if (!store) return;
    setStoreName(store.name);
    setOrganization(store.organization || "");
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
          <div className="grid size-16 place-items-center rounded-full bg-[#087e58] text-xl font-bold text-white">
            {(storeName || auth.user?.name || "B").slice(0, 2).toUpperCase()}
          </div>
          <div>
            <p className="text-lg font-semibold">{auth.user?.name || "Seller"}</p>
            <p className="text-sm text-[#66736f]">{auth.user?.email || "Signed in"}</p>
            <span className="mt-1 inline-flex items-center gap-1 rounded-full bg-[#eaf6ee] px-2.5 py-0.5 text-[11px] font-bold text-[#0d6b5d]"><ShieldCheck className="size-3" /> Seller account</span>
          </div>
        </div>

        <form className="mt-8 grid gap-4" onSubmit={event => {
          event.preventDefault();
          setSaved(false);
          storefrontMutation.mutate({
            name: storeName,
            organization,
            supportPhone,
            contactEmail,
            tillNumber: store?.tillNumber || "",
            c2bShortcode: store?.c2bShortcode || "",
            status: store?.status || "draft",
          }, { onSuccess: () => setSaved(true) });
        }}>
          <Field label="Shop name" value={storeName} onChange={setStoreName} placeholder="Mwangaza Data" hint="Shown on your storefront and order messages." />
          <Field label="Organization" value={organization} onChange={setOrganization} placeholder="Mwangaza Ltd" hint="Optional. Shown at the top of the OFFERS auto-reply when a customer texts OFFERS to your executor phone." />
          <Field label="Contact email" value={contactEmail} onChange={setContactEmail} placeholder="orders@your-shop.co.ke" hint="Where order questions are sent. Kept separate from your sign-in email." />
          <Field label="Support phone" value={supportPhone} onChange={setSupportPhone} placeholder="0712 345 678" hint="The number customers call when an order needs help." />
          <div className="flex items-center gap-3">
            <Button disabled={storefrontMutation.isPending} type="submit" className="rounded-full bg-[#087e58] text-white hover:bg-[#065f43]"><Save className="size-4" /> Save profile</Button>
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
          <h2 className="inline-flex items-center gap-2 text-lg font-bold"><Pause className="size-4 text-[#087e58]" /> Automation</h2>
          {profileQuery.isLoading
            ? <p className="mt-2 text-sm text-[#5f7168]">Loading automation state…</p>
            : profileQuery.data && <>
              <p className="mt-2 text-sm leading-6 text-[#66736f]">
                {profileQuery.data.storefront.automationPaused
                  ? `Paused${profileQuery.data.storefront.automationPausedAt ? ` since ${format(new Date(profileQuery.data.storefront.automationPausedAt), "EEE d MMM, HH:mm")}` : ""} — the executor claims no USSD jobs and sends no Bulk SMS batches. Scheduled sales stay scheduled; they simply do not promote while paused.`
                  : "Running — the executor claims USSD jobs and sends queued Bulk SMS batches."}
              </p>
              <div className="mt-4 grid gap-3">
                {profileQuery.data.storefront.automationPaused
                  ? <Button disabled={pauseMutation.isPending} onClick={() => pauseMutation.mutate({ paused: false })} className="rounded-full bg-[#087e58] text-white hover:bg-[#065f43]"><Play className="size-4" /> Resume automation</Button>
                  : <Button disabled={pauseMutation.isPending} onClick={() => pauseMutation.mutate({ paused: true })} className="rounded-full border border-[#b9d6c4] bg-white text-[#0d6b5d] hover:bg-[#eef7f1]"><Pause className="size-4" /> Pause automation</Button>}
                <Button disabled={signingOutPaused || pauseMutation.isPending} onClick={signOutAndPause} className="rounded-full bg-[#b34037] text-white hover:bg-[#9a3227]"><LogOut className="size-4" /> {signingOutPaused ? "Signing out…" : "Sign out & pause automation"}</Button>
              </div>
              <p className="mt-3 text-xs leading-5 text-[#7b8a85]">Signing back in does not resume automation — only Resume here (or the dashboard banner) does. The menu's plain Sign out ends only your web session and leaves automation as it is.</p>
              {pauseMutation.error && <p className="mt-2 text-xs text-[#b14e38]">{pauseMutation.error.message}</p>}
            </>}
        </section>
        <section className="rounded-3xl border border-[#dfe9e2] bg-white p-6">
          <h2 className="inline-flex items-center gap-2 text-lg font-bold"><ShieldCheck className="size-4 text-[#087e58]" /> Account security</h2>
          <p className="mt-2 text-sm leading-6 text-[#66736f]">Your passkey, password or email code confirms sensitive actions, including showing or revoking a paired executor phone key.</p>
          <p className={`mt-3 rounded-xl px-3 py-2 text-xs font-semibold ${securityQuery.data?.hasPassword ? "bg-[#eef7f1] text-[#0d6b5d]" : "bg-[#fdf1ec] text-[#8a4634]"}`}>
            {securityQuery.data?.hasPassword ? "Password set. Showing or revoking a pairing key can ask for it." : "No password yet — set one below so you can confirm showing or revoking a pairing key and set up a passkey."}
          </p>
          <form className="mt-4 grid gap-3" onSubmit={event => {
            event.preventDefault();
            setPasswordSaved(false);
            setPasswordMutation.mutate({ currentPassword: securityQuery.data?.hasPassword ? currentPassword : undefined, newPassword });
          }}>
            {securityQuery.data?.hasPassword && <Field label="Current password" value={currentPassword} onChange={setCurrentPassword} placeholder="Current password" type="password" />}
            <Field label={securityQuery.data?.hasPassword ? "New password" : "Password"} value={newPassword} onChange={setNewPassword} placeholder="At least 8 characters" type="password" hint="Used to confirm showing or revoking a pairing key. Sign-in stays as it is." />
            <div className="flex items-center gap-3">
              <Button disabled={setPasswordMutation.isPending} type="submit" className="rounded-full bg-[#087e58] text-white hover:bg-[#065f43]"><Save className="size-4" /> Save password</Button>
              {passwordSaved && !setPasswordMutation.isPending && <span className="text-xs font-semibold text-[#0b7a52]">Password set</span>}
            </div>
            {setPasswordMutation.error && <p className="text-xs text-[#b14e38]">{setPasswordMutation.error.message}</p>}
          </form>
          <div className="mt-5 border-t border-[#e4ece6] pt-5">
            <h3 className="inline-flex items-center gap-2 font-bold"><Fingerprint className="size-4 text-[#087e58]" /> Passkey</h3>
            <p className="mt-2 text-sm leading-6 text-[#66736f]">
              {(securityQuery.data?.passkeyCount ?? 0) > 0
                ? `${securityQuery.data?.passkeyCount} passkey${securityQuery.data?.passkeyCount === 1 ? "" : "s"} set up. Use fingerprint, face or device PIN to show or revoke a pairing key.`
                : "Set up a passkey to confirm showing or revoking a pairing key with fingerprint, face or device PIN."}
            </p>
            {!passkeysSupported()
              ? <p className="mt-3 text-xs font-semibold text-[#8a4634]">Passkeys are not supported on this device or browser.</p>
              : !securityQuery.data?.hasPassword
                ? <p className="mt-3 text-xs font-semibold text-[#8a4634]">Set a password above first, then enter it as your current password to add a passkey.</p>
                : <div className="mt-3 flex items-center gap-3">
                  <Button type="button" disabled={passkeyBusy || !currentPassword} onClick={setupPasskey} className="rounded-full bg-[#087e58] text-white hover:bg-[#065f43]">
                    <Fingerprint className="size-4" /> {passkeyBusy ? "Waiting for passkey…" : "Set up passkey"}
                  </Button>
                  {passkeySaved && <span className="text-xs font-semibold text-[#0b7a52]">Passkey set</span>}
                </div>}
            {securityQuery.data?.hasPassword && passkeysSupported() && <p className="mt-2 text-xs text-[#7b8a85]">Enter your current password above before tapping Set up passkey.</p>}
            {passkeyError && <p className="mt-2 text-xs text-[#b14e38]">{passkeyError}</p>}
            <p className="mt-3 text-xs leading-5 text-[#7b8a85]">
              {securityQuery.data?.emailCodeAvailable
                ? "Email codes are available for pairing-key confirmation."
                : "Email codes will become available after Bingwa email sending is configured."}
            </p>
          </div>
        </section>
        <section className="rounded-3xl border border-[#dfe9e2] bg-[#f2f8f4] p-6">
          <h2 className="text-lg font-bold">How customers reach you</h2>
          <ul className="mt-4 grid gap-3 text-sm leading-6 text-[#53635d]">
            <li className="flex gap-3"><Store className="mt-0.5 size-4 shrink-0 text-[#087e58]" /> {storeName || "Your shop"} appears on every order page.</li>
            <li className="flex gap-3"><Phone className="mt-0.5 size-4 shrink-0 text-[#087e58]" /> {supportPhone || "Add a support phone"} is shown when a payment needs attention.</li>
            <li className="flex gap-3"><Mail className="mt-0.5 size-4 shrink-0 text-[#087e58]" /> {contactEmail || "Add a contact email"} receives order questions.</li>
            <li className="flex gap-3"><MapPin className="mt-0.5 size-4 shrink-0 text-[#087e58]" /> Kenya · prices in KES</li>
          </ul>
        </section>
        <section className="rounded-3xl border border-[#dfe9e2] bg-white p-6">
          <h2 className="inline-flex items-center gap-2 text-lg font-bold"><Smartphone className="size-4 text-[#087e58]" /> Executor phone</h2>
          <p className="mt-2 text-sm leading-6 text-[#66736f]">The executor app detects this phone's SIM lines. Open <span className="font-semibold text-[#31524a]">Executor phones</span> to pair it, then pick the line that dials USSD in the app.</p>
          <a href="/seller/devices" className="mt-4 inline-flex text-sm font-bold text-[#0d6b5d] underline underline-offset-4">Open executor phones</a>
        </section>
      </div>
    </div>
  </SellerShell>;
}
