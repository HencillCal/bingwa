import { ArrowLeft } from "lucide-react";

// Phase 23 — one back button for every working page, so a seller can
// always return to the previous page without reaching for the browser
// chrome. Goes back in history when there is somewhere to go back to;
// otherwise falls back (seller pages fall back to the dashboard).
export function BackButton({ fallback = "/seller/dashboard" }: { fallback?: string }) {
  return <button
    type="button"
    onClick={() => {
      if (window.history.length > 1) window.history.back();
      else window.location.href = fallback;
    }}
    className="inline-flex items-center gap-1.5 rounded-full border border-[#dfe9e2] bg-white px-3 py-1.5 text-sm font-semibold text-[#42554f] shadow-sm hover:bg-[#f3f5f4]"
  >
    <ArrowLeft className="size-4" /> Back
  </button>;
}
