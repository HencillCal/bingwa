import { useMemo, useState } from "react";
import { Check, CircleAlert, Clock3, Database, ExternalLink, Inbox, KeyRound, Lightbulb, LogIn, Mail, Package, PauseCircle, Phone, Plus, ReceiptText, Save, Search, Send, ShieldCheck, Store, Trash2, X } from "lucide-react";
import { startGoogleLogin, googleConfigured } from "@/const";
import { useAuth } from "@/_core/hooks/useAuth";
import { trpc } from "@/lib/trpc";
import { SiteHeader } from "@/components/SiteHeader";
import { BackButton } from "@/components/BackButton";
import { Select } from "@/components/Select";
import { Button } from "@/components/ui/button";

type ShopStatus = "draft" | "open" | "paused";
type AccountRole = "user" | "seller" | "admin";

type SellerRow = {
  userId: number;
  name: string | null;
  email: string | null;
  username: string | null;
  role: AccountRole;
  passwordSet: boolean;
  createdAt: string | Date;
  lastSignedIn: string | Date;
  membershipStatus: "active" | "suspended" | null;
  storefrontId: number | null;
  slug: string | null;
  shopName: string | null;
  supportPhone: string | null;
  contactEmail: string | null;
  notificationPhone: string | null;
  tillNumber: string | null;
  shopStatus: ShopStatus | null;
  planCount: number;
  orderCount: number;
};

type Draft = {
  name: string;
  shopName: string;
  supportPhone: string;
  notificationPhone: string;
  contactEmail: string;
  shopStatus: ShopStatus;
  membershipStatus: "active" | "suspended";
  role: "seller" | "admin";
};

function formatDate(value: string | Date | null | undefined) {
  if (!value) return "—";
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleDateString("en-KE", { day: "numeric", month: "short", year: "numeric" });
}

function shopPill(status: ShopStatus | null) {
  if (status === "open") return { label: "Open", className: "bg-[#eaf6ee] text-[#0b7a52]", dot: "bg-[#087e58]" };
  if (status === "paused") return { label: "Paused", className: "bg-[#fff7df] text-[#80651f]", dot: "bg-[#d29b1f]" };
  if (status === "draft") return { label: "Draft", className: "bg-[#eef1f0] text-[#53635d]", dot: "bg-[#9aa9a3]" };
  return { label: "No shop", className: "bg-[#f4f0ee] text-[#8a6a5f]", dot: "bg-[#c9a99e]" };
}

function googleSignInAvailable() {
  if (typeof window === "undefined") return false;
  return googleConfigured();
}

function TextField({ label, value, onChange, placeholder, disabled, hint }: { label: string; value: string; onChange: (value: string) => void; placeholder?: string; disabled?: boolean; hint?: string }) {
  return <label className="grid gap-1.5 text-sm">
    <span className="font-semibold text-[#2b3f39]">{label}</span>
    <input value={value} onChange={event => onChange(event.target.value)} placeholder={placeholder} disabled={disabled} className="h-11 rounded-xl border border-[#cfe0d6] bg-white px-3 text-sm text-[#172321] outline-none focus:border-[#087e58] focus:ring-2 focus:ring-[#087e58]/30 disabled:bg-[#f4f8f5] disabled:text-[#8b9892]" />
    {hint && <span className="text-[11px] leading-4 text-[#8b9892]">{hint}</span>}
  </label>;
}

function SelectField({ label, value, onChange, options, disabled, hint }: { label: string; value: string; onChange: (value: string) => void; options: { value: string; label: string }[]; disabled?: boolean; hint?: string }) {
  return <label className="grid gap-1.5 text-sm">
    <span className="font-semibold text-[#2b3f39]">{label}</span>
    <Select value={value} onChange={onChange} options={options} disabled={disabled} ariaLabel={label} />
    {hint && <span className="text-[11px] leading-4 text-[#8b9892]">{hint}</span>}
  </label>;
}


function SupportInbox() {
  const messagesQuery = trpc.admin.supportMessages.useQuery();
  const [filter, setFilter] = useState<"all" | "contact" | "suggestion">("all");
  const [replyDrafts, setReplyDrafts] = useState<Record<number, string>>({});
  const [repliedId, setRepliedId] = useState<number | null>(null);
  const replyMutation = trpc.admin.replySupportMessage.useMutation({
    onSuccess: (_data, variables) => {
      setRepliedId(variables.messageId);
      setReplyDrafts(current => ({ ...current, [variables.messageId]: "" }));
      messagesQuery.refetch();
    },
  });
  const statusMutation = trpc.admin.setSupportMessageStatus.useMutation({ onSuccess: () => messagesQuery.refetch() });
  const rows = messagesQuery.data ?? [];
  const newCount = rows.filter(({ message }) => message.status === "new").length;
  const visible = rows.filter(({ message }) => filter === "all" || message.kind === filter);
  const statusPill = (status: string) =>
    status === "new" ? "bg-[#eaf6ee] text-[#0b7a52]"
    : status === "replied" ? "bg-[#eef4ef] text-[#31524a]"
    : status === "closed" ? "bg-[#f4f0ee] text-[#8a6a5f]"
    : "bg-[#fff7df] text-[#80651f]";
  return <section className="mt-8">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 className="inline-flex items-center gap-2 text-xl font-semibold"><Inbox className="size-5 text-[#0d6b5d]" /> Messages &amp; suggestions{newCount > 0 && <span className="rounded-full bg-[#087e58] px-2.5 py-0.5 text-xs font-bold text-white">{newCount} new</span>}</h2>
      <div className="flex gap-2">
        {(["all", "contact", "suggestion"] as const).map(option =>
          <button key={option} type="button" onClick={() => setFilter(option)}
            className={`rounded-full px-4 py-2 text-sm font-bold capitalize ${filter === option ? "bg-[#0d6b5d] text-white" : "border border-[#cfe0d6] bg-white text-[#0d6b5d] hover:bg-[#eef7f1]"}`}>
            {option === "all" ? "All" : option === "contact" ? "Contact" : "Suggestions"}
          </button>)}
      </div>
    </div>
    {messagesQuery.isLoading
      ? <p className="mt-5 text-sm text-[#66736f]">Loading messages…</p>
      : visible.length === 0
        ? <div className="mt-5 rounded-3xl border border-dashed border-[#cfe0d6] bg-white p-8 text-center text-sm text-[#66736f]">No {filter === "all" ? "messages" : filter === "contact" ? "contact messages" : "suggestions"} yet. When a seller writes from Support &amp; Help, it lands here and in your Gmail.</div>
        : <div className="mt-5 space-y-4">{visible.map(({ message, sender, storefront }) => <article key={message.id} className="rounded-3xl border border-[#dfe7e2] bg-white p-6 shadow-sm">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-[#eef4ef] px-3 py-1.5 text-xs font-bold text-[#31524a]">
                {message.kind === "suggestion" ? <Lightbulb className="size-3.5" /> : <Mail className="size-3.5" />}
                {message.kind === "suggestion" ? "Suggestion" : "Contact"}
              </span>
              <span className={`rounded-full px-3 py-1.5 text-xs font-bold capitalize ${statusPill(message.status)}`}>{message.status}</span>
              <span className="text-xs text-[#8a9892]">{formatDate(message.createdAt)}</span>
            </div>
            {message.subject && <h3 className="mt-3 text-lg font-semibold">{message.subject}</h3>}
            <p className="mt-1 text-sm text-[#66736f]">{sender?.name || "Seller"}{sender?.email ? ` · ${sender.email}` : ""}{storefront ? ` · ${storefront.name} (/store/${storefront.slug})` : ""}</p>
            <p className="mt-3 whitespace-pre-wrap rounded-xl bg-[#f7f8f5] p-4 text-sm leading-6 text-[#33423d]">{message.message}</p>
            {message.adminReply && <div className="mt-3 rounded-xl bg-[#eef7f1] p-4 text-sm leading-6 text-[#0d4d3a]">
              <p className="text-xs font-bold uppercase tracking-wide text-[#0b7a52]">Your reply{message.repliedAt ? ` · ${formatDate(message.repliedAt)}` : ""}</p>
              <p className="mt-1 whitespace-pre-wrap">{message.adminReply}</p>
            </div>}
            {repliedId === message.id && <p className="mt-3 inline-flex items-center gap-2 text-sm font-semibold text-[#0b7a52]"><Check className="size-4" /> Reply sent to the seller's email.</p>}
            <div className="mt-4 grid gap-3">
              <textarea value={replyDrafts[message.id] ?? ""} rows={3} maxLength={4000}
                onChange={event => setReplyDrafts(current => ({ ...current, [message.id]: event.target.value }))}
                placeholder="Write a reply — it is emailed to the seller…"
                className="resize-y rounded-2xl border border-[#d7e3dc] bg-[#fbfdfc] px-4 py-3 text-sm leading-6 outline-none focus:border-[#0d6b5d]" />
              <div className="flex flex-wrap gap-2">
                <Button type="button" disabled={replyMutation.isPending || !(replyDrafts[message.id] ?? "").trim()}
                  onClick={() => replyMutation.mutate({ messageId: message.id, reply: (replyDrafts[message.id] ?? "").trim() })}
                  className="rounded-full bg-[#0d6b5d] text-white hover:bg-[#095448]"><Send className="size-4" /> Reply by email</Button>
                {message.status === "new" && <Button type="button" variant="outline" disabled={statusMutation.isPending}
                  onClick={() => statusMutation.mutate({ messageId: message.id, status: "read" })}
                  className="rounded-full border-[#cfe0d6] text-[#0d6b5d] hover:bg-[#eef7f1]">Mark read</Button>}
                {message.status !== "closed" && <Button type="button" variant="outline" disabled={statusMutation.isPending}
                  onClick={() => statusMutation.mutate({ messageId: message.id, status: "closed" })}
                  className="rounded-full border-[#d7e3dc] text-[#53635d] hover:bg-[#f7f8f5]">Close</Button>}
              </div>
            </div>
          </article>)}</div>}
  </section>;
}


type AdminOfferRow = {
  id: number; externalKey: string; name: string; type: "data" | "minutes" | "sms"; category: string | null;
  priceKes: number; safPriceKes: number | null; ussdCode: string;
  isTunukiwa: boolean; published: boolean; sortOrder: number;
};

function AdminOffersManager() {
  const offersQuery = trpc.admin.offers.list.useQuery();
  const [editing, setEditing] = useState<AdminOfferRow | null>(null);
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState({ name: "", type: "data" as "data" | "minutes" | "sms", category: "", priceKes: "", safPriceKes: "", ussdCode: "", isTunukiwa: false, published: true });
  const [notice, setNotice] = useState("");
  const refresh = () => offersQuery.refetch();
  const saveMutation = trpc.admin.offers.save.useMutation({
    onSuccess: () => { setEditing(null); setAdding(false); setNotice("Offer saved."); refresh(); },
  });
  const publishMutation = trpc.admin.offers.setPublished.useMutation({ onSuccess: refresh });
  const deleteMutation = trpc.admin.offers.delete.useMutation({ onSuccess: () => { setNotice("Offer deleted."); refresh(); } });
  const seedMutation = trpc.admin.offers.seedFromDefault.useMutation({
    onSuccess: result => {
      setNotice(result.alreadySeeded ? "Offers are already loaded." : `Loaded ${result.seeded} offers from the current default catalog — all published.`);
      refresh();
    },
  });
  const offers = (offersQuery.data ?? []) as AdminOfferRow[];
  const publishedCount = offers.filter(offer => offer.published).length;
  const startAdd = () => {
    setEditing(null); setAdding(true); setNotice("");
    setForm({ name: "", type: "data", category: "", priceKes: "", safPriceKes: "", ussdCode: "", isTunukiwa: false, published: true });
  };
  const startEdit = (offer: AdminOfferRow) => {
    setAdding(false); setEditing(offer); setNotice("");
    setForm({
      name: offer.name, type: offer.type, category: offer.category ?? "", priceKes: String(offer.priceKes),
      safPriceKes: offer.safPriceKes ? String(offer.safPriceKes) : "",
      ussdCode: offer.ussdCode, isTunukiwa: offer.isTunukiwa, published: offer.published,
    });
  };
  const submit = () => {
    saveMutation.mutate({
      id: editing?.id,
      name: form.name.trim(),
      type: form.type,
      category: form.category.trim() || null,
      priceKes: Number(form.priceKes),
      safPriceKes: form.safPriceKes ? Number(form.safPriceKes) : null,
      ussdCode: form.ussdCode.trim(),
      isTunukiwa: form.isTunukiwa,
      published: form.published,
    });
  };
  const formValid = form.name.trim().length >= 2 && Number(form.priceKes) >= 1 && form.ussdCode.trim().length >= 3;
  const inputClass = "w-full rounded-xl border border-[#d7e3dc] bg-[#fbfdfc] px-3 py-2.5 text-sm outline-none focus:border-[#0d6b5d]";
  return <section className="mt-8">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 className="inline-flex items-center gap-2 text-xl font-semibold"><Package className="size-5 text-[#0d6b5d]" /> Catalog offers for sellers
        <span className="rounded-full bg-[#eaf6ee] px-2.5 py-0.5 text-xs font-bold text-[#0b7a52]">{publishedCount} published</span>
      </h2>
      <div className="flex flex-wrap gap-2">
        {offers.length === 0 && <Button type="button" disabled={seedMutation.isPending} onClick={() => seedMutation.mutate()}
          className="rounded-full bg-[#0d6b5d] text-white hover:bg-[#095448]"><Database className="size-4" /> Load current default offers</Button>}
        <Button type="button" onClick={startAdd} className="rounded-full bg-[#0d6b5d] text-white hover:bg-[#095448]"><Plus className="size-4" /> Add offer</Button>
      </div>
    </div>
    <p className="mt-2 max-w-3xl text-sm leading-6 text-[#66736f]">Set the offers here and publish them — sellers browse the published ones in the plans library on their Data plans page and add the ones they want (switched off), or insert the whole default catalog. Unpublished offers stay hidden. Editing a published offer updates it for sellers the next time they insert.</p>
    {notice && <p className="mt-3 inline-flex items-center gap-2 rounded-2xl bg-[#eaf6ee] px-4 py-2.5 text-sm font-semibold text-[#0b7a52]"><Check className="size-4" /> {notice}</p>}
    {(adding || editing) && <div className="mt-4 rounded-3xl border border-[#dfe7e2] bg-white p-6 shadow-sm">
      <h3 className="font-bold">{editing ? `Edit offer — ${editing.name}` : "New offer"}</h3>
      <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <label className="grid gap-1.5 text-sm"><span className="font-semibold">Name</span>
          <input value={form.name} onChange={event => setForm({ ...form, name: event.target.value })} placeholder="e.g. 1GB - 24Hrs" className={inputClass} /></label>
        <label className="grid gap-1.5 text-sm"><span className="font-semibold">Type</span>
          <Select value={form.type} onChange={value => setForm({ ...form, type: value as "data" | "minutes" | "sms" })}
            options={[{ value: "data", label: "Data" }, { value: "minutes", label: "Minutes" }, { value: "sms", label: "SMS" }]} /></label>
        <label className="grid gap-1.5 text-sm"><span className="font-semibold">Library category</span>
          <Select value={form.category} onChange={value => setForm({ ...form, category: value })}
            options={[
              { value: "", label: "Auto (from type & name)" },
              { value: "Daily Data", label: "Daily Data" },
              { value: "Hourly Data", label: "Hourly Data" },
              { value: "Data", label: "Data" },
              { value: "Minutes", label: "Minutes" },
              { value: "SMS", label: "SMS" },
            ]} /></label>
        <label className="grid gap-1.5 text-sm"><span className="font-semibold">Price (KES)</span>
          <input value={form.priceKes} onChange={event => setForm({ ...form, priceKes: event.target.value.replace(/[^0-9]/g, "") })} inputMode="numeric" placeholder="e.g. 55" className={inputClass} /></label>
        <label className="grid gap-1.5 text-sm"><span className="font-semibold">Safaricom price (KES, optional)</span>
          <input value={form.safPriceKes} onChange={event => setForm({ ...form, safPriceKes: event.target.value.replace(/[^0-9]/g, "") })} inputMode="numeric" placeholder="e.g. 60" className={inputClass} /></label>
        <label className="grid gap-1.5 text-sm sm:col-span-2"><span className="font-semibold">USSD code</span>
          <input value={form.ussdCode} onChange={event => setForm({ ...form, ussdCode: event.target.value })} placeholder="*180*5*2*pppp*1*1#" className={inputClass} />
          <span className="text-xs text-[#8a9892]">Use pppp where the customer number goes.</span></label>
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-5 text-sm">
        <label className="flex items-center gap-2 font-semibold"><input type="checkbox" checked={form.published} onChange={event => setForm({ ...form, published: event.target.checked })} /> Publish to sellers</label>
        <label className="flex items-center gap-2 font-semibold"><input type="checkbox" checked={form.isTunukiwa} onChange={event => setForm({ ...form, isTunukiwa: event.target.checked })} /> Tunukiwa offer</label>
      </div>
      {saveMutation.isError && <p className="mt-3 text-sm font-semibold text-[#9b503d]">{saveMutation.error.message}</p>}
      <div className="mt-5 flex gap-2">
        <Button type="button" disabled={!formValid || saveMutation.isPending} onClick={submit} className="rounded-full bg-[#0d6b5d] text-white hover:bg-[#095448]">
          <Save className="size-4" /> {saveMutation.isPending ? "Saving…" : editing ? "Save changes" : "Add offer"}</Button>
        <Button type="button" variant="outline" onClick={() => { setAdding(false); setEditing(null); }} className="rounded-full border-[#cfe0d6] text-[#53635d]">Cancel</Button>
      </div>
    </div>}
    {offersQuery.isLoading
      ? <p className="mt-5 text-sm text-[#66736f]">Loading offers…</p>
      : offers.length === 0
        ? <div className="mt-5 rounded-3xl border border-dashed border-[#cfe0d6] bg-white p-8 text-center text-sm text-[#66736f]">No admin offers yet. Load the current default offers to start from today's catalog, or add your own. Until then sellers keep receiving the built-in default catalog.</div>
        : <div className="mt-5 overflow-hidden rounded-3xl border border-[#dfe7e2] bg-white shadow-sm">
            {offers.map(offer => <div key={offer.id} className="flex flex-wrap items-center gap-3 border-b border-[#eef3f0] px-5 py-3.5 last:border-b-0">
              <span className={`rounded-full px-2.5 py-1 text-[11px] font-bold uppercase ${offer.type === "data" ? "bg-[#eaf6ee] text-[#0b7a52]" : offer.type === "minutes" ? "bg-[#fff7df] text-[#80651f]" : "bg-[#eef4ef] text-[#31524a]"}`}>{offer.type}</span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-bold">{offer.name}</p>
                <p className="truncate text-xs text-[#8a9892]">{offer.ussdCode}{offer.isTunukiwa ? " · Tunukiwa" : ""}</p>
              </div>
              <p className="text-sm font-bold">KES {offer.priceKes.toLocaleString()}{offer.safPriceKes ? <span className="ml-1 text-xs font-semibold text-[#8a9892]">/ {offer.safPriceKes}</span> : null}</p>
              <button type="button" disabled={publishMutation.isPending}
                onClick={() => publishMutation.mutate({ id: offer.id, published: !offer.published })}
                className={`rounded-full px-3.5 py-1.5 text-xs font-bold ${offer.published ? "bg-[#087e58] text-white" : "border border-[#cfe0d6] bg-white text-[#53635d] hover:bg-[#eef7f1]"}`}>
                {offer.published ? "Published" : "Publish"}
              </button>
              <button type="button" onClick={() => startEdit(offer)} className="rounded-full border border-[#cfe0d6] px-3.5 py-1.5 text-xs font-bold text-[#0d6b5d] hover:bg-[#eef7f1]">Edit</button>
              <button type="button" aria-label={`Delete ${offer.name}`} disabled={deleteMutation.isPending}
                onClick={() => { if (window.confirm(`Delete "${offer.name}"? Sellers who already inserted it keep their copy.`)) deleteMutation.mutate({ id: offer.id }); }}
                className="grid size-8 place-items-center rounded-full border border-[#e3c7bf] text-[#9b503d] hover:bg-[#fff7f4]"><Trash2 className="size-3.5" /></button>
            </div>)}
          </div>}
  </section>;
}


type TokenOfferRow = {
  id: number; code: string; kind: "TIME" | "TOKENS"; label: string;
  durationDays: number | null; tokensGranted: number | null; amountKes: number;
  badge: string | null; published: boolean; sortOrder: number;
};

function TokenOffersManager() {
  const offersQuery = trpc.admin.tokenOffers.list.useQuery();
  const [editing, setEditing] = useState<TokenOfferRow | null>(null);
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState({ kind: "TOKENS" as "TIME" | "TOKENS", label: "", durationDays: "", tokensGranted: "", amountKes: "", badge: "", published: true });
  const [notice, setNotice] = useState("");
  const refresh = () => offersQuery.refetch();
  const saveMutation = trpc.admin.tokenOffers.save.useMutation({
    onSuccess: () => { setEditing(null); setAdding(false); setNotice("Offer saved — sellers see it on the Subscription page."); refresh(); },
  });
  const publishMutation = trpc.admin.tokenOffers.setPublished.useMutation({ onSuccess: refresh });
  const deleteMutation = trpc.admin.tokenOffers.delete.useMutation({ onSuccess: () => { setNotice("Offer deleted."); refresh(); } });
  const seedMutation = trpc.admin.tokenOffers.seedFromDefault.useMutation({
    onSuccess: result => {
      setNotice(result.alreadySeeded ? "Token offers are already loaded." : `Loaded ${result.seeded} offers — all published.`);
      refresh();
    },
  });
  const offers = (offersQuery.data ?? []) as TokenOfferRow[];
  const publishedCount = offers.filter(offer => offer.published).length;
  const startAdd = () => {
    setEditing(null); setAdding(true); setNotice("");
    setForm({ kind: "TOKENS", label: "", durationDays: "", tokensGranted: "", amountKes: "", badge: "", published: true });
  };
  const startEdit = (offer: TokenOfferRow) => {
    setAdding(false); setEditing(offer); setNotice("");
    setForm({
      kind: offer.kind, label: offer.label,
      durationDays: offer.durationDays ? String(offer.durationDays) : "",
      tokensGranted: offer.tokensGranted ? String(offer.tokensGranted) : "",
      amountKes: String(offer.amountKes), badge: offer.badge ?? "", published: offer.published,
    });
  };
  const submit = () => saveMutation.mutate({
    id: editing?.id,
    kind: form.kind,
    label: form.label.trim(),
    durationDays: form.kind === "TIME" ? Number(form.durationDays) : null,
    tokensGranted: form.kind === "TOKENS" ? Number(form.tokensGranted) : null,
    amountKes: Number(form.amountKes),
    badge: form.badge.trim() || null,
    published: form.published,
  });
  const formValid = form.label.trim().length >= 2 && Number(form.amountKes) >= 1
    && (form.kind === "TIME" ? Number(form.durationDays) >= 1 : Number(form.tokensGranted) >= 1);
  const inputClass = "w-full rounded-xl border border-[#d7e3dc] bg-[#fbfdfc] px-3 py-2.5 text-sm outline-none focus:border-[#0d6b5d]";
  const describe = (offer: TokenOfferRow) => offer.kind === "TOKENS"
    ? `${offer.tokensGranted?.toLocaleString()} tokens · no expiry`
    : `${offer.durationDays} day${offer.durationDays === 1 ? "" : "s"} of unlimited USSD`;
  return <section className="mt-8">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 className="inline-flex items-center gap-2 text-xl font-semibold"><ReceiptText className="size-5 text-[#0d6b5d]" /> Token &amp; subscription offers
        <span className="rounded-full bg-[#eaf6ee] px-2.5 py-0.5 text-xs font-bold text-[#0b7a52]">{publishedCount} published</span>
      </h2>
      <div className="flex flex-wrap gap-2">
        {offers.length === 0 && <Button type="button" disabled={seedMutation.isPending} onClick={() => seedMutation.mutate()}
          className="rounded-full bg-[#0d6b5d] text-white hover:bg-[#095448]"><Database className="size-4" /> Load current token offers</Button>}
        <Button type="button" onClick={startAdd} className="rounded-full bg-[#0d6b5d] text-white hover:bg-[#095448]"><Plus className="size-4" /> Add offer</Button>
      </div>
    </div>
    <p className="mt-2 max-w-3xl text-sm leading-6 text-[#66736f]">These are the token packs and time plans sellers buy on the Subscription page. Publish an offer and sellers can buy it immediately at your price; unpublish to hide it. A seller who already paid keeps exactly what they bought, even if you edit the offer after.</p>
    {notice && <p className="mt-3 inline-flex items-center gap-2 rounded-2xl bg-[#eaf6ee] px-4 py-2.5 text-sm font-semibold text-[#0b7a52]"><Check className="size-4" /> {notice}</p>}
    {(adding || editing) && <div className="mt-4 rounded-3xl border border-[#dfe7e2] bg-white p-6 shadow-sm">
      <h3 className="font-bold">{editing ? `Edit offer — ${editing.label}` : "New token / subscription offer"}</h3>
      <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <label className="grid gap-1.5 text-sm"><span className="font-semibold">Type</span>
          <Select value={form.kind} onChange={value => setForm({ ...form, kind: value as "TIME" | "TOKENS" })}
            options={[{ value: "TOKENS", label: "Token pack" }, { value: "TIME", label: "Time plan (unlimited USSD)" }]} /></label>
        <label className="grid gap-1.5 text-sm"><span className="font-semibold">Name shown to sellers</span>
          <input value={form.label} onChange={event => setForm({ ...form, label: event.target.value })} placeholder={form.kind === "TOKENS" ? "e.g. 1000 Tokens" : "e.g. 2 Weeks"} className={inputClass} /></label>
        {form.kind === "TOKENS"
          ? <label className="grid gap-1.5 text-sm"><span className="font-semibold">Tokens granted</span>
              <input value={form.tokensGranted} onChange={event => setForm({ ...form, tokensGranted: event.target.value.replace(/[^0-9]/g, "") })} inputMode="numeric" placeholder="e.g. 1000" className={inputClass} /></label>
          : <label className="grid gap-1.5 text-sm"><span className="font-semibold">Duration (days)</span>
              <input value={form.durationDays} onChange={event => setForm({ ...form, durationDays: event.target.value.replace(/[^0-9]/g, "") })} inputMode="numeric" placeholder="e.g. 14" className={inputClass} /></label>}
        <label className="grid gap-1.5 text-sm"><span className="font-semibold">Price sellers pay (KES)</span>
          <input value={form.amountKes} onChange={event => setForm({ ...form, amountKes: event.target.value.replace(/[^0-9]/g, "") })} inputMode="numeric" placeholder="e.g. 150" className={inputClass} /></label>
        <label className="grid gap-1.5 text-sm"><span className="font-semibold">Badge (optional)</span>
          <input value={form.badge} onChange={event => setForm({ ...form, badge: event.target.value })} placeholder="e.g. Best value" className={inputClass} /></label>
      </div>
      <label className="mt-4 flex items-center gap-2 text-sm font-semibold"><input type="checkbox" checked={form.published} onChange={event => setForm({ ...form, published: event.target.checked })} /> Publish to sellers</label>
      {saveMutation.isError && <p className="mt-3 text-sm font-semibold text-[#9b503d]">{saveMutation.error.message}</p>}
      <div className="mt-5 flex gap-2">
        <Button type="button" disabled={!formValid || saveMutation.isPending} onClick={submit} className="rounded-full bg-[#0d6b5d] text-white hover:bg-[#095448]">
          <Save className="size-4" /> {saveMutation.isPending ? "Saving…" : editing ? "Save changes" : "Add offer"}</Button>
        <Button type="button" variant="outline" onClick={() => { setAdding(false); setEditing(null); }} className="rounded-full border-[#cfe0d6] text-[#53635d]">Cancel</Button>
      </div>
    </div>}
    {offersQuery.isLoading
      ? <p className="mt-5 text-sm text-[#66736f]">Loading offers…</p>
      : offers.length === 0
        ? <div className="mt-5 rounded-3xl border border-dashed border-[#cfe0d6] bg-white p-8 text-center text-sm text-[#66736f]">No token offers set yet — sellers are buying the built-in packs (Daily 20, Weekly 120, Monthly 400, tokens 150/300/600). Load them here to take control of the prices.</div>
        : <div className="mt-5 overflow-hidden rounded-3xl border border-[#dfe7e2] bg-white shadow-sm">
            {offers.map(offer => <div key={offer.id} className="flex flex-wrap items-center gap-3 border-b border-[#eef3f0] px-5 py-3.5 last:border-b-0">
              <span className={`rounded-full px-2.5 py-1 text-[11px] font-bold uppercase ${offer.kind === "TOKENS" ? "bg-[#eaf6ee] text-[#0b7a52]" : "bg-[#fff7df] text-[#80651f]"}`}>{offer.kind === "TOKENS" ? "Tokens" : "Time"}</span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-bold">{offer.label}{offer.badge ? <span className="ml-2 rounded-full bg-[#eef7f1] px-2 py-0.5 text-[11px] font-bold text-[#0b7a52]">{offer.badge}</span> : null}</p>
                <p className="truncate text-xs text-[#8a9892]">{describe(offer)}</p>
              </div>
              <p className="text-sm font-bold">KES {offer.amountKes.toLocaleString()}</p>
              <button type="button" disabled={publishMutation.isPending}
                onClick={() => publishMutation.mutate({ id: offer.id, published: !offer.published })}
                className={`rounded-full px-3.5 py-1.5 text-xs font-bold ${offer.published ? "bg-[#087e58] text-white" : "border border-[#cfe0d6] bg-white text-[#53635d] hover:bg-[#eef7f1]"}`}>
                {offer.published ? "Published" : "Publish"}
              </button>
              <button type="button" onClick={() => startEdit(offer)} className="rounded-full border border-[#cfe0d6] px-3.5 py-1.5 text-xs font-bold text-[#0d6b5d] hover:bg-[#eef7f1]">Edit</button>
              <button type="button" aria-label={`Delete ${offer.label}`} disabled={deleteMutation.isPending}
                onClick={() => { if (window.confirm(`Delete "${offer.label}"? Sellers who already bought it keep what they paid for.`)) deleteMutation.mutate({ id: offer.id }); }}
                className="grid size-8 place-items-center rounded-full border border-[#e3c7bf] text-[#9b503d] hover:bg-[#fff7f4]"><Trash2 className="size-3.5" /></button>
            </div>)}
          </div>}
  </section>;
}

export default function AdminSellers() {
  const auth = useAuth();
  const isAdmin = auth.user?.role === "admin";
  const sellersQuery = trpc.admin.sellers.useQuery(undefined, { enabled: isAdmin });
  const applicationsQuery = trpc.admin.sellerApplications.useQuery(undefined, { enabled: isAdmin });
  const updateMutation = trpc.admin.updateSellerAccount.useMutation({ onSuccess: () => sellersQuery.refetch() });
  const decideMutation = trpc.admin.decideSellerApplication.useMutation({ onSuccess: () => { applicationsQuery.refetch(); sellersQuery.refetch(); } });

  const [search, setSearch] = useState("");
  const [editingId, setEditingId] = useState<number | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [savedId, setSavedId] = useState<number | null>(null);

  const sellers = (sellersQuery.data ?? []) as SellerRow[];
  const applications = applicationsQuery.data ?? [];

  const visible = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!term) return sellers;
    return sellers.filter(seller => [seller.name, seller.email, seller.username, seller.shopName, seller.slug, seller.supportPhone, seller.tillNumber]
      .some(value => (value ?? "").toLowerCase().includes(term)));
  }, [sellers, search]);

  const pendingApplications = applications.filter(({ application }) => application.status === "pending").length;
  const openShops = sellers.filter(seller => seller.shopStatus === "open").length;
  const suspended = sellers.filter(seller => seller.membershipStatus === "suspended").length;

  if (!auth.isAuthenticated) return <div className="min-h-screen bg-[#f7f8f5] text-[#172321]"><SiteHeader /><main className="mx-auto max-w-2xl px-5 py-16 sm:px-8"><div className="rounded-3xl border border-[#d9e5df] bg-white p-8 shadow-sm"><LogIn className="size-6 text-[#0d6b5d]" /><h1 className="mt-5 text-3xl font-semibold">Admin sign-in required</h1><p className="mt-3 text-sm leading-6 text-[#66736f]">Sign in with the Bingwa owner/admin account to accept seller applications and manage seller accounts.</p><div className="mt-7 flex flex-wrap gap-2"><Button type="button" onClick={() => { window.location.href = "/login"; }} className="rounded-full bg-[#0d6b5d] text-white hover:bg-[#095448]"><LogIn className="size-4" /> Sign in with email</Button>{googleSignInAvailable() && <Button type="button" variant="outline" onClick={() => startGoogleLogin()} className="rounded-full border-[#cfe0d6] text-[#0d6b5d] hover:bg-[#eef7f1]">Continue with Google</Button>}</div></div></main></div>;
  if (!isAdmin) return <div className="min-h-screen bg-[#f7f8f5] text-[#172321]"><SiteHeader /><main className="mx-auto max-w-2xl px-5 py-16 sm:px-8"><div className="rounded-3xl border border-[#e3c7bf] bg-[#fff7f4] p-8"><ShieldCheck className="size-6 text-[#9b503d]" /><h1 className="mt-5 text-3xl font-semibold">Admin access required</h1><p className="mt-3 text-sm leading-6 text-[#9b503d]">Your account is signed in, but it is not an admin account. Sign in with the Bingwa owner account to open the admin panel.</p></div></main></div>;

  const startEdit = (seller: SellerRow) => {
    setSavedId(null);
    setEditingId(seller.userId);
    setDraft({
      name: seller.name ?? "",
      shopName: seller.shopName ?? "",
      supportPhone: seller.supportPhone ?? "",
      notificationPhone: seller.notificationPhone ?? "",
      contactEmail: seller.contactEmail ?? "",
      shopStatus: seller.shopStatus ?? "draft",
      membershipStatus: seller.membershipStatus ?? "active",
      role: seller.role === "admin" ? "admin" : "seller",
    });
  };

  const cancelEdit = () => {
    setEditingId(null);
    setDraft(null);
  };

  const save = (seller: SellerRow) => {
    if (!draft) return;
    setSavedId(null);
    updateMutation.mutate({
      userId: seller.userId,
      name: draft.name.trim() || undefined,
      shopName: seller.storefrontId === null ? undefined : draft.shopName.trim() || undefined,
      supportPhone: seller.storefrontId === null ? undefined : draft.supportPhone.trim(),
      notificationPhone: seller.storefrontId === null ? undefined : draft.notificationPhone.trim(),
      contactEmail: seller.storefrontId === null ? undefined : draft.contactEmail.trim() || null,
      shopStatus: seller.storefrontId === null ? undefined : draft.shopStatus,
      membershipStatus: draft.membershipStatus,
      role: seller.userId === auth.user?.id ? undefined : draft.role,
    }, {
      onSuccess: () => {
        setSavedId(seller.userId);
        setEditingId(null);
        setDraft(null);
      },
    });
  };

  return <div className="min-h-screen bg-[#f7f8f5] text-[#172321]"><SiteHeader /><main className="mx-auto max-w-6xl px-5 py-10 sm:px-8 sm:py-14">
    <div className="mb-4"><BackButton fallback="/" /></div>
    <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
      <div>
        <div className="inline-flex items-center gap-2 rounded-full bg-[#eef4ef] px-3 py-1.5 text-xs font-bold text-[#31524a]"><ShieldCheck className="size-3.5 text-[#0d6b5d]" /> Admin panel</div>
        <h1 className="mt-3 text-4xl font-semibold tracking-[-0.05em]">Admin panel</h1>
        <p className="mt-3 max-w-2xl text-sm leading-6 text-[#66736f]">Accept seller applications here, then manage every seller account and shop. Changes are applied server-side and are visible to the seller immediately.</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <div className="rounded-2xl bg-white px-4 py-3 text-sm shadow-sm"><span className="text-[#66736f]">To accept</span><strong className="ml-3 text-[#0d6b5d]">{pendingApplications}</strong></div>
        <div className="rounded-2xl bg-white px-4 py-3 text-sm shadow-sm"><span className="text-[#66736f]">Accounts</span><strong className="ml-3 text-[#0d6b5d]">{sellers.length}</strong></div>
        <div className="rounded-2xl bg-white px-4 py-3 text-sm shadow-sm"><span className="text-[#66736f]">Open shops</span><strong className="ml-3 text-[#0d6b5d]">{openShops}</strong></div>
        <div className="rounded-2xl bg-white px-4 py-3 text-sm shadow-sm"><span className="text-[#66736f]">Suspended</span><strong className="ml-3 text-[#9b503d]">{suspended}</strong></div>
      </div>
    </div>

    <TokenOffersManager />
    <AdminOffersManager />
    <SupportInbox />
    <section className="mt-8">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
        <div>
          <h2 className="text-2xl font-semibold tracking-[-0.03em]">Seller applications to accept</h2>
          <p className="mt-2 max-w-2xl text-sm leading-6 text-[#66736f]">Approve or reject sellers who submitted onboarding details. Direct sign-ups are managed in Seller accounts below.</p>
        </div>
        <div className="rounded-2xl bg-white px-4 py-3 text-sm shadow-sm"><span className="text-[#66736f]">Waiting</span><strong className="ml-3 text-[#0d6b5d]">{pendingApplications}</strong></div>
      </div>
      {applicationsQuery.error ? <div className="mt-5 rounded-2xl border border-[#e3c7bf] bg-[#fff7f4] p-5 text-sm text-[#9b503d]">{applicationsQuery.error.message}</div>
        : applications.length === 0 ? <div className="mt-5 rounded-3xl border border-dashed border-[#bfd4c8] bg-white px-6 py-12 text-center"><Store className="mx-auto size-8 text-[#9ab6a8]" /><h3 className="mt-3 text-lg font-semibold">No seller applications</h3><p className="mt-2 text-sm text-[#66736f]">Applications submitted through seller onboarding appear here.</p></div>
          : <div className="mt-5 space-y-4">{applications.map(({ application, applicant }) => <article key={application.id} className="rounded-3xl border border-[#dfe7e2] bg-white p-6 shadow-sm"><div className="flex flex-col justify-between gap-5 lg:flex-row lg:items-start"><div><div className="flex flex-wrap items-center gap-2"><span className="inline-flex items-center gap-2 rounded-full bg-[#eef4ef] px-3 py-1.5 text-xs font-bold text-[#31524a]"><Clock3 className="size-3.5" /> {application.status}</span><span className="text-xs text-[#8a9892]">Application #{application.id}</span></div><h3 className="mt-4 text-xl font-semibold">{application.storeName}</h3><p className="mt-1 text-sm text-[#66736f]">/{application.requestedSlug} · {application.supportPhone}</p><p className="mt-3 text-sm text-[#53635d]">Applicant: {applicant?.name || applicant?.email || `User ${application.userId}`}</p>{application.notes && <p className="mt-3 max-w-2xl rounded-xl bg-[#f7f8f5] p-3 text-sm leading-6 text-[#66736f]">{application.notes}</p>}</div><div className="flex flex-wrap gap-2">{application.status !== "approved" && <Button disabled={decideMutation.isPending} onClick={() => decideMutation.mutate({ applicationId: application.id, decision: "approved" })} className="rounded-full bg-[#0d6b5d] text-white hover:bg-[#095448]"><Check className="size-4" /> Approve</Button>}{application.status !== "rejected" && <Button disabled={decideMutation.isPending} onClick={() => decideMutation.mutate({ applicationId: application.id, decision: "rejected" })} variant="outline" className="rounded-full border-[#e3c7bf] text-[#9b503d] hover:bg-[#fff7f4]"><X className="size-4" /> Reject</Button>}{application.status === "approved" && <Button disabled={decideMutation.isPending} onClick={() => decideMutation.mutate({ applicationId: application.id, decision: "suspended" })} variant="outline" className="rounded-full border-[#d7e3dc] text-[#80651f] hover:bg-[#fff7df]"><PauseCircle className="size-4" /> Suspend</Button>}{application.status === "suspended" && <Button disabled={decideMutation.isPending} onClick={() => decideMutation.mutate({ applicationId: application.id, decision: "approved" })} className="rounded-full bg-[#0d6b5d] text-white hover:bg-[#095448]"><Check className="size-4" /> Reactivate</Button>}</div></div></article>)}</div>}
      {decideMutation.error && <p className="mt-4 text-sm text-[#b14e38]">{decideMutation.error.message}</p>}
    </section>

    <h2 className="mt-12 text-2xl font-semibold tracking-[-0.03em]">Seller accounts</h2>
    <section className="mt-8 rounded-3xl border border-[#dfe7e2] bg-white p-4 shadow-sm sm:p-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-[#8b9892]" />
          <input value={search} onChange={event => setSearch(event.target.value)} placeholder="Search by shop, seller, email or phone" className="h-11 w-full rounded-xl border border-[#cfe0d6] bg-white pl-10 pr-3 text-sm outline-none focus:border-[#087e58] focus:ring-2 focus:ring-[#087e58]/30" />
        </div>
        <button type="button" onClick={() => sellersQuery.refetch()} className="h-11 rounded-xl border border-[#cfe0d6] px-4 text-sm font-bold text-[#2b3f39] hover:bg-[#f6f8f7]">Refresh</button>
      </div>
      {sellersQuery.error && <div className="mt-4 flex gap-2 rounded-xl border border-[#e3c7bf] bg-[#fff7f4] px-4 py-3 text-sm text-[#9b503d]"><CircleAlert className="mt-0.5 size-4 shrink-0" /> {sellersQuery.error.message}</div>}
    </section>

    {sellersQuery.isLoading ? <div className="mt-6 rounded-3xl border border-dashed border-[#bfd4c8] bg-white px-6 py-16 text-center text-sm text-[#66736f]">Loading seller accounts…</div>
      : visible.length === 0 ? <div className="mt-6 rounded-3xl border border-dashed border-[#bfd4c8] bg-white px-6 py-16 text-center"><Store className="mx-auto size-8 text-[#9ab6a8]" /><h2 className="mt-4 text-xl font-semibold">{sellers.length === 0 ? "No seller accounts yet" : "No account matches that search"}</h2><p className="mt-2 text-sm text-[#66736f]">{sellers.length === 0 ? "Accounts appear here as soon as someone signs up on the website." : "Try the shop name, the seller's email or the M-Pesa till."}</p></div>
        : <div className="mt-6 space-y-4">{visible.map(seller => {
          const pill = shopPill(seller.shopStatus);
          const isEditing = editingId === seller.userId;
          const pending = updateMutation.isPending && isEditing;
          return <article key={seller.userId} className="rounded-3xl border border-[#dfe7e2] bg-white p-5 shadow-sm sm:p-6">
            <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-start">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-bold ${pill.className}`}><span className={`size-1.5 rounded-full ${pill.dot}`} /> {pill.label}</span>
                  {seller.membershipStatus === "suspended" && <span className="inline-flex items-center gap-1.5 rounded-full bg-[#fdeceb] px-2.5 py-1 text-[11px] font-bold text-[#9b3b2c]"><PauseCircle className="size-3" /> Access suspended</span>}
                  {seller.role === "admin" && <span className="inline-flex items-center gap-1.5 rounded-full bg-[#eef4ef] px-2.5 py-1 text-[11px] font-bold text-[#31524a]"><ShieldCheck className="size-3" /> Admin</span>}
                  {seller.role === "user" && <span className="rounded-full bg-[#eef1f0] px-2.5 py-1 text-[11px] font-bold text-[#53635d]">No seller role</span>}
                  <span className="text-xs text-[#8a9892]">User #{seller.userId}</span>
                </div>
                <h2 className="mt-3 truncate text-xl font-semibold">{seller.shopName || seller.name || seller.email || `User ${seller.userId}`}</h2>
                <p className="mt-1 text-sm text-[#66736f]">{seller.name || "No name"} · {seller.email || "No login email"}{seller.slug && <> · <span className="font-mono text-xs">/store/{seller.slug}</span></>}</p>
                <div className="mt-3 flex flex-wrap gap-x-5 gap-y-2 text-xs text-[#53635d]">
                  <span className="inline-flex items-center gap-1.5"><Phone className="size-3.5 text-[#8b9892]" /> {seller.supportPhone || "No support phone"}</span>
                  <span className="inline-flex items-center gap-1.5"><Mail className="size-3.5 text-[#8b9892]" /> {seller.contactEmail || "No contact email"}</span>
                  <span className="inline-flex items-center gap-1.5"><Package className="size-3.5 text-[#8b9892]" /> {seller.planCount} plans</span>
                  <span className="inline-flex items-center gap-1.5"><ReceiptText className="size-3.5 text-[#8b9892]" /> {seller.orderCount} orders</span>
                  <span className="inline-flex items-center gap-1.5"><KeyRound className="size-3.5 text-[#8b9892]" /> {seller.passwordSet ? "Password set" : "No password"}</span>
                  <span className="inline-flex items-center gap-1.5"><Clock3 className="size-3.5 text-[#8b9892]" /> Joined {formatDate(seller.createdAt)} · Last seen {formatDate(seller.lastSignedIn)}</span>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {seller.slug && <a href={`/store/${seller.slug}`} target="_blank" rel="noreferrer" className="inline-flex h-10 items-center gap-2 rounded-full border border-[#b9d6c4] px-4 text-sm font-bold text-[#0d6b5d] hover:bg-[#eef7f1]"><ExternalLink className="size-4" /> Open shop</a>}
                {savedId === seller.userId && !isEditing && <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#0b7a52]"><Check className="size-3.5" /> Saved</span>}
                {!isEditing && <Button type="button" onClick={() => startEdit(seller)} variant="outline" className="h-10 rounded-full border-[#cfe0d6] px-4 text-sm text-[#2b3f39] hover:bg-[#f6f8f7]">Edit seller</Button>}
                {isEditing && <Button type="button" onClick={cancelEdit} variant="outline" className="h-10 rounded-full border-[#cfe0d6] px-4 text-sm text-[#53635d] hover:bg-[#f6f8f7]" disabled={pending}>Cancel</Button>}
              </div>
            </div>

            {isEditing && draft && <form className="mt-5 border-t border-[#eef2ef] pt-5" onSubmit={event => { event.preventDefault(); save(seller); }}>
              <div className="grid gap-4 sm:grid-cols-2">
                <TextField label="Seller name" value={draft.name} onChange={value => setDraft({ ...draft, name: value })} placeholder="Mary Wanjiku" />
                <TextField label="Shop name" value={draft.shopName} onChange={value => setDraft({ ...draft, shopName: value })} placeholder="Mwangaza Data" disabled={seller.storefrontId === null} hint={seller.storefrontId === null ? "This account has no shop yet." : "Shown on the storefront and order messages."} />
                <TextField label="Support phone" value={draft.supportPhone} onChange={value => setDraft({ ...draft, supportPhone: value })} placeholder="0712 345 678" disabled={seller.storefrontId === null} />
                <TextField label="Order alerts phone" value={draft.notificationPhone} onChange={value => setDraft({ ...draft, notificationPhone: value })} placeholder="0712 345 678" disabled={seller.storefrontId === null} />
                <TextField label="Contact email" value={draft.contactEmail} onChange={value => setDraft({ ...draft, contactEmail: value })} placeholder="orders@your-shop.co.ke" disabled={seller.storefrontId === null} hint="Separate from the sign-in email." />
                <SelectField label="Shop status" value={draft.shopStatus} onChange={value => setDraft({ ...draft, shopStatus: value as ShopStatus })} disabled={seller.storefrontId === null} options={[{ value: "draft", label: "Draft (customers see no plans)" }, { value: "open", label: "Open (customers can buy)" }, { value: "paused", label: "Paused" }]} />
                <SelectField label="Seller access" value={draft.membershipStatus} onChange={value => setDraft({ ...draft, membershipStatus: value as "active" | "suspended" })} options={[{ value: "active", label: "Active" }, { value: "suspended", label: "Suspended (dashboard blocked)" }]} hint="Suspending does not delete the shop or its orders." />
                <SelectField label="Account role" value={draft.role} onChange={value => setDraft({ ...draft, role: value as "seller" | "admin" })} disabled={seller.userId === auth.user?.id} options={[{ value: "seller", label: "Seller" }, { value: "admin", label: "Admin (owner console)" }]} hint={seller.userId === auth.user?.id ? "You cannot change your own role." : "Admins can open this directory."} />
              </div>
              <div className="mt-5 flex flex-wrap items-center gap-3">
                <Button type="submit" disabled={pending} className="rounded-full bg-[#087e58] text-white hover:bg-[#065f43]"><Save className="size-4" /> {pending ? "Saving…" : "Save changes"}</Button>
              </div>
              {updateMutation.error && <p className="mt-3 rounded-xl border border-[#e3c7bf] bg-[#fff7f4] px-4 py-3 text-sm text-[#9b503d]">{updateMutation.error.message}</p>}
            </form>}
          </article>;
        })}</div>}

  </main></div>;
}
