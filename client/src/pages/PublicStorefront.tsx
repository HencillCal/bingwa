import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, CheckCircle2, Clock3, MessageCircle, PackageOpen, ShieldCheck } from "lucide-react";
import { useRoute } from "wouter";
import { trpc } from "@/lib/trpc";
import { normalizeKenyanPhone } from "@shared/authRules";

/**
 * Public seller store — layout modelled on the storefront Osijo shared
 * (Phase 36: shop header with EN/SW toggle, category tabs with counts,
 * duration filter chips, bundles lowest price first, big amount cards,
 * checkout card, "Message the shop", Bingwa footer), in Bingwa's own
 * green identity like the rest of the site (Phase 40). Checkout
 * behaviour is unchanged.
 */

const primaryCategories = ["Data", "Minutes", "SMS"] as const;

type Lang = "en" | "sw";

const STRINGS = {
  en: {
    openNow: "Open now",
    openingSoon: "Opening soon",
    headline: "Safaricom data, minutes and SMS bundles",
    subline: "Pick a bundle and pay with M-Pesa. It is sent to your number right after you pay.",
    bundles: "bundles",
    lowestFirst: "lowest price first",
    messageShop: "Message the shop",
    onlineShopBy: "Online shop by",
    loading: "Loading bundles…",
    emptyTitle: "This shop is not showing bundles yet",
    emptyBody: "The seller has not opened their shop or has not added bundles. Please check the link again later or contact the seller.",
    noMatch: "No bundles in this group yet.",
    categories: { Data: "Data", Minutes: "Minutes", SMS: "SMS" } as Record<string, string>,
    categoryBundles: (category: string) => `${category} bundles`,
    durations: { all: "All", hours: "A few hours", days: "1 to 3 days", weeks: "Up to 2 weeks", longer: "Longer" } as Record<string, string>,
    selectedPlan: "Selected plan",
    pickPlan: "Tap a bundle to buy it",
    payingNumber: "Number paying by M-Pesa",
    sameNumber: "Send the bundle to the paying number",
    receivingNumber: "Number receiving the bundle",
    payNote: "You will pay using M-Pesa. The prompt will be sent to the paying number.",
    payNow: "Pay now",
    sendingPrompt: "Sending payment prompt...",
    pinNote: "Enter your M-Pesa PIN on your phone. Never share it here.",
    back: "Back",
  },
  sw: {
    openNow: "Iko wazi sasa",
    openingSoon: "Inafunguliwa hivi karibuni",
    headline: "Bando za Safaricom: data, dakika na SMS",
    subline: "Chagua bando, lipa kwa M-Pesa. Linatumwa kwa namba yako mara tu unapolipa.",
    bundles: "bando",
    lowestFirst: "bei ya chini kwanza",
    messageShop: "Tuma ujumbe kwa duka",
    onlineShopBy: "Duka la mtandaoni la",
    loading: "Inapakia bando…",
    emptyTitle: "Duka hili halijaonyesha bando bado",
    emptyBody: "Muuzaji hajafungua duka lake au hajaongeza bando. Tafadhali angalia kiungo tena baadaye au wasiliana na muuzaji.",
    noMatch: "Hakuna bando katika kundi hili bado.",
    categories: { Data: "Data", Minutes: "Dakika", SMS: "SMS" } as Record<string, string>,
    categoryBundles: (category: string) => `Bando za ${category}`,
    durations: { all: "Zote", hours: "Saa chache", days: "Siku 1 hadi 3", weeks: "Hadi wiki 2", longer: "Zaidi" } as Record<string, string>,
    selectedPlan: "Bando lililochaguliwa",
    pickPlan: "Gusa bando kulinunua",
    payingNumber: "Namba inayolipa kwa M-Pesa",
    sameNumber: "Tuma bando kwa namba inayolipa",
    receivingNumber: "Namba inayopokea bando",
    payNote: "Utalipa kwa M-Pesa. Ujumbe wa malipo utatumwa kwa namba inayolipa.",
    payNow: "Lipa sasa",
    sendingPrompt: "Inatuma ujumbe wa malipo...",
    pinNote: "Weka PIN yako ya M-Pesa kwenye simu yako. Usiishirikishe hapa.",
    back: "Rudi",
  },
} as const;

// Sellers label plans freely ("Hourly Data", "Night Bundles", "Calls"), so plans
// are grouped by meaning instead of requiring an exact category match.
function categoryGroup(category: string) {
  const label = category.trim().toLowerCase();
  if (label.includes("sms")) return "SMS";
  if (label.includes("minute") || label.includes("call") || label.includes("voice")) return "Minutes";
  if (label.includes("data") || /\b(gb|mb)\b/.test(label)) return "Data";
  return category.trim() || "Other";
}

/** Validity in hours, for the duration filter chips. Null = unknown. */
function validityHours(validity: string): number | null {
  const text = validity.trim().toLowerCase().replace(/\s+/g, " ");
  if (!text) return null;
  if (text.includes("midnight")) return 12;
  if (text.includes("unlimited")) return 24 * 30;
  const match = text.match(/(\d+(?:\.\d+)?)\s*(hr|hrs|hour|hours|day|days|week|weeks|month|months)/);
  if (match) {
    const amount = Number(match[1]);
    const unit = match[2];
    if (unit.startsWith("hr") || unit.startsWith("hour")) return amount;
    if (unit.startsWith("day")) return amount * 24;
    if (unit.startsWith("week")) return amount * 24 * 7;
    return amount * 24 * 30;
  }
  if (text.includes("week")) return 24 * 7;
  if (text.includes("month")) return 24 * 30;
  if (text.includes("day")) return 24;
  if (text.includes("hr") || text.includes("hour")) return 1;
  return null;
}

type DurationKey = "all" | "hours" | "days" | "weeks" | "longer";
const DURATION_KEYS: DurationKey[] = ["all", "hours", "days", "weeks", "longer"];

function durationBucket(validity: string): Exclude<DurationKey, "all"> {
  const hours = validityHours(validity);
  if (hours === null) return "longer";
  if (hours < 24) return "hours";
  if (hours <= 24 * 3) return "days";
  if (hours <= 24 * 14) return "weeks";
  return "longer";
}

/** "1GB" -> "1 GB", "45Mins" -> "45 min", "20SMS" -> "20 SMS"; free text stays. */
function prettyValue(value: string) {
  const text = value.trim();
  const match = text.match(/^(\d+(?:\.\d+)?)\s*(gb|mb|mins?|minutes?|sms)$/i);
  if (!match) return text;
  const unit = match[2].toLowerCase();
  const label = unit === "gb" ? "GB" : unit === "mb" ? "MB" : unit === "sms" ? "SMS" : "min";
  return `${match[1]} ${label}`;
}

/** "24Hrs" -> "24 hours" / "Saa 24"; "Till Midnight" stays readable. */
function prettyValidity(validity: string, lang: Lang) {
  const text = validity.trim();
  const lower = text.toLowerCase();
  if (lower.includes("midnight")) return lang === "sw" ? "Hadi usiku wa manane" : "Till midnight";
  if (lower.includes("unlimited")) return lang === "sw" ? "Bila kikomo" : "Unlimited";
  const match = lower.match(/(\d+(?:\.\d+)?)\s*(hr|hrs|hour|hours|day|days|week|weeks|month|months)/);
  if (!match) return text;
  const amount = Number(match[1]);
  const unit = match[2];
  if (unit.startsWith("hr") || unit.startsWith("hour")) {
    return lang === "sw" ? `Saa ${amount}` : `${amount} hour${amount === 1 ? "" : "s"}`;
  }
  if (unit.startsWith("day")) return lang === "sw" ? `Siku ${amount}` : `${amount} day${amount === 1 ? "" : "s"}`;
  if (unit.startsWith("week")) return lang === "sw" ? `Wiki ${amount}` : `${amount} week${amount === 1 ? "" : "s"}`;
  return lang === "sw" ? `Mwezi ${amount}` : `${amount} month${amount === 1 ? "" : "s"}`;
}

export default function PublicStorefront() {
  const [, params] = useRoute("/store/:slug");
  const slug = params?.slug || "";
  const catalogueQuery = trpc.publicV1.storefront.catalogue.useQuery({ slug }, { enabled: Boolean(slug) });
  const infoQuery = trpc.publicV1.storefront.info.useQuery({ slug }, { enabled: Boolean(slug) });
  const checkoutMutation = trpc.publicV1.checkout.createOrder.useMutation();
  const stkMutation = trpc.publicV1.checkout.initiateStkPush.useMutation();
  const [lang, setLang] = useState<Lang>("en");
  const [category, setCategory] = useState<string>("Data");
  const [duration, setDuration] = useState<DurationKey>("all");
  const [selectedOfferId, setSelectedOfferId] = useState<number | null>(null);
  const [payingPhone, setPayingPhone] = useState("");
  const [receivingPhone, setReceivingPhone] = useState("");
  const [sameNumber, setSameNumber] = useState(false);
  const [reference, setReference] = useState<string | null>(null);
  const [idempotencyKey] = useState(() => `web-${slug}-${Date.now()}-${Math.random().toString(36).slice(2)}`);
  const checkoutRef = useRef<HTMLDivElement>(null);
  const t = STRINGS[lang];

  const offers = useMemo(
    () => [...(catalogueQuery.data || [])].sort((a, b) => a.offer.priceKes - b.offer.priceKes),
    [catalogueQuery.data],
  );
  const storefront = offers[0]?.storefront ?? infoQuery.data ?? undefined;
  const shopOpen = storefront?.status === "open";
  const selected = offers.find(row => row.offer.id === selectedOfferId);
  const statusQuery = trpc.publicV1.orders.status.useQuery(
    { reference: reference || "pending" },
    { enabled: Boolean(reference), refetchInterval: reference ? 3000 : false },
  );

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

  useEffect(() => {
    if (offers.length > 0 && !groups.includes(category)) setCategory(groups[0]);
  }, [offers.length, groups, category]);

  const countFor = (item: string) => offers.filter(row => categoryGroup(row.product.category) === item).length;
  const inCategory = offers.filter(row => categoryGroup(row.product.category) === category);
  const visibleOffers = duration === "all"
    ? inCategory
    : inCategory.filter(row => durationBucket(row.product.validity) === duration);

  const receiving = sameNumber ? payingPhone : receivingPhone;
  const ready = Boolean(selected && normalizeKenyanPhone(payingPhone) && normalizeKenyanPhone(receiving));
  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!selected || !ready) return;
    checkoutMutation.mutate(
      { storefrontSlug: slug, offerId: selected.offer.id, quantity: 1, payingPhone, receivingPhone: receiving, idempotencyKey },
      {
        onSuccess: result => {
          if (!result.reference) return;
          setReference(result.reference);
          stkMutation.mutate({ reference: result.reference });
        },
      },
    );
  };

  const choose = (offerId: number) => {
    setSelectedOfferId(offerId);
    requestAnimationFrame(() => checkoutRef.current?.scrollIntoView({ behavior: "smooth", block: "center" }));
  };

  const supportDigits = (storefront?.supportPhone || "").replace(/\D/g, "");
  const whatsappNumber = supportDigits.startsWith("0") ? `254${supportDigits.slice(1)}` : supportDigits;

  return (
    <div className="min-h-screen bg-[#f4f7f2] text-[#172321]">
      <header className="relative overflow-hidden bg-gradient-to-br from-[#054c35] via-[#065f43] to-[#0a7a52] text-white">
        <div aria-hidden className="pointer-events-none absolute -right-24 -top-24 size-72 rounded-full bg-white/10 blur-2xl" />
        <div aria-hidden className="pointer-events-none absolute -bottom-32 left-1/3 size-64 rounded-full bg-[#2fbf71]/20 blur-3xl" />
        <div className="relative mx-auto max-w-6xl px-4 pb-8 pt-4 sm:px-6 lg:px-8">
          <div className="flex items-center gap-3">
            <button
              type="button"
              aria-label={t.back}
              onClick={() => (window.history.length > 1 ? window.history.back() : (window.location.href = "/"))}
              className="inline-flex size-10 shrink-0 items-center justify-center rounded-xl border border-white/25 bg-white/10 text-white transition hover:bg-white/20"
            >
              <ArrowLeft className="size-4" />
            </button>
            <div className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-white text-base font-extrabold text-[#065f43] shadow-sm">
              {storefront?.name?.slice(0, 2).toUpperCase() || "MB"}
            </div>
            <div className="min-w-0 flex-1">
              <h1 className="truncate text-base font-bold leading-5">{storefront?.name || "Mobile bundles"}</h1>
              <p className="flex items-center gap-1.5 text-xs font-semibold text-white/85">
                <span className={`size-2 rounded-full ${shopOpen ? "bg-[#4ade80]" : "bg-[#fbbf24]"}`} /> {shopOpen ? t.openNow : t.openingSoon}
              </p>
            </div>
            <div className="flex shrink-0 overflow-hidden rounded-xl border border-white/25 bg-white/10 text-sm font-bold" role="group" aria-label="Language">
              {(["en", "sw"] as Lang[]).map(option => (
                <button
                  key={option}
                  type="button"
                  onClick={() => setLang(option)}
                  aria-pressed={lang === option}
                  className={`px-3.5 py-2 uppercase transition ${lang === option ? "bg-white text-[#065f43]" : "text-white/80 hover:text-white"}`}
                >
                  {option}
                </button>
              ))}
            </div>
          </div>
          <h2 className="mt-6 text-[28px] font-extrabold leading-8 tracking-[-0.02em]">{t.headline}</h2>
          <p className="mt-2 max-w-xl text-sm leading-6 text-white/85">{t.subline}</p>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 pb-12 sm:px-6 lg:px-8">
        <div className="mt-4 flex max-w-2xl gap-1 rounded-2xl border border-[#e2ece4] bg-white p-1.5 shadow-sm" role="tablist" aria-label="Bundle categories">
          {groups.map(item => {
            const active = category === item;
            return (
              <button
                key={item}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => { setCategory(item); setDuration("all"); }}
                className={`flex flex-1 items-center justify-center gap-1.5 rounded-xl px-2 py-2.5 text-sm font-bold transition ${active ? "bg-[#087e58] text-white shadow-sm" : "text-[#40564c] hover:bg-[#eef7f1]"}`}
              >
                {t.categories[item] || item}
                <span className={`rounded-full px-1.5 py-0.5 text-[11px] font-bold leading-none ${active ? "bg-white/25 text-white" : "bg-[#e7f3ea] text-[#0b7a52]"}`}>
                  {countFor(item)}
                </span>
              </button>
            );
          })}
        </div>

        {catalogueQuery.isLoading ? (
          <section className="mt-6 rounded-3xl border border-[#e2ece4] bg-white px-6 py-16 text-center shadow-sm">
            <p className="text-sm font-semibold text-[#5f7168]">{t.loading}</p>
          </section>
        ) : offers.length === 0 ? (
          <section className="mt-6 rounded-3xl border border-[#e2ece4] bg-white px-6 py-14 text-center shadow-sm">
            <div className="mx-auto flex size-16 items-center justify-center rounded-full bg-[#e9f7ee]">
              <PackageOpen className="size-8 text-[#087e58]" />
            </div>
            <h2 className="mt-5 text-xl font-extrabold">{t.emptyTitle}</h2>
            <p className="mx-auto mt-2 max-w-md text-sm leading-6 text-[#5f7168]">{t.emptyBody}</p>
          </section>
        ) : (
          <>
            <div className="mt-5 flex flex-wrap items-baseline justify-between gap-2">
              <h3 className="text-lg font-extrabold">{t.categoryBundles(t.categories[category] || category)}</h3>
              <p className="text-xs text-[#5f7168]">
                {visibleOffers.length} {t.bundles}, {t.lowestFirst}
              </p>
            </div>

            <div className="scrollbar-none -mx-4 mt-3 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:px-0">
              {DURATION_KEYS.map(key => {
                const active = duration === key;
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setDuration(key)}
                    aria-pressed={active}
                    className={`shrink-0 rounded-full border px-4 py-2 text-sm font-semibold transition ${active ? "border-[#087e58] bg-[#e9f7ee] text-[#065f43]" : "border-[#d9e2dc] bg-white text-[#40564c] hover:border-[#087e58]"}`}
                  >
                    {t.durations[key]}
                  </button>
                );
              })}
            </div>

            {visibleOffers.length === 0 ? (
              <p className="py-10 text-center text-sm text-[#5f7168]">{t.noMatch}</p>
            ) : (
              <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
                {visibleOffers.map(row => {
                  const isSelected = selectedOfferId === row.offer.id;
                  return (
                    <button
                      key={row.offer.id}
                      type="button"
                      onClick={() => choose(row.offer.id)}
                      aria-pressed={isSelected}
                      className={`flex flex-col rounded-2xl border bg-white p-4 text-left shadow-sm transition hover:-translate-y-0.5 hover:border-[#b9dfc4] hover:shadow-md ${isSelected ? "border-[#087e58] bg-[#f2fbf5] ring-2 ring-[#087e58]" : "border-[#e2ece4]"}`}
                    >
                      <span className="text-[22px] font-extrabold leading-6 tracking-[-0.02em]">{prettyValue(row.product.value)}</span>
                      <span className="mt-1.5 flex items-center gap-1 text-xs text-[#5f7168]">
                        <Clock3 className="size-3.5" /> {prettyValidity(row.product.validity, lang)}
                      </span>
                      <span className="mt-4 flex w-full items-center justify-between">
                        <span className="text-sm font-semibold text-[#5f7168]">
                          KES <span className="text-lg font-extrabold text-[#065f43]">{row.offer.priceKes.toLocaleString()}</span>
                        </span>
                        <span className={`flex size-8 items-center justify-center rounded-full transition ${isSelected ? "bg-[#087e58] text-white" : "bg-[#e9f7ee] text-[#087e58]"}`}>
                          <ArrowRight className="size-4" />
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
            )}

            <div ref={checkoutRef} className="mt-6 max-w-2xl rounded-3xl border border-[#e2ece4] bg-white p-5 shadow-sm sm:p-6">
              {reference ? (
                <PaymentState reference={reference} status={statusQuery.data} stkMutation={stkMutation} lang={lang} />
              ) : (
                <form onSubmit={submit} className="grid gap-4">
                  <div>
                    <p className="text-xs font-bold uppercase tracking-[0.12em] text-[#087e58]">{t.selectedPlan}</p>
                    <h3 className="mt-1.5 text-xl font-extrabold">
                      {selected ? `${prettyValue(selected.product.value)} · ${prettyValidity(selected.product.validity, lang)}` : t.pickPlan}
                    </h3>
                    {selected && (
                      <p className="mt-0.5 text-sm text-[#5f7168]">KES {selected.offer.priceKes.toLocaleString()}</p>
                    )}
                  </div>
                  {selected && (
                    <>
                      <label className="grid gap-1.5 text-xs font-bold text-[#40564c]">
                        {t.payingNumber}
                        <input
                          required
                          value={payingPhone}
                          onChange={event => setPayingPhone(event.target.value)}
                          placeholder="0712 345 678"
                          inputMode="tel"
                          className="h-11 rounded-xl border border-[#d9e5dd] bg-white px-3 text-sm font-normal outline-none focus:border-[#087e58]"
                        />
                      </label>
                      <label className="flex items-center gap-2 text-xs text-[#617169]">
                        <input type="checkbox" checked={sameNumber} onChange={event => setSameNumber(event.target.checked)} />
                        {t.sameNumber}
                      </label>
                      {!sameNumber && (
                        <label className="grid gap-1.5 text-xs font-bold text-[#40564c]">
                          {t.receivingNumber}
                          <input
                            required
                            value={receivingPhone}
                            onChange={event => setReceivingPhone(event.target.value)}
                            placeholder="0798 765 432"
                            inputMode="tel"
                            className="h-11 rounded-xl border border-[#d9e5dd] bg-white px-3 text-sm font-normal outline-none focus:border-[#087e58]"
                          />
                        </label>
                      )}
                      <p className="rounded-xl bg-[#eaf8ef] p-3 text-xs leading-5 text-[#4d6b5a]">{t.payNote}</p>
                      {checkoutMutation.error && <p className="text-xs text-[#b14e38]">{checkoutMutation.error.message}</p>}
                      <button
                        disabled={!ready || checkoutMutation.isPending}
                        type="submit"
                        className="flex h-12 items-center justify-center gap-2 rounded-xl bg-[#087e58] text-base font-bold text-white transition hover:bg-[#065f43] disabled:opacity-50"
                      >
                        {checkoutMutation.isPending ? t.sendingPrompt : t.payNow}
                        <ArrowRight className="size-5" />
                      </button>
                      <p className="text-center text-[11px] leading-4 text-[#5f7168]">{t.pinNote}</p>
                    </>
                  )}
                </form>
              )}
            </div>
          </>
        )}

        <footer className="mt-8 text-center">
          {whatsappNumber && (
            <a
              href={`https://wa.me/${whatsappNumber}`}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-2 rounded-full border border-[#b9dfc4] bg-white px-5 py-2.5 text-sm font-bold text-[#065f43] shadow-sm transition hover:bg-[#eef7f1]"
            >
              <MessageCircle className="size-4" /> {t.messageShop}
            </a>
          )}
          <p className="mt-5 inline-flex items-center gap-2 text-xs text-[#5f7168]">
            <span className="flex size-5 items-center justify-center rounded-md bg-[#087e58] text-[11px] font-extrabold text-white">B</span>
            {t.onlineShopBy} <span className="font-bold text-[#065f43]">Bingwa</span>
            <ShieldCheck className="size-3.5 text-[#087e58]" />
          </p>
        </footer>
      </main>
    </div>
  );
}

function PaymentState({ reference, status, stkMutation, lang }: { reference: string; status: any; stkMutation: any; lang: Lang }) {
  const paid = status?.status === "PAID" || status?.paymentState === "SUCCESS" || status?.payment?.state === "SUCCESS";
  const fulfilled = status?.fulfillmentStatus === "SUCCESS" || status?.status === "FULFILLED";
  const promptFailed = Boolean(stkMutation.error) || stkMutation.data?.status === "NOT_CONFIGURED" || stkMutation.data?.status === "FAILED";
  const promptStarting = stkMutation.isPending;
  const promptSent = !promptFailed && !promptStarting && (stkMutation.data?.status === "PENDING" || status?.payment?.state === "PENDING" || paid);
  const copy = {
    en: {
      sent: "Package sent", sentBody: "Your package has been sent to the receiving number.",
      paid: "Payment successful", paidBody: "Your payment has been confirmed. Your package is now being prepared.",
      failed: "Payment prompt not sent", failedBody: "The payment request could not be started. Please try again or contact the seller.",
      sending: "Sending payment prompt...", sendingBody: "Please wait while we send the M-Pesa prompt.",
      check: "Check your phone", checkBody: "Your M-Pesa prompt has been sent. Enter your PIN on the phone to pay.",
      preparing: "Preparing payment", preparingBody: "Your order was created. We are preparing the payment request.",
      payment: "Payment", success: "Success", notStarted: "Not started", waiting: "Waiting for confirmation",
      reference: "Order reference", viewStatus: "View full order status",
    },
    sw: {
      sent: "Bando limetumwa", sentBody: "Bando lako limetumwa kwa namba inayopokea.",
      paid: "Malipo yamefanikiwa", paidBody: "Malipo yako yamethibitishwa. Bando lako linaandaliwa sasa.",
      failed: "Ujumbe wa malipo haujatuma", failedBody: "Ombi la malipo halikuweza kuanza. Tafadhali jaribu tena au wasiliana na muuzaji.",
      sending: "Inatuma ujumbe wa malipo...", sendingBody: "Tafadhali subiri tunapotuma ujumbe wa M-Pesa.",
      check: "Angalia simu yako", checkBody: "Ujumbe wako wa M-Pesa umetumwa. Weka PIN yako kwenye simu kulipa.",
      preparing: "Inaandaa malipo", preparingBody: "Oda yako imeundwa. Tunaandaa ombi la malipo.",
      payment: "Malipo", success: "Yamefanikiwa", notStarted: "Hayajaanza", waiting: "Yanasubiri uthibitisho",
      reference: "Namba ya oda", viewStatus: "Angalia hali kamili ya oda",
    },
  }[lang];
  return (
    <div>
      {fulfilled || paid ? <CheckCircle2 className="size-9 text-[#087e58]" /> : promptFailed ? <MessageCircle className="size-9 text-[#b14e38]" /> : <Clock3 className="size-9 text-[#9a6206]" />}
      <h3 className="mt-3 text-xl font-extrabold">
        {fulfilled ? copy.sent : paid ? copy.paid : promptFailed ? copy.failed : promptStarting ? copy.sending : promptSent ? copy.check : copy.preparing}
      </h3>
      <p className="mt-2 text-sm leading-6 text-[#60726a]">
        {fulfilled ? copy.sentBody : paid ? copy.paidBody : promptFailed ? copy.failedBody : promptStarting ? copy.sendingBody : promptSent ? copy.checkBody : copy.preparingBody}
      </p>
      <div className="mt-4 grid gap-2 rounded-xl bg-[#eaf8ef] p-3 text-xs text-[#4d6b5a]">
        <span>{copy.payment}: <strong>{paid ? copy.success : promptFailed ? copy.notStarted : copy.waiting}</strong></span>
        <span>{copy.reference}: <strong>{reference}</strong></span>
      </div>
      {stkMutation.data?.message && !paid && <p className="mt-4 text-xs text-[#60726a]">{stkMutation.data.message}</p>}
      {stkMutation.error && <p className="mt-4 text-xs text-[#b14e38]">{stkMutation.error.message}</p>}
      <a href={`/order/status?reference=${reference}`} className="mt-5 inline-flex w-full items-center justify-center rounded-xl border border-[#b9dfc4] px-4 py-3 text-sm font-bold text-[#087e58]">
        {copy.viewStatus}
      </a>
    </div>
  );
}
