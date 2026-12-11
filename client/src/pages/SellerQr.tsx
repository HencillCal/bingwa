import { Check, Copy, Download, ExternalLink, MessageCircle, QrCode } from "lucide-react";
import QRCode from "qrcode";
import { useEffect, useState } from "react";
import { useAuth } from "@/_core/hooks/useAuth";
import { SellerAccessShell } from "@/components/SellerAccessShell";
import { SellerShell } from "@/components/SellerShell";
import { isLocalOnlyHost, whatsappShareUrl } from "@/components/ShopLinkCard";
import { copyText } from "@/lib/clipboard";
import { trpc } from "@/lib/trpc";

export default function SellerQr() {
  const auth = useAuth();
  const isSeller = auth.user?.role === "seller" || auth.user?.role === "admin";
  const dashboardQuery = trpc.seller.dashboard.useQuery(undefined, { enabled: isSeller });
  const [dataUrl, setDataUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState<"idle" | "done" | "failed">("idle");
  const [qrError, setQrError] = useState(false);

  const storefront = dashboardQuery.data?.storefront;
  const shopPath = storefront ? `/store/${storefront.slug}` : null;
  const shopUrl = shopPath && typeof window !== "undefined" ? `${window.location.origin}${shopPath}` : null;

  useEffect(() => {
    if (!shopUrl) return;
    let active = true;
    QRCode.toDataURL(shopUrl, { width: 640, margin: 2, color: { dark: "#1b2a26", light: "#ffffff" } })
      .then(url => { if (active) setDataUrl(url); })
      .catch(() => { if (active) setQrError(true); });
    return () => { active = false; };
  }, [shopUrl]);

  useEffect(() => {
    if (copied === "idle") return;
    const timer = window.setTimeout(() => setCopied("idle"), 2500);
    return () => window.clearTimeout(timer);
  }, [copied]);

  if (!auth.isAuthenticated) return <SellerAccessShell title="Sign in to get your shop QR" body="The QR code links customers straight to your shop." action="Sign in" onAction={() => { window.location.href = "/login"; }} />;
  if (!isSeller) return <SellerAccessShell title="Seller access required" body="Complete seller onboarding before sharing your shop." action="Open seller onboarding" onAction={() => { window.location.href = "/seller"; }} />;
  if (dashboardQuery.error) return <SellerAccessShell title="Shop is unavailable" body={dashboardQuery.error.message} action="Back to dashboard" onAction={() => { window.location.href = "/seller/dashboard"; }} />;

  const copy = async () => {
    if (!shopUrl) return;
    setCopied(await copyText(shopUrl) ? "done" : "failed");
  };

  return <SellerShell title="QR code" subtitle="Print it, stick it on the counter or share it on WhatsApp — customers scan it to open your shop and pay.">
    <section className="grid gap-4 sm:grid-cols-[280px_1fr]">
      <div className="rounded-2xl border border-[#e7ebe8] bg-white p-5 shadow-sm">
        <div className="grid aspect-square place-items-center rounded-xl border border-[#eef1ef] bg-white p-3">
          {dataUrl
            ? <img src={dataUrl} alt={storefront ? `QR code for ${storefront.name}` : "Shop QR code"} className="size-full" />
            : <div className="grid place-items-center gap-2 text-center text-xs text-[#5f7168]">
              <QrCode className="size-8 text-[#b6c2bc]" />
              {qrError ? "The QR code could not be generated." : "Generating your QR code…"}
            </div>}
        </div>
        <p className="mt-3 truncate text-center font-mono text-[11px] text-[#5f7168]">{shopPath ?? "/store/…"}</p>
      </div>

      <div className="rounded-2xl border border-[#e7ebe8] bg-white p-5 shadow-sm">
        <h2 className="text-base font-bold">{storefront?.name ?? "Your shop"}</h2>
        <p className="mt-1 text-sm text-[#66736f]">Anyone who scans the code lands on your public shop page, where they can pick a package and pay with M-Pesa.</p>

        <div className="mt-4 rounded-xl bg-[#f6f8f7] px-3 py-2 font-mono text-xs text-[#42554f] break-all">{shopUrl ?? "Shop URL unavailable"}</div>

        <div className="mt-4 flex flex-wrap gap-2">
          <button type="button" onClick={copy} disabled={!shopUrl} className="inline-flex h-10 items-center gap-2 rounded-lg border border-[#e2e6e3] px-4 text-sm font-semibold text-[#2b3f39] hover:bg-[#f6f8f7] disabled:opacity-50">
            {copied === "done" ? <Check className="size-4 text-[#15803d]" /> : <Copy className="size-4" />} {copied === "done" ? "Copied" : copied === "failed" ? "Copy failed" : "Copy link"}
          </button>
          {shopUrl && <a href={whatsappShareUrl(shopUrl, storefront?.name)} target="_blank" rel="noreferrer" className="inline-flex h-10 items-center gap-2 rounded-lg border border-[#cfe0d6] bg-[#eef7f1] px-4 text-sm font-semibold text-[#0d6b5d] hover:bg-[#e2f2e8]">
            <MessageCircle className="size-4" /> Send on WhatsApp
          </a>}
          {dataUrl && <a href={dataUrl} download={`${storefront?.slug ?? "shop"}-qr.png`} className="inline-flex h-10 items-center gap-2 rounded-lg border border-[#e2e6e3] px-4 text-sm font-semibold text-[#2b3f39] hover:bg-[#f6f8f7]">
            <Download className="size-4" /> Download PNG
          </a>}
          {shopPath && <a href={shopPath} className="inline-flex h-10 items-center gap-2 rounded-lg bg-[#15803d] px-4 text-sm font-semibold text-white hover:bg-[#166534]">
            <ExternalLink className="size-4" /> Open shop
          </a>}
        </div>

        {isLocalOnlyHost() && <p className="mt-4 rounded-xl border border-[#f0e2bf] bg-[#fffaf0] px-4 py-3 text-xs leading-5 text-[#80651f]">This link starts with {window.location.host}, so it only opens on this computer. Open the seller site on the address customers use (your Wi-Fi address or your domain) and copy the link there.</p>}
        {storefront && storefront.status !== "open" && <p className="mt-4 rounded-xl border border-[#f0e2bf] bg-[#fffaf0] px-4 py-3 text-sm text-[#80651f]">Your shop is {storefront.status === "draft" ? "still a draft" : "paused"}, so the link shows an empty shop. Set it to Open in <a href="/seller/till" className="font-bold underline underline-offset-2">Till &amp; payments</a> before sharing it.</p>}
      </div>
    </section>
  </SellerShell>;
}
