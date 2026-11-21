import { useEffect, useState } from "react";
import { Check, Copy, ExternalLink, MessageCircle, TriangleAlert } from "lucide-react";
import { copyText } from "@/lib/clipboard";

const statusCopy: Record<string, string> = {
  draft: "still a draft",
  paused: "paused",
};

export function shopUrlFor(slug?: string | null) {
  if (!slug || typeof window === "undefined") return null;
  return `${window.location.origin}/store/${slug}`;
}

export function isLocalOnlyHost() {
  if (typeof window === "undefined") return false;
  return /^(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])$/i.test(window.location.hostname);
}

export function whatsappShareUrl(shopUrl: string, shopName?: string | null) {
  const message = `Hi! Choose your ${shopName?.trim() || "data, minutes or SMS"} bundle here and pay by M-Pesa: ${shopUrl}`;
  return `https://wa.me/?text=${encodeURIComponent(message)}`;
}

export function ShopLinkCard({ slug, name, status, compact = false }: { slug?: string | null; name?: string | null; status?: string | null; compact?: boolean }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  const shopUrl = shopUrlFor(slug);
  const shopPath = slug ? `/store/${slug}` : null;
  const localOnly = isLocalOnlyHost();
  const closed = Boolean(status) && status !== "open";

  useEffect(() => {
    if (state === "idle") return;
    const timer = window.setTimeout(() => setState("idle"), 2500);
    return () => window.clearTimeout(timer);
  }, [state]);

  const copy = async () => {
    if (!shopUrl) return;
    setState(await copyText(shopUrl) ? "copied" : "failed");
  };

  return <section className={`rounded-3xl border border-[#dfe9e2] bg-white shadow-sm ${compact ? "p-5" : "p-6"}`}>
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <p className="text-xs font-bold uppercase tracking-[0.14em] text-[#0b9563]">Your shop link</p>
        <h2 className={`mt-2 font-bold ${compact ? "text-base" : "text-lg"}`}>Send it to customers to start selling</h2>
        <p className="mt-2 max-w-xl text-sm leading-6 text-[#66736f]">Anyone who opens this link sees your live plans, picks one and pays by M-Pesa on their own phone. Share it on WhatsApp, SMS or your status.</p>
      </div>
      {shopPath && <a href={shopPath} target="_blank" rel="noreferrer" className="inline-flex items-center gap-2 rounded-full border border-[#b9d6c4] px-4 py-2 text-sm font-bold text-[#0d6b5d] hover:bg-[#eef7f1]"><ExternalLink className="size-4" /> Open shop</a>}
    </div>

    <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:items-center">
      <input
        readOnly
        aria-label="Shop link"
        value={shopUrl ?? ""}
        placeholder="Loading your shop address…"
        onFocus={event => event.currentTarget.select()}
        onClick={event => event.currentTarget.select()}
        className="h-11 min-w-0 flex-1 rounded-xl bg-[#f4f8f5] px-4 font-mono text-xs text-[#31524a] outline-none focus:ring-2 focus:ring-[#0aa468]/40"
      />
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={copy} disabled={!shopUrl} className="inline-flex h-11 items-center justify-center gap-2 rounded-xl border border-[#cfe0d6] px-4 text-sm font-bold text-[#2b3f39] hover:bg-[#f6f8f7] disabled:opacity-50">
          {state === "copied" ? <Check className="size-4 text-[#0aa468]" /> : <Copy className="size-4" />}{state === "copied" ? "Link copied" : "Copy link"}
        </button>
        {shopUrl && <a href={whatsappShareUrl(shopUrl, name)} target="_blank" rel="noreferrer" className="inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-[#0aa468] px-4 text-sm font-bold text-white hover:bg-[#087e58]"><MessageCircle className="size-4" /> Send on WhatsApp</a>}
      </div>
    </div>

    {state === "failed" && <p className="mt-3 text-xs font-semibold text-[#b14e38]">This browser blocked the clipboard. The link is selected above — press Ctrl+C (or long-press it and choose Copy).</p>}
    {localOnly && <p className="mt-3 flex gap-2 rounded-xl border border-[#f0e2bf] bg-[#fffaf0] px-4 py-3 text-xs leading-5 text-[#80651f]"><TriangleAlert className="mt-0.5 size-4 shrink-0" /> This link starts with {typeof window === "undefined" ? "this computer" : window.location.host}. It only opens on this computer, so customers will not reach it. Open the seller site on the address customers use (your Wi-Fi address or your domain) and copy the link there.</p>}
    {closed && <p className="mt-3 flex gap-2 rounded-xl border border-[#f0e2bf] bg-[#fffaf0] px-4 py-3 text-xs leading-5 text-[#80651f]"><TriangleAlert className="mt-0.5 size-4 shrink-0" /> Your shop is {statusCopy[status ?? "draft"] ?? status}, so the link shows an empty shop. Set it to Open in <a href="/seller/till" className="font-bold underline underline-offset-2">Till &amp; payments</a> before sending it to customers.</p>}
  </section>;
}
