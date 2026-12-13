import { useState } from "react";
import { RefreshCw, ShieldCheck, Smartphone } from "lucide-react";
import { useAuth } from "@/_core/hooks/useAuth";
import { SellerShell } from "@/components/SellerShell";
import { Select } from "@/components/Select";
import { SellerAccessShell } from "@/components/SellerAccessShell";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import type { DevicePermissionKey } from "@shared/sellerSettings";

// The website cannot check or grant Android permissions — it can only show
// the last state the executor phone itself reported (POST
// /api/device/permissions-report). A phone that never reported shows
// "Unknown" for every permission; that is honest, not a guess.
type PermissionRow = {
  key: DevicePermissionKey;
  title: string;
  breaks: string;
  howToGrant: string;
};

const PERMISSIONS: PermissionRow[] = [
  {
    key: "accessibility",
    title: "USSD accessibility service",
    breaks: "Without it the executor cannot read USSD results, so no paid order is ever dialled automatically.",
    howToGrant: "On the phone: Bingwa app → Settings → Accessibility service → Open settings, then turn on Bingwa.",
  },
  {
    key: "callPhone",
    title: "Phone calls",
    breaks: "Without it the phone cannot place the calls that run USSD codes.",
    howToGrant: "On the phone: Bingwa app → Settings → Permissions, or Android Settings → Apps → Bingwa → Permissions → Phone.",
  },
  {
    key: "sendSms",
    title: "SMS sending",
    breaks: "Without it every Bulk SMS recipient fails — campaigns queue but nothing is sent.",
    howToGrant: "On the phone: Bingwa app → Settings → Permissions, or Android Settings → Apps → Bingwa → Permissions → SMS.",
  },
  {
    key: "readPhoneState",
    title: "Phone state",
    breaks: "Without it the app cannot see your SIM lines, so it cannot pick the right line to dial on.",
    howToGrant: "On the phone: Bingwa app → Settings → Permissions, or Android Settings → Apps → Bingwa → Permissions → Phone.",
  },
  {
    key: "readPhoneNumbers",
    title: "Phone numbers",
    breaks: "Without it the app cannot read the phone's own number.",
    howToGrant: "On the phone: Bingwa app → Settings → Permissions, or Android Settings → Apps → Bingwa → Permissions → Phone.",
  },
  {
    key: "readContacts",
    title: "Contacts",
    breaks: "Without it Sync Contacts cannot read names from the phonebook.",
    howToGrant: "On the phone: Bingwa app → Device screen → Allow contacts access.",
  },
  {
    key: "readSms",
    title: "Read SMS",
    breaks: "Without it the phone cannot scan the inbox for missed M-PESA messages when the app opens.",
    howToGrant: "On the phone: Bingwa app → Device screen → Permissions → READ_SMS, or Android Settings → Apps → Bingwa → Permissions → SMS.",
  },
  {
    key: "receiveSms",
    title: "Receive SMS",
    breaks: "Without it new M-PESA messages and OFFERS texts are not seen as they arrive (the launch scan can still catch payment messages).",
    howToGrant: "On the phone: Bingwa app → Device screen → Permissions → RECEIVE_SMS, or Android Settings → Apps → Bingwa → Permissions → SMS.",
  },
  {
    key: "batteryUnrestricted",
    title: "Unrestricted battery",
    breaks: "Without it Android may stop the executor in the background and paid orders wait until you open the app.",
    howToGrant: "On the phone: Bingwa app → Setup checklist → Battery unrestricted → Fix, then choose Unrestricted.",
  },
  {
    key: "notifications",
    title: "Notifications",
    breaks: "Without it you cannot see executor progress. Dialling itself still works.",
    howToGrant: "On the phone: Bingwa app → Setup checklist → Notifications allowed → Fix.",
  },
];

const stateTone: Record<"granted" | "missing" | "unknown", string> = {
  granted: "bg-[#eaf6ef] text-[#15803d]",
  missing: "bg-[#fdf4f2] text-[#b34037]",
  unknown: "bg-[#f3f5f4] text-[#7b8a85]",
};

const stateLabel: Record<"granted" | "missing" | "unknown", string> = {
  granted: "Granted",
  missing: "Not granted",
  unknown: "Unknown",
};

function formatWhen(value: string | Date | null): string {
  if (!value) return "";
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleString();
}

export default function SellerPermissions() {
  const auth = useAuth();
  const isSeller = auth.user?.role === "seller" || auth.user?.role === "admin";
  const statusQuery = trpc.seller.storefront.devices.status.useQuery(undefined, { enabled: isSeller });
  const [selectedId, setSelectedId] = useState<number | null>(null);

  if (!auth.isAuthenticated) return <SellerAccessShell title="Sign in to see permissions" body="Permissions are reported by your executor phone." action="Sign in" onAction={() => { window.location.href = "/login"; }} secondary={{ label: "Create an account", href: "/signup" }} />;
  if (!isSeller) return <SellerAccessShell title="Seller access required" body="Complete seller onboarding before checking executor permissions." action="Open seller onboarding" onAction={() => { window.location.href = "/seller"; }} />;
  if (statusQuery.error) return <SellerAccessShell title="Seller access is not active" body={statusQuery.error.message} action="Review onboarding" onAction={() => { window.location.href = "/seller"; }} />;

  const devices = statusQuery.data ?? [];
  const selected = devices.find(device => device.id === selectedId) ?? devices[0] ?? null;
  const reported = selected?.permissionState ?? null;
  const grantedCount = reported ? PERMISSIONS.filter(row => reported[row.key] === true).length : 0;
  const reportedAt = selected?.permissionStateUpdatedAt ? formatWhen(selected.permissionStateUpdatedAt) : "";

  return <SellerShell title="Permissions" subtitle="What your executor phone is allowed to do. These states are reported by the phone itself — the website cannot check or grant Android permissions, so grant them on the phone.">
    {devices.length === 0 ? (
      <section className="rounded-3xl border border-[#dfe9e2] bg-white p-6 shadow-sm">
        <h2 className="text-lg font-bold">No executor phone paired yet</h2>
        <p className="mt-2 text-sm leading-6 text-[#66736f]">Pair a phone first. Once it checks in, its permissions appear here.</p>
        <Button type="button" className="mt-4 rounded-full bg-[#087e58] text-white hover:bg-[#065f43]" onClick={() => { window.location.href = "/seller/devices"; }}>
          <Smartphone className="size-4" /> Pair a phone
        </Button>
      </section>
    ) : (
      <>
        <div className="flex flex-wrap items-center gap-3">
          {devices.length > 1 && (
            <Select
              value={String(selected?.id ?? "")}
              onChange={value => setSelectedId(Number(value))}
              options={devices.map(device => ({ value: String(device.id), label: device.label }))}
              ariaLabel="Executor phone"
              className="w-56"
            />
          )}
          <Button type="button" variant="outline" className="rounded-full" disabled={statusQuery.isFetching} onClick={() => statusQuery.refetch()}>
            <RefreshCw className="size-4" /> {statusQuery.isFetching ? "Refreshing…" : "Refresh"}
          </Button>
          <p className="text-xs text-[#7b8a85]">
            {reported
              ? `Last reported by the phone ${reportedAt}. Refresh re-reads that report — to send a fresh one, open the Bingwa app on the phone.`
              : "This phone has not reported its permissions yet — open the Bingwa app on the phone and it reports when it checks in."}
          </p>
        </div>

        {selected && (
          <section className="mt-4 rounded-3xl border border-[#dfe9e2] bg-white p-6 shadow-sm">
            <div className="flex flex-wrap items-center gap-3">
              <span className="grid size-10 place-items-center rounded-xl bg-[#eef7f1] text-[#087e58]"><ShieldCheck className="size-4" /></span>
              <div className="flex-1">
                <h2 className="text-lg font-bold">{selected.label}</h2>
                <p className="text-xs text-[#66736f]">
                  {selected.status}{selected.phoneNumber ? ` · ${selected.phoneNumber}` : ""}{selected.lastSeenAt ? ` · last seen ${formatWhen(selected.lastSeenAt)}` : " · never connected"}
                </p>
              </div>
              <span className="rounded-full bg-[#eef7f1] px-3 py-1 text-xs font-bold text-[#0d6b5d]">
                {reported ? `${grantedCount} of ${PERMISSIONS.length} granted` : "Nothing reported yet"}
              </span>
            </div>

            <div className="mt-5 grid gap-2">
              {PERMISSIONS.map(row => {
                const value = reported?.[row.key] ?? null;
                const state = value === true ? "granted" : value === false ? "missing" : "unknown";
                return <div key={row.key} className="rounded-2xl border border-[#e4ece6] p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="font-bold">{row.title}</p>
                    <span className={`rounded-full px-2.5 py-1 text-xs font-bold ${stateTone[state]}`}>{stateLabel[state]}</span>
                  </div>
                  <p className="mt-1 text-sm leading-6 text-[#66736f]">{row.breaks}</p>
                  {state !== "granted" && <p className="mt-1 text-xs leading-5 text-[#5f7168]">How to grant: {row.howToGrant}</p>}
                </div>;
              })}
            </div>
            <p className="mt-4 text-xs leading-5 text-[#5f7168]">
              The executor does not use draw-over-apps (overlay) permission — it never draws over other apps — so it is not listed here.
            </p>
          </section>
        )}
      </>
    )}
  </SellerShell>;
}
