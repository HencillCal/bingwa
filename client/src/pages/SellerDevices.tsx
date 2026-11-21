import { useEffect, useRef, useState } from "react";
import { Check, Copy, Plus, Smartphone, Trash2 } from "lucide-react";
import { useAuth } from "@/_core/hooks/useAuth";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { SellerShell } from "@/components/SellerShell";
import { SellerAccessShell } from "@/components/SellerAccessShell";
import { copyText } from "@/lib/clipboard";

const REVOKE_SECONDS = 10;

export default function SellerDevices() {
  const auth = useAuth();
  const isSeller = auth.user?.role === "seller";
  const devicesQuery = trpc.seller.storefront.devices.list.useQuery(undefined, { enabled: isSeller });
  const requirementQuery = trpc.seller.storefront.devices.revokeRequirement.useQuery(undefined, { enabled: isSeller });
  const deviceCreateMutation = trpc.seller.storefront.devices.create.useMutation({ onSuccess: () => devicesQuery.refetch() });
  const deviceRevokeMutation = trpc.seller.storefront.devices.revoke.useMutation({ onSuccess: () => devicesQuery.refetch() });
  const [deviceLabel, setDeviceLabel] = useState("");
  const [freshToken, setFreshToken] = useState<{ label: string; token: string } | null>(null);
  const [copied, setCopied] = useState<"idle" | "done" | "failed">("idle");
  const [confirmRevoke, setConfirmRevoke] = useState<{ id: number; label: string } | null>(null);
  const [secret, setSecret] = useState("");
  const [countdown, setCountdown] = useState<number | null>(null);
  const [revokeError, setRevokeError] = useState<string | null>(null);
  const secretRef = useRef(secret);
  secretRef.current = secret;
  const revokeFiredRef = useRef(false);

  useEffect(() => {
    if (copied === "idle") return;
    const timer = window.setTimeout(() => setCopied("idle"), 2500);
    return () => window.clearTimeout(timer);
  }, [copied]);

  // Nothing is removed until the countdown ends, so Undo always leaves the phone paired.
  useEffect(() => {
    if (countdown === null || !confirmRevoke) return;
    if (countdown > 0) {
      const timer = window.setTimeout(() => setCountdown(countdown - 1), 1000);
      return () => window.clearTimeout(timer);
    }
    if (revokeFiredRef.current) return;
    revokeFiredRef.current = true;
    const hasPassword = requirementQuery.data?.hasPassword ?? false;
    deviceRevokeMutation.mutate(
      { deviceLinkId: confirmRevoke.id, password: hasPassword ? secretRef.current : undefined, label: hasPassword ? undefined : secretRef.current },
      {
        onSuccess: () => { setConfirmRevoke(null); setCountdown(null); setSecret(""); setRevokeError(null); },
        onError: error => { revokeFiredRef.current = false; setCountdown(null); setRevokeError(error.message); },
      },
    );
  }, [countdown, confirmRevoke, deviceRevokeMutation, requirementQuery.data?.hasPassword]);

  if (!auth.isAuthenticated) return <SellerAccessShell title="Sign in to pair a phone" body="Pair the phone that dials USSD codes." action="Sign in" onAction={() => { window.location.href = "/login"; }} secondary={{ label: "Create an account", href: "/signup" }} />;
  if (!isSeller) return <SellerAccessShell title="Seller access required" body="Complete seller onboarding before pairing an executor phone." action="Open seller onboarding" onAction={() => { window.location.href = "/seller"; }} />;
  if (devicesQuery.error) return <SellerAccessShell title="Seller access is not active" body={devicesQuery.error.message} action="Review onboarding" onAction={() => { window.location.href = "/seller"; }} />;

  const devices = devicesQuery.data ?? [];
  const hasPassword = requirementQuery.data?.hasPassword ?? false;
  const revoking = countdown !== null;

  const closeConfirm = () => {
    setConfirmRevoke(null);
    setCountdown(null);
    setSecret("");
    setRevokeError(null);
    revokeFiredRef.current = false;
  };

  return <SellerShell title="Executor phones" subtitle="Install the Bingwa app on the phone that holds your Safaricom line, open Executor & pairing from the app menu and paste a one-time token. Paid orders are dialled automatically.">
    <div className="grid gap-6 lg:grid-cols-[1fr_1fr]">
      <section className="rounded-3xl border border-[#dfe9e2] bg-white p-6 shadow-sm">
        <h2 className="text-lg font-bold">Generate a pairing token</h2>
        <p className="mt-2 text-sm leading-6 text-[#66736f]">Each token pairs one phone. It is shown once — enter it in the app immediately and revoke the phone here if it is lost.</p>
        <form className="mt-5 flex flex-wrap items-center gap-3" onSubmit={event => {
          event.preventDefault();
          deviceCreateMutation.mutate({ label: deviceLabel }, { onSuccess: data => { setFreshToken(data); setDeviceLabel(""); } });
        }}>
          <input required value={deviceLabel} onChange={event => setDeviceLabel(event.target.value)} placeholder="e.g. Shop phone 1" className="h-11 min-w-48 flex-1 rounded-xl border border-[#d7e3dc] px-3 text-sm outline-none focus:border-[#0aa468]" />
          <Button type="submit" disabled={deviceCreateMutation.isPending} className="rounded-full bg-[#0aa468] text-white hover:bg-[#087e58]"><Plus className="size-4" /> Generate token</Button>
        </form>
        {deviceCreateMutation.error && <p className="mt-2 text-xs text-[#b14e38]">{deviceCreateMutation.error.message}</p>}
        {freshToken && <div className="mt-4 rounded-2xl border border-[#b9d6c4] bg-[#eef7f1] p-4">
          <p className="text-sm font-semibold text-[#0d6b5d]">Token for {freshToken.label} (shown once — enter it in the app now):</p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <code className="min-w-0 flex-1 break-all rounded-xl bg-white px-3 py-2 text-xs">{freshToken.token}</code>
            <Button
              type="button"
              variant="outline"
              className="rounded-full"
              onClick={async () => setCopied(await copyText(freshToken.token) ? "done" : "failed")}
            >
              {copied === "done" ? <><Check className="size-4 text-[#0aa468]" /> Copied</> : <><Copy className="size-4" /> Copy</>}
            </Button>
          </div>
          {copied === "failed" && <p className="mt-2 text-xs font-semibold text-[#b14e38]">Could not copy automatically — press and hold the token to copy it.</p>}
        </div>}
      </section>

      <section className="rounded-3xl border border-[#dfe9e2] bg-white p-6 shadow-sm">
        <div className="flex items-center justify-between"><h2 className="text-lg font-bold">Paired phones</h2><span className="text-xs text-[#7b8983]">{devices.length} total</span></div>
        <div className="mt-4 grid gap-2">
          {devices.length === 0
            ? <p className="rounded-2xl border border-dashed border-[#bfd4c8] p-6 text-center text-sm text-[#66736f]">No phones paired yet. Generate a token to start.</p>
            : devices.map(link => <div key={link.id} className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#e4ece6] p-4">
              <div className="flex items-start gap-3">
                <span className="grid size-10 place-items-center rounded-xl bg-[#eef7f1] text-[#0aa468]"><Smartphone className="size-4" /></span>
                <div><p className="font-bold">{link.label}</p><p className="text-xs text-[#66736f]">{link.tokenPrefix}… · {link.status}{link.lastSeenAt ? ` · last seen ${new Date(link.lastSeenAt).toLocaleString()}` : " · never connected"}</p></div>
              </div>
              {link.status === "active" && <Button type="button" variant="outline" className="rounded-full border-[#d8b4a5] text-[#b14e38]" onClick={() => {
                setConfirmRevoke({ id: link.id, label: link.label });
                setSecret("");
                setCountdown(null);
                setRevokeError(null);
                revokeFiredRef.current = false;
              }}><Trash2 className="size-4" /> Revoke</Button>}
            </div>)}
        </div>
      </section>
    </div>

    {confirmRevoke && <section className="fixed inset-0 z-50 grid place-items-center bg-[#0b1a15]/50 px-4">
      <div className="w-full max-w-md rounded-3xl border border-[#dfe9e2] bg-white p-6 shadow-xl">
        <h2 className="text-lg font-bold">Remove “{confirmRevoke.label}”?</h2>
        <p className="mt-2 text-sm leading-6 text-[#66736f]">This phone stops dialling paid orders. The token cannot be recovered — you would generate a new one and paste it into the app.</p>

        {revoking
          ? <div className="mt-5 rounded-2xl border border-[#f0c9bb] bg-[#fdf1ec] p-4 text-center">
            <p className="text-3xl font-black tabular-nums text-[#b14e38]">{countdown}</p>
            <p className="mt-1 text-sm font-semibold text-[#8a4634]">Removing in {countdown === 1 ? "1 second" : `${countdown} seconds`}.</p>
            <p className="mt-1 text-xs text-[#a3715f]">The phone stays paired until the countdown ends.</p>
          </div>
          : <>
            <label className="mt-5 grid gap-2 text-sm font-semibold text-[#31524a]">
              {hasPassword ? "Your account password" : "Type the phone label to confirm"}
              <input
                autoFocus
                type={hasPassword ? "password" : "text"}
                autoComplete={hasPassword ? "current-password" : "off"}
                value={secret}
                onChange={event => setSecret(event.target.value)}
                placeholder={hasPassword ? "Password" : confirmRevoke.label}
                className="h-11 rounded-xl border border-[#d7e3dc] px-3 font-normal outline-none focus:border-[#0aa468]"
              />
              {!hasPassword && <span className="text-xs font-normal text-[#8a9791]">This account does not sign in with a password, so the phone label is the confirmation step.</span>}
            </label>
            {revokeError && <p className="mt-2 text-xs font-semibold text-[#b14e38]">{revokeError}</p>}
          </>}

        <div className="mt-6 flex flex-wrap justify-end gap-2">
          {revoking
            ? <Button type="button" className="rounded-full bg-[#0aa468] text-white hover:bg-[#087e58]" onClick={() => setCountdown(null)}>Undo — keep this phone</Button>
            : <>
              <Button type="button" variant="outline" className="rounded-full" onClick={closeConfirm}>Cancel</Button>
              <Button
                type="button"
                className="rounded-full bg-[#b14e38] text-white hover:bg-[#943f2d]"
                disabled={secret.trim().length === 0}
                onClick={() => { setRevokeError(null); revokeFiredRef.current = false; setCountdown(REVOKE_SECONDS); }}
              >Revoke in {REVOKE_SECONDS} s</Button>
            </>}
        </div>
      </div>
    </section>}

    <section className="mt-6 rounded-3xl border border-[#dfe9e2] bg-[#f2f8f4] p-6">
      <h2 className="text-lg font-bold">Setting up the phone</h2>
      <ol className="mt-3 grid gap-2 text-sm leading-6 text-[#53635d]">
        <li>1. Install the Bingwa app on the phone with your Safaricom SIM.</li>
        <li>2. Open the app, choose Executor & pairing from the menu and paste the pairing token.</li>
        <li>3. Allow phone calls and notifications, and enable the USSD accessibility service.</li>
        <li>4. Keep the app installed — it checks for paid orders in the background.</li>
      </ol>
    </section>
  </SellerShell>;
}
