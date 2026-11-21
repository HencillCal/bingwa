import { useEffect, useState } from "react";
import { Save } from "lucide-react";
import { useAuth } from "@/_core/hooks/useAuth";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/Select";
import { SellerShell } from "@/components/SellerShell";
import { Field, SellerAccessShell } from "@/components/SellerAccessShell";

const statusOptions = [
  { value: "draft", label: "Draft — not accepting orders" },
  { value: "open", label: "Open — accepting orders" },
  { value: "paused", label: "Paused" },
];

export default function SellerTill() {
  const auth = useAuth();
  const isSeller = auth.user?.role === "seller";
  const dashboardQuery = trpc.seller.dashboard.useQuery(undefined, { enabled: isSeller });
  const storefrontMutation = trpc.seller.storefront.update.useMutation({ onSuccess: () => dashboardQuery.refetch() });
  const [storeName, setStoreName] = useState("");
  const [supportPhone, setSupportPhone] = useState("");
  const [tillNumber, setTillNumber] = useState("");
  const [c2bShortcode, setC2bShortcode] = useState("");
  const [storeStatus, setStoreStatus] = useState<"draft" | "open" | "paused">("draft");
  const [saved, setSaved] = useState(false);

  const store = dashboardQuery.data?.storefront;
  useEffect(() => {
    if (!store) return;
    setStoreName(store.name);
    setSupportPhone(store.supportPhone || "");
    setTillNumber(store.tillNumber || "");
    setC2bShortcode(store.c2bShortcode || "");
    setStoreStatus(store.status);
  }, [store]);

  if (!auth.isAuthenticated) return <SellerAccessShell title="Sign in to set your till" body="Set the M-Pesa till customers pay into." action="Sign in" onAction={() => { window.location.href = "/login"; }} secondary={{ label: "Create an account", href: "/signup" }} />;
  if (!isSeller) return <SellerAccessShell title="Seller access required" body="Complete seller onboarding before setting a till number." action="Open seller onboarding" onAction={() => { window.location.href = "/seller"; }} />;
  if (dashboardQuery.error) return <SellerAccessShell title="Seller access is not active" body={dashboardQuery.error.message} action="Review onboarding" onAction={() => { window.location.href = "/seller"; }} />;

  return <SellerShell title="Till & payments" subtitle="This is the M-Pesa till your customers pay into. Daraja secrets stay on the server — you only enter the public till number and shortcode.">
    <div className="grid gap-6 lg:grid-cols-[1.2fr_0.8fr]">
      <section className="rounded-3xl border border-[#dfe9e2] bg-white p-6 shadow-sm">
        <form className="grid gap-4" onSubmit={event => {
          event.preventDefault();
          setSaved(false);
          storefrontMutation.mutate({ name: storeName, supportPhone, tillNumber, c2bShortcode, status: storeStatus }, { onSuccess: () => setSaved(true) });
        }}>
          <Field label="Shop name" value={storeName} onChange={setStoreName} placeholder="Mwangaza Data" />
          <Field label="M-Pesa till number" value={tillNumber} onChange={setTillNumber} placeholder="123456" hint="The Buy Goods till number customers pay into." />
          <Field label="Daraja C2B shortcode (optional)" optional value={c2bShortcode} onChange={setC2bShortcode} placeholder="Same as till, if C2B registered" hint="Used to match incoming M-Pesa confirmations to orders. Leave blank if you have not registered C2B." />
          <Field label="Support phone" value={supportPhone} onChange={setSupportPhone} placeholder="0712 345 678" hint="Shown to customers if they need help." />
          <div className="grid gap-2 text-sm font-semibold text-[#31524a]">
            <span>Shop status</span>
            <Select ariaLabel="Shop status" value={storeStatus} onChange={value => setStoreStatus(value as typeof storeStatus)} options={statusOptions} />
          </div>
          <div className="flex items-center gap-3">
            <Button disabled={storefrontMutation.isPending} type="submit" className="rounded-full bg-[#0aa468] text-white hover:bg-[#087e58]"><Save className="size-4" /> Save till settings</Button>
            {saved && !storefrontMutation.isPending && <span className="text-xs font-semibold text-[#0b7a52]">Saved</span>}
          </div>
          {storefrontMutation.error && <p className="text-xs text-[#b14e38]">{storefrontMutation.error.message}</p>}
        </form>
      </section>
      <section className="rounded-3xl border border-[#dfe9e2] bg-[#f2f8f4] p-6">
        <h2 className="text-lg font-bold">How payment works</h2>
        <ol className="mt-4 grid gap-3 text-sm leading-6 text-[#53635d]">
          <li>1. Customer picks a plan and pays the exact price to your till.</li>
          <li>2. Daraja sends the confirmation to this server, not to the browser.</li>
          <li>3. The server matches the amount and reference, then queues a USSD job.</li>
          <li>4. Your paired executor phone dials the plan's USSD code.</li>
        </ol>
        <p className="mt-4 text-xs text-[#7b8983]">A payment is never marked complete from a browser response — only a verified Daraja confirmation counts.</p>
      </section>
    </div>
  </SellerShell>;
}
