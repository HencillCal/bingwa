import { useEffect, useRef, useState } from "react";
import { Check, Copy, Eye, Fingerprint, KeyRound, Mail, Plus, Smartphone, Trash2 } from "lucide-react";
import { useAuth } from "@/_core/hooks/useAuth";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { SellerShell } from "@/components/SellerShell";
import { SellerAccessShell } from "@/components/SellerAccessShell";
import { copyText } from "@/lib/clipboard";
import { confirmWithPasskey, passkeysSupported } from "@/lib/passkey";

const REVOKE_SECONDS = 10;

type Confirmation =
  | { password: string }
  | { emailCode: string }
  | { passkey: { credentialId: string; challenge: string; clientDataJSON: string; authenticatorData: string; signature: string } };

type SecurityAction = { type: "reveal" | "revoke"; id: number; label: string };
type Method = "passkey" | "password" | "email";

export default function SellerDevices() {
  const auth = useAuth();
  const isSeller = auth.user?.role === "seller" || auth.user?.role === "admin";
  const devicesQuery = trpc.seller.storefront.devices.list.useQuery(undefined, { enabled: isSeller });
  const requirementQuery = trpc.seller.storefront.devices.securityStatus.useQuery(undefined, { enabled: isSeller });
  const deviceCreateMutation = trpc.seller.storefront.devices.create.useMutation({ onSuccess: () => devicesQuery.refetch() });
  const deviceRevealMutation = trpc.seller.storefront.devices.reveal.useMutation();
  const deviceRevokeMutation = trpc.seller.storefront.devices.revoke.useMutation({ onSuccess: () => devicesQuery.refetch() });
  const emailCodeMutation = trpc.seller.security.requestEmailCode.useMutation();
  const passkeyOptionsMutation = trpc.seller.security.passkeyAuthenticationOptions.useMutation();
  const [deviceLabel, setDeviceLabel] = useState("");
  const [freshToken, setFreshToken] = useState<{ label: string; token: string } | null>(null);
  const [copied, setCopied] = useState<"idle" | "done" | "failed">("idle");
  const [action, setAction] = useState<SecurityAction | null>(null);
  const [method, setMethod] = useState<Method>("password");
  const [secret, setSecret] = useState("");
  const [countdown, setCountdown] = useState<number | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [emailNotice, setEmailNotice] = useState<string | null>(null);
  const [revealed, setRevealed] = useState<{ label: string; token: string } | null>(null);
  const [passkeyBusy, setPasskeyBusy] = useState(false);
  const pendingConfirmationRef = useRef<Confirmation | null>(null);
  const revokeFiredRef = useRef(false);

  useEffect(() => {
    if (copied === "idle") return;
    const timer = window.setTimeout(() => setCopied("idle"), 2500);
    return () => window.clearTimeout(timer);
  }, [copied]);

  // Nothing is removed until the countdown ends, so Undo always leaves the phone paired.
  useEffect(() => {
    if (countdown === null || !action || action.type !== "revoke") return;
    if (countdown > 0) {
      const timer = window.setTimeout(() => setCountdown(countdown - 1), 1000);
      return () => window.clearTimeout(timer);
    }
    if (revokeFiredRef.current || !pendingConfirmationRef.current) return;
    revokeFiredRef.current = true;
    deviceRevokeMutation.mutate(
      { deviceLinkId: action.id, confirmation: pendingConfirmationRef.current },
      {
        onSuccess: () => closeAction(),
        onError: error => {
          revokeFiredRef.current = false;
          pendingConfirmationRef.current = null;
          setCountdown(null);
          setActionError(error.message);
        },
      },
    );
  }, [countdown, action, deviceRevokeMutation]);

  if (!auth.isAuthenticated) return <SellerAccessShell title="Sign in to pair a phone" body="Pair the phone that dials USSD codes." action="Sign in" onAction={() => { window.location.href = "/login"; }} secondary={{ label: "Create an account", href: "/signup" }} />;
  if (!isSeller) return <SellerAccessShell title="Seller access required" body="Complete seller onboarding before pairing an executor phone." action="Open seller onboarding" onAction={() => { window.location.href = "/seller"; }} />;
  if (devicesQuery.error) return <SellerAccessShell title="Seller access is not active" body={devicesQuery.error.message} action="Review onboarding" onAction={() => { window.location.href = "/seller"; }} />;

  const devices = devicesQuery.data ?? [];
  const security = requirementQuery.data;
  const hasPassword = security?.hasPassword ?? false;
  const emailCodeAvailable = security?.emailCodeAvailable ?? false;
  const passkeyAvailable = (security?.passkeyCount ?? 0) > 0 && passkeysSupported();
  const revoking = countdown !== null;

  const openAction = (next: SecurityAction) => {
    setAction(next);
    setMethod(passkeyAvailable ? "passkey" : hasPassword ? "password" : "email");
    setSecret("");
    setCountdown(null);
    setActionError(null);
    setEmailNotice(null);
    setRevealed(null);
    pendingConfirmationRef.current = null;
    revokeFiredRef.current = false;
  };

  const closeAction = () => {
    setAction(null);
    setCountdown(null);
    setSecret("");
    setActionError(null);
    setEmailNotice(null);
    setRevealed(null);
    pendingConfirmationRef.current = null;
    revokeFiredRef.current = false;
  };

  const submitConfirmation = (confirmation: Confirmation) => {
    if (!action) return;
    setActionError(null);
    if (action.type === "reveal") {
      deviceRevealMutation.mutate(
        { deviceLinkId: action.id, confirmation },
        {
          onSuccess: data => { setRevealed(data); setSecret(""); },
          onError: error => setActionError(error.message),
        },
      );
      return;
    }
    pendingConfirmationRef.current = confirmation;
    revokeFiredRef.current = false;
    setCountdown(REVOKE_SECONDS);
  };

  const submitSecret = () => {
    if (method === "password") submitConfirmation({ password: secret });
    if (method === "email") submitConfirmation({ emailCode: secret.trim() });
  };

  const submitPasskey = async () => {
    setPasskeyBusy(true);
    setActionError(null);
    try {
      const options = await passkeyOptionsMutation.mutateAsync();
      const assertion = await confirmWithPasskey(options);
      submitConfirmation({ passkey: assertion });
    } catch (error) {
      setActionError(error instanceof Error ? error.message : "Passkey confirmation was cancelled.");
    } finally {
      setPasskeyBusy(false);
    }
  };

  const methodButton = (value: Method, label: string, Icon: typeof KeyRound, available: boolean) => (
    <Button
      type="button"
      variant="outline"
      disabled={!available || revoking}
      onClick={() => { setMethod(value); setSecret(""); setActionError(null); }}
      className={`rounded-full ${method === value ? "border-[#0aa468] bg-[#eef7f1] text-[#0d6b5d]" : ""}`}
    >
      <Icon className="size-4" /> {label}
    </Button>
  );

  return <SellerShell title="Executor phones" subtitle="Install the Bingwa app on the phone that holds your Safaricom line, open Executor & pairing from the app menu and paste the pairing key. Paid orders are dialled automatically.">
    <div className="grid gap-6 lg:grid-cols-[1fr_1fr]">
      <section className="rounded-3xl border border-[#dfe9e2] bg-white p-6 shadow-sm">
        <h2 className="text-lg font-bold">Generate a pairing key</h2>
        <p className="mt-2 text-sm leading-6 text-[#66736f]">Each key pairs one phone. You can show it again later after confirming with your passkey, password or email code.</p>
        <form className="mt-5 flex flex-wrap items-center gap-3" onSubmit={event => {
          event.preventDefault();
          deviceCreateMutation.mutate({ label: deviceLabel }, { onSuccess: data => { setFreshToken(data); setDeviceLabel(""); } });
        }}>
          <input required value={deviceLabel} onChange={event => setDeviceLabel(event.target.value)} placeholder="e.g. Shop phone 1" className="h-11 min-w-48 flex-1 rounded-xl border border-[#d7e3dc] px-3 text-sm outline-none focus:border-[#0aa468]" />
          <Button type="submit" disabled={deviceCreateMutation.isPending} className="rounded-full bg-[#0aa468] text-white hover:bg-[#087e58]"><Plus className="size-4" /> Generate key</Button>
        </form>
        {deviceCreateMutation.error && <p className="mt-2 text-xs text-[#b14e38]">{deviceCreateMutation.error.message}</p>}
        {freshToken && <div className="mt-4 rounded-2xl border border-[#b9d6c4] bg-[#eef7f1] p-4">
          <p className="text-sm font-semibold text-[#0d6b5d]">Pairing key for {freshToken.label}:</p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <code className="min-w-0 flex-1 break-all rounded-xl bg-white px-3 py-2 text-xs">{freshToken.token}</code>
            <Button type="button" variant="outline" className="rounded-full" onClick={async () => setCopied(await copyText(freshToken.token) ? "done" : "failed")}>
              {copied === "done" ? <><Check className="size-4 text-[#0aa468]" /> Copied</> : <><Copy className="size-4" /> Copy</>}
            </Button>
          </div>
          {copied === "failed" && <p className="mt-2 text-xs font-semibold text-[#b14e38]">Could not copy automatically — press and hold the key to copy it.</p>}
        </div>}
      </section>

      <section className="rounded-3xl border border-[#dfe9e2] bg-white p-6 shadow-sm">
        <div className="flex items-center justify-between"><h2 className="text-lg font-bold">Paired phones</h2><span className="text-xs text-[#7b8983]">{devices.length} total</span></div>
        <div className="mt-4 grid gap-2">
          {devices.length === 0
            ? <p className="rounded-2xl border border-dashed border-[#bfd4c8] p-6 text-center text-sm text-[#66736f]">No phones paired yet. Generate a key to start.</p>
            : devices.map(link => <div key={link.id} className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#e4ece6] p-4">
              <div className="flex items-start gap-3">
                <span className="grid size-10 place-items-center rounded-xl bg-[#eef7f1] text-[#0aa468]"><Smartphone className="size-4" /></span>
                <div>
                  <p className="font-bold">{link.label}</p>
                  <p className="text-xs text-[#66736f]">{link.tokenPrefix}… · {link.status}{link.lastSeenAt ? ` · last seen ${new Date(link.lastSeenAt).toLocaleString()}` : " · never connected"}</p>
                  {link.status === "revoked" && link.removeAfter && <p className="mt-1 text-xs font-semibold text-[#8a4634]">This revoked phone will disappear by {new Date(link.removeAfter).toLocaleString()}.</p>}
                  {link.status === "active" && !link.canReveal && <p className="mt-1 text-xs text-[#8a9791]">Older key: it cannot be shown again. Generate a new key if you need to pair this phone again.</p>}
                </div>
              </div>
              {link.status === "active" && <div className="flex flex-wrap gap-2">
                <Button type="button" variant="outline" className="rounded-full" disabled={!link.canReveal} onClick={() => openAction({ type: "reveal", id: link.id, label: link.label })}>
                  <Eye className="size-4" /> Show key
                </Button>
                <Button type="button" variant="outline" className="rounded-full border-[#d8b4a5] text-[#b14e38]" onClick={() => openAction({ type: "revoke", id: link.id, label: link.label })}>
                  <Trash2 className="size-4" /> Revoke
                </Button>
              </div>}
            </div>)}
        </div>
      </section>
    </div>

    {action && <section className="fixed inset-0 z-50 grid place-items-center bg-[#0b1a15]/50 px-4">
      <div className="w-full max-w-md rounded-3xl border border-[#dfe9e2] bg-white p-6 shadow-xl">
        <h2 className="text-lg font-bold">{action.type === "reveal" ? `Show key for “${action.label}”?` : `Remove “${action.label}”?`}</h2>
        <p className="mt-2 text-sm leading-6 text-[#66736f]">
          {action.type === "reveal"
            ? "Confirm it is you with your passkey, password or email code. The pairing key will then be shown."
            : "Confirm it is you with your passkey, password or email code before this phone is revoked. It will disappear from this list within 72 hours after revoking."}
        </p>

        {revealed
          ? <div className="mt-5 rounded-2xl border border-[#b9d6c4] bg-[#eef7f1] p-4">
            <p className="text-sm font-semibold text-[#0d6b5d]">Pairing key for {revealed.label}:</p>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <code className="min-w-0 flex-1 break-all rounded-xl bg-white px-3 py-2 text-xs">{revealed.token}</code>
              <Button type="button" variant="outline" className="rounded-full" onClick={async () => setCopied(await copyText(revealed.token) ? "done" : "failed")}>
                {copied === "done" ? <><Check className="size-4 text-[#0aa468]" /> Copied</> : <><Copy className="size-4" /> Copy</>}
              </Button>
            </div>
          </div>
          : revoking
            ? <div className="mt-5 rounded-2xl border border-[#f0c9bb] bg-[#fdf1ec] p-4 text-center">
              <p className="text-3xl font-black tabular-nums text-[#b14e38]">{countdown}</p>
              <p className="mt-1 text-sm font-semibold text-[#8a4634]">Removing in {countdown === 1 ? "1 second" : `${countdown} seconds`}.</p>
              <p className="mt-1 text-xs text-[#a3715f]">The phone stays paired until the countdown ends.</p>
            </div>
            : <>
              <div className="mt-5 flex flex-wrap gap-2">
                {methodButton("passkey", "Passkey", Fingerprint, passkeyAvailable)}
                {methodButton("password", "Password", KeyRound, hasPassword)}
                {methodButton("email", "Email code", Mail, emailCodeAvailable)}
              </div>

              {!passkeyAvailable && !hasPassword && !emailCodeAvailable && <div className="mt-4 rounded-2xl border border-[#f0c9bb] bg-[#fdf1ec] p-4 text-sm leading-6 text-[#8a4634]">
                Set an account password in Profile first. You can then use that password here and set up a passkey.
                <div className="mt-3"><Button type="button" className="rounded-full bg-[#0aa468] text-white hover:bg-[#087e58]" onClick={() => { window.location.href = "/seller/profile"; }}>Open Profile</Button></div>
              </div>}

              {method === "passkey" && passkeyAvailable && <div className="mt-5">
                <Button type="button" disabled={passkeyBusy} className="w-full rounded-full bg-[#0aa468] text-white hover:bg-[#087e58]" onClick={submitPasskey}>
                  <Fingerprint className="size-4" /> {passkeyBusy ? "Waiting for passkey…" : "Confirm with passkey"}
                </Button>
              </div>}

              {method === "password" && hasPassword && <label className="mt-5 grid gap-2 text-sm font-semibold text-[#31524a]">
                Your account password
                <input autoFocus type="password" autoComplete="current-password" value={secret} onChange={event => setSecret(event.target.value)} placeholder="Password" className="h-11 rounded-xl border border-[#d7e3dc] px-3 font-normal outline-none focus:border-[#0aa468]" />
              </label>}

              {method === "email" && emailCodeAvailable && <div className="mt-5 grid gap-3">
                <Button type="button" variant="outline" className="rounded-full" disabled={emailCodeMutation.isPending} onClick={() => {
                  setActionError(null);
                  emailCodeMutation.mutate(undefined, {
                    onSuccess: data => setEmailNotice(`Code sent to ${data.sentTo}. It expires in 10 minutes.`),
                    onError: error => setActionError(error.message),
                  });
                }}><Mail className="size-4" /> {emailCodeMutation.isPending ? "Sending…" : "Send email code"}</Button>
                {emailNotice && <p className="text-xs font-semibold text-[#0d6b5d]">{emailNotice}</p>}
                <label className="grid gap-2 text-sm font-semibold text-[#31524a]">
                  6-digit email code
                  <input inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={secret} onChange={event => setSecret(event.target.value.replace(/\D/g, ""))} placeholder="123456" className="h-11 rounded-xl border border-[#d7e3dc] px-3 font-normal outline-none focus:border-[#0aa468]" />
                </label>
              </div>}

              {!emailCodeAvailable && <p className="mt-3 text-xs leading-5 text-[#8a9791]">Email codes will appear here after Bingwa email sending is configured. Password and passkey confirmation work without email.</p>}
              {actionError && <p className="mt-3 text-xs font-semibold text-[#b14e38]">{actionError}</p>}
            </>}

        <div className="mt-6 flex flex-wrap justify-end gap-2">
          {revoking
            ? <Button type="button" className="rounded-full bg-[#0aa468] text-white hover:bg-[#087e58]" onClick={() => { setCountdown(null); pendingConfirmationRef.current = null; }}>Undo — keep this phone</Button>
            : <>
              <Button type="button" variant="outline" className="rounded-full" onClick={closeAction}>{revealed ? "Done" : "Cancel"}</Button>
              {!revealed && method !== "passkey" && <Button
                type="button"
                className={`rounded-full text-white ${action.type === "revoke" ? "bg-[#b14e38] hover:bg-[#943f2d]" : "bg-[#0aa468] hover:bg-[#087e58]"}`}
                disabled={(method === "password" && !secret) || (method === "email" && secret.length !== 6) || deviceRevealMutation.isPending}
                onClick={submitSecret}
              >{action.type === "reveal" ? "Show key" : `Revoke in ${REVOKE_SECONDS} s`}</Button>}
            </>}
        </div>
      </div>
    </section>}

    <section className="mt-6 rounded-3xl border border-[#dfe9e2] bg-[#f2f8f4] p-6">
      <h2 className="text-lg font-bold">Setting up the phone</h2>
      <ol className="mt-3 grid gap-2 text-sm leading-6 text-[#53635d]">
        <li>1. Install the Bingwa app on the phone with your Safaricom SIM.</li>
        <li>2. Open the app, choose Executor & pairing from the menu and paste the pairing key.</li>
        <li>3. Allow phone calls and notifications, and enable the USSD accessibility service.</li>
        <li>4. Keep the app installed — it checks for paid orders in the background.</li>
      </ol>
    </section>
  </SellerShell>;
}
