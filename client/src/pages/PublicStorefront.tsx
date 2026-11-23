import { useMemo, useState } from "react";
import { ArrowLeft, CheckCircle2, ChevronRight, Clock3, MessageCircle, Phone, Search, Smartphone } from "lucide-react";
import { useRoute } from "wouter";
import { Button } from "@/components/ui/button";
import { trpc } from "@/lib/trpc";
import { normalizeKenyanPhone } from "@shared/authRules";

const primaryCategories = ["Data", "Minutes", "SMS"] as const;

// Sellers label plans freely ("Hourly Data", "Night Bundles", "Calls"), so plans
// are grouped by meaning instead of requiring an exact category match.
function categoryGroup(category: string) {
  const label = category.trim().toLowerCase();
  if (label.includes("sms")) return "SMS";
  if (label.includes("minute") || label.includes("call") || label.includes("voice")) return "Minutes";
  if (label.includes("data") || /\b(gb|mb)\b/.test(label)) return "Data";
  return category.trim() || "Other";
}

export default function PublicStorefront() {
  const [, params] = useRoute("/store/:slug");
  const slug = params?.slug || "";
  const catalogueQuery = trpc.publicV1.storefront.catalogue.useQuery({ slug }, { enabled: Boolean(slug) });
  const cardsQuery = trpc.publicV1.storefront.cards.useQuery({ slug }, { enabled: Boolean(slug) });
  const checkoutMutation = trpc.publicV1.checkout.createOrder.useMutation();
  const stkMutation = trpc.publicV1.checkout.initiateStkPush.useMutation();
  const [category, setCategory] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [selectedOfferId, setSelectedOfferId] = useState<number | null>(null);
  const [payingPhone, setPayingPhone] = useState("");
  const [receivingPhone, setReceivingPhone] = useState("");
  const [sameNumber, setSameNumber] = useState(false);
  const [reference, setReference] = useState<string | null>(null);
  const [idempotencyKey] = useState(() => `web-${slug}-${Date.now()}-${Math.random().toString(36).slice(2)}`);
  const offers = catalogueQuery.data || [];
  const storefront = offers[0]?.storefront;
  const cards = cardsQuery.data || [];
  const selected = offers.find(row => row.offer.id === selectedOfferId);
  const statusQuery = trpc.publicV1.orders.status.useQuery({ reference: reference || "pending" }, { enabled: Boolean(reference), refetchInterval: reference ? 3000 : false });
  const visibleOffers = useMemo(() => {
    const query = search.trim().toLowerCase();
    return offers.filter(row => categoryGroup(row.product.category) === category && (!query || [row.product.name, row.product.category, row.product.value, row.product.validity].some(value => value.toLowerCase().includes(query))));
  }, [offers, category, search]);
  const groups = useMemo(() => {
    const present = Array.from(new Set(offers.map(row => categoryGroup(row.product.category))));
    if (present.length === 0) return [...primaryCategories];
    return present.sort((a, b) => {
      const ai = primaryCategories.indexOf(a as (typeof primaryCategories)[number]);
      const bi = primaryCategories.indexOf(b as (typeof primaryCategories)[number]);
      if (ai !== bi) return (ai === -1 ? 99 : ai) - (bi === -1 ? 99 : bi);
      return a.localeCompare(b);
    });
  }, [offers]);
  const receiving = sameNumber ? payingPhone : receivingPhone;
  const ready = Boolean(selected && normalizeKenyanPhone(payingPhone) && normalizeKenyanPhone(receiving));
  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!selected || !ready) return;
    checkoutMutation.mutate({ storefrontSlug: slug, offerId: selected.offer.id, quantity: 1, payingPhone, receivingPhone: receiving, idempotencyKey }, {
      onSuccess: result => {
        if (!result.reference) return;
        setReference(result.reference);
        stkMutation.mutate({ reference: result.reference });
      },
    });
  };
  const countFor = (item: string) => offers.filter(row => categoryGroup(row.product.category) === item).length;

  return <div className="min-h-screen bg-[#f7f9f7] text-[#172321]"><StoreHeader title={storefront?.name} /><main className="mx-auto max-w-6xl px-4 py-6 sm:px-8 sm:py-10"><section className="rounded-[28px] border border-[#dfeae3] bg-white shadow-sm"><div className="flex flex-col gap-5 border-b border-[#edf1ee] px-5 py-5 sm:flex-row sm:items-center sm:justify-between sm:px-7"><div className="flex items-center gap-3"><div className="flex size-12 items-center justify-center rounded-full bg-[#0aa468] text-lg font-bold text-white">{storefront?.name?.slice(0, 2).toUpperCase() || "MB"}</div><div><h1 className="text-xl font-bold tracking-[-0.03em]">{storefront?.name || "Mobile bundles"}</h1><p className="text-xs text-[#6b7b73]">Choose a plan, enter your numbers and pay by M-Pesa</p></div></div><div className="flex flex-wrap gap-3 text-xs text-[#5f7168]"><span className="inline-flex items-center gap-1.5"><Phone className="size-3.5 text-[#0aa468]" /> {storefront?.supportPhone || "Support available"}</span><span className="inline-flex items-center gap-1.5"><Smartphone className="size-3.5 text-[#0aa468]" /> Till {storefront?.tillNumber || "configured by seller"}</span></div></div>
{category === null ? (catalogueQuery.isLoading
  ? <p className="px-5 py-16 text-center text-sm text-[#6b7b73] sm:px-7">Loading plans…</p>
  : offers.length === 0
    ? <section className="px-5 py-16 text-center sm:px-7"><h2 className="text-xl font-bold">This shop is not showing plans yet</h2><p className="mx-auto mt-2 max-w-md text-sm leading-6 text-[#6b7b73]">The seller has not opened their shop or has not added plans. Please check the link again later or contact the seller.</p></section>
    : <CategoryHome categories={groups} cards={cards} countFor={countFor} onSelect={setCategory} />) : <div className="grid gap-0 lg:grid-cols-[minmax(0,1fr)_340px]"><section className="px-5 py-5 sm:px-7"><div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#edf1ee] pb-4"><button type="button" onClick={() => { setCategory(null); setSelectedOfferId(null); }} className="text-sm font-semibold text-[#087e58]">← All plan types</button><span className="rounded-full bg-[#dff7e8] px-3 py-1.5 text-xs font-bold text-[#087c57]">{category} plans</span></div><div className="relative mt-5 max-w-2xl"><Search className="absolute left-4 top-1/2 size-4 -translate-y-1/2 text-[#86968e]" /><input value={search} onChange={event => setSearch(event.target.value)} placeholder={`Search all ${category} plans...`} className="h-11 w-full rounded-xl border-0 bg-[#1e2d3d] pl-11 pr-4 text-sm text-white outline-none placeholder:text-[#a6b1ba] focus:ring-2 focus:ring-[#0aa468]" /></div>{catalogueQuery.isLoading && <p className="py-10 text-sm text-[#6b7b73]">Loading {category} plans...</p>}{catalogueQuery.error && <p className="py-10 text-sm text-[#b14e38]">This storefront is not available right now.</p>}{!catalogueQuery.isLoading && visibleOffers.length === 0 && <p className="py-10 text-sm text-[#6b7b73]">No {category} plans match your search.</p>}<div className="mt-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{visibleOffers.map(row => { const isSelected = selectedOfferId === row.offer.id; return <button key={row.offer.id} type="button" onClick={() => setSelectedOfferId(row.offer.id)} className={`group flex flex-col text-left rounded-2xl border bg-white p-4 transition hover:-translate-y-0.5 hover:border-[#0aa468] hover:shadow-md ${isSelected ? "border-[#08a66b] ring-2 ring-[#08a66b]/20" : "border-[#e4ebe6]"}`}><p className="text-xs font-bold uppercase tracking-[0.12em] text-[#129463]">{row.product.category}</p><h2 className="mt-2 min-h-10 text-base font-bold leading-5">{row.product.name}</h2><p className="mt-1 text-xs text-[#718078]">{row.product.value} · valid {row.product.validity}</p><p className="mt-4 text-lg font-extrabold text-[#087e58]">KES {row.offer.priceKes.toLocaleString()}</p><span className={`mt-3 inline-flex w-full items-center justify-center gap-1.5 rounded-xl px-3 py-2.5 text-sm font-bold transition ${isSelected ? "bg-[#08a66b] text-white" : "bg-[#e9f7ee] text-[#087c57] group-hover:bg-[#0aa468] group-hover:text-white"}`}>{isSelected ? "Selected" : "Choose this plan"}<ChevronRight className="size-4" /></span></button>; })}</div></section><aside className="border-t border-[#edf1ee] bg-[#fbfdfb] px-5 py-5 sm:px-7 lg:border-l lg:border-t-0">{reference ? <PaymentState reference={reference} selected={selected} status={statusQuery.data} stkMutation={stkMutation} /> : <CheckoutForm selected={selected} payingPhone={payingPhone} setPayingPhone={setPayingPhone} receivingPhone={receivingPhone} setReceivingPhone={setReceivingPhone} sameNumber={sameNumber} setSameNumber={setSameNumber} storefront={storefront} ready={ready} submit={submit} pending={checkoutMutation.isPending} error={checkoutMutation.error?.message} />}</aside></div>}</section></main></div>;
}

function StoreHeader({ title }: { title?: string }) {
  const goBack = () => {
    if (window.history.length > 1) window.history.back();
    else window.location.href = "/";
  };
  return <header className="sticky top-0 z-30 border-b border-[#e7ebe8] bg-white">
    <div className="mx-auto flex h-14 max-w-6xl items-center gap-3 px-4 sm:px-8">
      <button type="button" onClick={goBack} aria-label="Go back" className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl border border-[#e2e6e3] bg-white px-3 text-sm font-semibold text-[#3f544d] transition hover:bg-[#f3f5f4]">
        <ArrowLeft className="size-4" /> Back
      </button>
      <p className="min-w-0 flex-1 truncate text-center text-sm font-bold sm:text-base">{title || "Mobile bundles"}</p>
      <span className="size-[74px] shrink-0 sm:size-[86px]" aria-hidden />
    </div>
  </header>;
}

function CategoryHome({ categories, cards, countFor, onSelect }: { categories: readonly string[]; cards: any[]; countFor: (category: string) => number; onSelect: (category: string) => void }) { return <section className="px-5 py-7 sm:px-7"><div className="max-w-2xl"><p className="text-xs font-bold uppercase tracking-[0.16em] text-[#0b9563]">What do you need?</p><h2 className="mt-2 text-3xl font-extrabold tracking-[-0.04em]">Choose a plan type</h2><p className="mt-2 text-sm leading-6 text-[#6b7b73]">Tap a plan type to see every available plan in that category.</p></div><div className="mt-7 grid gap-4 md:grid-cols-3">{categories.map(category => { const card = cards.find(item => categoryGroup(item.category) === category); return <button key={category} type="button" onClick={() => onSelect(category)} className="group min-h-44 rounded-3xl border border-[#dfeae3] bg-gradient-to-br from-white to-[#f0fbf4] p-5 text-left transition hover:-translate-y-1 hover:border-[#0aa468] hover:shadow-lg"><div className="flex items-start justify-between"><span className="rounded-full bg-[#dff7e8] px-3 py-1 text-xs font-bold uppercase tracking-[0.12em] text-[#087c57]">{category}</span><ChevronRight className="size-5 text-[#0aa468] transition group-hover:translate-x-1" /></div><h3 className="mt-6 text-xl font-extrabold">{card?.title || `Buy ${category}`}</h3><p className="mt-2 min-h-10 text-sm leading-5 text-[#60726a]">{card?.description || `Browse all available ${category.toLowerCase()} plans and choose what fits you.`}</p><p className="mt-4 text-xs font-bold text-[#087e58]">{countFor(category)} plan{countFor(category) === 1 ? "" : "s"} available</p></button>; })}</div></section>; }

function CheckoutForm({ selected, payingPhone, setPayingPhone, receivingPhone, setReceivingPhone, sameNumber, setSameNumber, storefront, ready, submit, pending, error }: any) { return <form onSubmit={submit} className="grid gap-4"><div><p className="text-xs font-bold uppercase tracking-[0.12em] text-[#129463]">Selected plan</p><h2 className="mt-2 text-xl font-bold">{selected?.product.name || "Click a plan to buy"}</h2><p className="mt-1 text-sm text-[#6b7b73]">{selected ? `KES ${selected.offer.priceKes.toLocaleString()} · ${selected.product.validity}` : "Choose a plan from the list."}</p></div>{selected && <><label className="grid gap-1.5 text-xs font-bold text-[#40564c]">Number paying by M-Pesa<input required value={payingPhone} onChange={event => setPayingPhone(event.target.value)} placeholder="0712 345 678" className="h-11 rounded-xl border border-[#d9e5dd] bg-white px-3 text-sm font-normal outline-none focus:border-[#0aa468]" /></label><label className="flex items-center gap-2 text-xs text-[#617169]"><input type="checkbox" checked={sameNumber} onChange={event => setSameNumber(event.target.checked)} /> Send package to the paying number</label>{!sameNumber && <label className="grid gap-1.5 text-xs font-bold text-[#40564c]">Number receiving the package<input required value={receivingPhone} onChange={event => setReceivingPhone(event.target.value)} placeholder="0798 765 432" className="h-11 rounded-xl border border-[#d9e5dd] bg-white px-3 text-sm font-normal outline-none focus:border-[#0aa468]" /></label>}<div className="rounded-xl bg-[#eaf8ef] p-3 text-xs leading-5 text-[#4d6b5a]"><span className="font-bold text-[#087e58]">Pay to Till {storefront?.tillNumber || "seller till"}</span><br />The M-Pesa prompt will be sent to the paying number.</div>{error && <p className="text-xs text-[#b14e38]">{error}</p>}<Button disabled={!ready || pending} type="submit" className="h-12 rounded-xl bg-[#0aa468] text-base font-bold text-white hover:bg-[#087e58]">{pending ? "Sending payment prompt..." : "Pay now"}<ChevronRight className="size-5" /></Button><p className="text-center text-[11px] leading-4 text-[#89988f]">Enter your M-Pesa PIN on your phone. Never share it here.</p></>}</form>; }

function PaymentState({ reference, selected, status, stkMutation }: { reference: string; selected: any; status: any; stkMutation: any }) { const paid = status?.status === "PAID" || status?.paymentState === "SUCCESS" || status?.payment?.state === "SUCCESS"; const fulfilled = status?.fulfillmentStatus === "SUCCESS" || status?.status === "FULFILLED"; const promptFailed = Boolean(stkMutation.error) || stkMutation.data?.status === "NOT_CONFIGURED" || stkMutation.data?.status === "FAILED"; const promptStarting = stkMutation.isPending; const promptSent = !promptFailed && !promptStarting && (stkMutation.data?.status === "PENDING" || status?.payment?.state === "PENDING" || paid); return <div className="rounded-2xl border border-[#bfe8ca] bg-white p-5 shadow-sm">{fulfilled || paid ? <CheckCircle2 className="size-9 text-[#0aa468]" /> : promptFailed ? <MessageCircle className="size-9 text-[#b14e38]" /> : <Clock3 className="size-9 text-[#d58a18]" />}<h2 className="mt-4 text-xl font-bold">{fulfilled ? "Package sent" : paid ? "Payment successful" : promptFailed ? "Payment prompt not sent" : promptStarting ? "Sending payment prompt..." : promptSent ? "Check your phone" : "Preparing payment"}</h2><p className="mt-2 text-sm leading-6 text-[#60726a]">{fulfilled ? "Your package has been sent to the receiving number." : paid ? "Your payment has been confirmed. Your package is now being prepared." : promptFailed ? "The payment request could not be started. Please check the seller's Daraja setup or try again." : promptStarting ? "Please wait while we send the M-Pesa prompt." : promptSent ? "Your M-Pesa prompt has been sent. Enter your PIN on the phone to pay." : "Your order was created. We are preparing the payment request."}</p><div className="mt-5 grid gap-2 rounded-xl bg-[#eaf8ef] p-3 text-xs text-[#4d6b5a]"><span>Payment: <strong>{paid ? "Success" : promptFailed ? "Not started" : "Waiting for confirmation"}</strong></span><span>Order reference: <strong>{reference}</strong></span></div>{stkMutation.data?.message && !paid && <p className="mt-4 text-xs text-[#60726a]">{stkMutation.data.message}</p>}{stkMutation.error && <p className="mt-4 text-xs text-[#b14e38]">{stkMutation.error.message}</p>}<a href={`/order/status?reference=${reference}`} className="mt-5 inline-flex w-full items-center justify-center rounded-xl border border-[#b9dfc4] px-4 py-3 text-sm font-bold text-[#087e58]">View full order status</a></div>; }
