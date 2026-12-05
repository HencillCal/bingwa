import { useState } from "react";
import { Check, ExternalLink, Plus } from "lucide-react";
import { useAuth } from "@/_core/hooks/useAuth";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/Select";
import { SellerShell } from "@/components/SellerShell";
import { ShopLinkCard } from "@/components/ShopLinkCard";
import { Field, SellerAccessShell } from "@/components/SellerAccessShell";

const categoryOptions = [
  { value: "Data", label: "Data bundles" },
  { value: "Minutes", label: "Call minutes" },
  { value: "SMS", label: "SMS bundles" },
];

const emptyPackage = { category: "Data", name: "", value: "", validity: "", description: "", priceKes: "", available: true };
type PackageDraft = typeof emptyPackage;

export default function SellerShop() {
  const auth = useAuth();
  const isSeller = auth.user?.role === "seller" || auth.user?.role === "admin";
  const dashboardQuery = trpc.seller.dashboard.useQuery(undefined, { enabled: isSeller });
  const catalogueQuery = trpc.seller.catalogue.list.useQuery(undefined, { enabled: isSeller });
  const cardsQuery = trpc.seller.storefront.cards.list.useQuery(undefined, { enabled: isSeller });
  const createMutation = trpc.seller.catalogue.create.useMutation({ onSuccess: () => { catalogueQuery.refetch(); setNewPackage(emptyPackage); } });
  const updateMutation = trpc.seller.catalogue.update.useMutation({ onSuccess: () => catalogueQuery.refetch() });
  const cardMutation = trpc.seller.storefront.cards.save.useMutation({ onSuccess: () => cardsQuery.refetch() });
  const [newPackage, setNewPackage] = useState<PackageDraft>(emptyPackage);
  const [edits, setEdits] = useState<Record<number, { priceKes: string; available: boolean }>>({});
  const [cardDraft, setCardDraft] = useState({ category: "Data" as "Data" | "Minutes" | "SMS", title: "", description: "", active: true });

  if (!auth.isAuthenticated) return <SellerAccessShell title="Sign in to manage your shop" body="Add the packages customers see and pay for." action="Sign in" onAction={() => { window.location.href = "/login"; }} secondary={{ label: "Create an account", href: "/signup" }} />;
  if (!isSeller) return <SellerAccessShell title="Seller access required" body="Complete seller onboarding before managing your shop." action="Open seller onboarding" onAction={() => { window.location.href = "/seller"; }} />;
  if (dashboardQuery.error) return <SellerAccessShell title="Seller access is not active" body={dashboardQuery.error.message} action="Review onboarding" onAction={() => { window.location.href = "/seller"; }} />;

  const catalogue = catalogueQuery.data ?? [];
  const storefront = dashboardQuery.data?.storefront;
  const submitNew = (event: React.FormEvent) => { event.preventDefault(); createMutation.mutate({ ...newPackage, priceKes: Number(newPackage.priceKes), description: newPackage.description || null }); };
  const submitCard = (event: React.FormEvent) => { event.preventDefault(); cardMutation.mutate({ ...cardDraft, description: cardDraft.description || null }); };

  return <SellerShell
    title="Your shop"
    subtitle="These are the simple packages customers see and pay for. For USSD fulfilment plans with auto-retry, use Data plans."
    actions={storefront && <a href={`/store/${storefront.slug}`} className="inline-flex items-center gap-2 rounded-full border border-[#b9d6c4] px-5 py-3 text-sm font-bold text-[#0d6b5d] hover:bg-[#eef7f1]"><ExternalLink className="size-4" /> View customer shop</a>}
  >
    <div className="mb-6">
      <ShopLinkCard slug={storefront?.slug} name={storefront?.name} status={storefront?.status} compact />
    </div>

    <div className="grid gap-6 lg:grid-cols-[0.8fr_1.2fr]">
      <div className="grid gap-6">
        <section className="rounded-3xl border border-[#dfe9e2] bg-white p-6 shadow-sm">
          <h2 className="text-lg font-bold">Add a package</h2>
          <p className="mt-2 text-sm text-[#66736f]">Customers see these cards in your shop and pay the price you set.</p>
          <form className="mt-5 grid gap-4" onSubmit={submitNew}>
            <div className="grid gap-2 text-sm font-semibold text-[#31524a]">
              <span>Type</span>
              <Select ariaLabel="Package type" value={newPackage.category} onChange={value => setNewPackage({ ...newPackage, category: value })} options={categoryOptions} />
            </div>
            <Field label="Package name" value={newPackage.name} onChange={value => setNewPackage({ ...newPackage, name: value })} placeholder="1.5GB valid 24hrs" />
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Amount" value={newPackage.value} onChange={value => setNewPackage({ ...newPackage, value })} placeholder="1.5GB" />
              <Field label="Validity" value={newPackage.validity} onChange={value => setNewPackage({ ...newPackage, validity: value })} placeholder="24 hours" />
            </div>
            <Field label="Price in KES" value={newPackage.priceKes} onChange={value => setNewPackage({ ...newPackage, priceKes: value })} placeholder="110" type="number" />
            <label className="flex items-center gap-2 text-sm text-[#53635d]"><input type="checkbox" checked={newPackage.available} onChange={event => setNewPackage({ ...newPackage, available: event.target.checked })} /> Show this package in my shop</label>
            <Button disabled={createMutation.isPending} type="submit" className="rounded-full bg-[#0aa468] text-white hover:bg-[#087e58] sm:w-fit">{createMutation.isPending ? "Adding…" : "Add package"}</Button>
            {createMutation.error && <p className="text-xs text-[#b14e38]">{createMutation.error.message}</p>}
          </form>
        </section>

        <section className="rounded-3xl border border-[#dfe9e2] bg-white p-6 shadow-sm">
          <h2 className="text-lg font-bold">Shop plan cards</h2>
          <p className="mt-2 text-sm text-[#66736f]">The first cards a customer sees. They tap one to open every plan in that category.</p>
          <form className="mt-5 grid gap-4" onSubmit={submitCard}>
            <div className="grid gap-2 text-sm font-semibold text-[#31524a]">
              <span>Plan type</span>
              <Select ariaLabel="Plan card type" value={cardDraft.category} onChange={value => setCardDraft({ ...cardDraft, category: value as typeof cardDraft.category })} options={categoryOptions} />
            </div>
            <Field label="Card headline" value={cardDraft.title} onChange={value => setCardDraft({ ...cardDraft, title: value })} placeholder="Affordable daily data" />
            <label className="grid gap-2 text-sm font-semibold text-[#31524a]">Card description
              <textarea required value={cardDraft.description} onChange={event => setCardDraft({ ...cardDraft, description: event.target.value })} placeholder="Choose from all my daily and weekly bundles." className="min-h-20 rounded-xl border border-[#d7e3dc] p-3 font-normal outline-none focus:border-[#0aa468]" />
            </label>
            <label className="flex items-center gap-2 text-sm text-[#53635d]"><input type="checkbox" checked={cardDraft.active} onChange={event => setCardDraft({ ...cardDraft, active: event.target.checked })} /> Show this card</label>
            <Button disabled={cardMutation.isPending} type="submit" className="rounded-full bg-[#0aa468] text-white hover:bg-[#087e58] sm:w-fit">{cardMutation.isPending ? "Saving…" : "Save plan card"}</Button>
            {cardMutation.error && <p className="text-xs text-[#b14e38]">{cardMutation.error.message}</p>}
          </form>
          <div className="mt-5 grid gap-2">{(cardsQuery.data || []).map(card => <div key={card.category} className="rounded-2xl border border-[#e4ece6] p-4"><p className="text-xs font-bold uppercase tracking-[0.12em] text-[#0b9563]">{card.category}</p><p className="mt-2 font-bold">{card.title}</p><p className="mt-1 text-xs text-[#66736f]">{card.description}</p></div>)}</div>
        </section>
      </div>

      <section className="rounded-3xl border border-[#dfe9e2] bg-white p-6 shadow-sm">
        <div className="flex items-center justify-between">
          <div><h2 className="text-lg font-bold">Your packages</h2><p className="mt-2 text-sm text-[#66736f]">Change prices or hide a package at any time.</p></div>
          <span className="text-xs text-[#7b8983]">{catalogue.length} listed</span>
        </div>
        <div className="mt-5 grid gap-3">
          {catalogue.length === 0
            ? <p className="rounded-2xl border border-dashed border-[#bfd4c8] p-8 text-center text-sm text-[#66736f]">Add your first package.</p>
            : catalogue.map(row => {
              const edit = edits[row.product.id] || { priceKes: String(row.offer.priceKes), available: row.offer.available };
              return <div key={row.product.id} className="rounded-2xl border border-[#e4ece6] p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div><p className="text-xs font-bold uppercase tracking-[0.14em] text-[#0b9563]">{row.product.category}</p><h3 className="mt-1 font-bold">{row.product.name}</h3><p className="mt-1 text-sm text-[#66736f]">{row.product.value} · {row.product.validity}</p></div>
                  <div className="flex flex-wrap items-center gap-3">
                    <label className="text-sm text-[#53635d]">KES <input type="number" min="1" value={edit.priceKes} onChange={event => setEdits({ ...edits, [row.product.id]: { ...edit, priceKes: event.target.value } })} className="h-10 w-24 rounded-xl border border-[#d7e3dc] px-3 font-semibold outline-none focus:border-[#0aa468]" /></label>
                    <label className="flex items-center gap-2 text-sm text-[#53635d]"><input type="checkbox" checked={edit.available} onChange={event => setEdits({ ...edits, [row.product.id]: { ...edit, available: event.target.checked } })} /> Visible</label>
                    <Button type="button" variant="outline" className="rounded-full border-[#b9d6c4] text-[#0d6b5d]" onClick={() => updateMutation.mutate({ productId: row.product.id, category: row.product.category, name: row.product.name, value: row.product.value, validity: row.product.validity, description: row.product.description, ussdCode: row.offer.ussdCode, referencePriceKes: row.offer.referencePriceKes, paymentMode: row.offer.paymentMode, executeSim: row.offer.executeSim, notificationSim: row.offer.notificationSim, autoRetry: row.offer.autoRetry, autoRetryMax: row.offer.autoRetryMax, pointsEnabled: row.offer.pointsEnabled, priceKes: Number(edit.priceKes), available: edit.available })}><Check className="size-4" /> Save</Button>
                  </div>
                </div>
              </div>;
            })}
        </div>
        {updateMutation.error && <p className="mt-3 text-xs text-[#b14e38]">{updateMutation.error.message}</p>}
      </section>
    </div>
  </SellerShell>;
}
