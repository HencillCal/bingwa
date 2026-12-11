import { ArrowLeft, Compass } from "lucide-react";
import { useEffect } from "react";
import { Link, useLocation } from "wouter";
import { SiteHeader } from "@/components/SiteHeader";

// Hosting answers this path with HTTP 404 while still serving the app.
const NOT_FOUND_PATH = "/404";

// Render for unknown routes and for items the server confirmed missing (e.g. `/page/:id`).
// The redirect is irreversible: never render while loading, on other errors, or before auth resolves.
export default function NotFound() {
  const [, setLocation] = useLocation();

  useEffect(() => {
    const robots = document.createElement("meta");
    robots.name = "robots";
    robots.content = "noindex";
    document.head.appendChild(robots);

    // Full-page navigation: a client-side route change sends no request, so no 404 status.
    if (window.location.pathname.replace(/\/$/, "") !== NOT_FOUND_PATH) {
      window.location.replace(NOT_FOUND_PATH);
    }

    return () => robots.remove();
  }, []);

  return <div className="min-h-screen bg-[#f6f7f6] text-[#1b2a26]">
    <SiteHeader />
    <main className="mx-auto w-full max-w-xl px-4 pb-16 pt-12 sm:px-6 sm:pt-16">
      <div className="rounded-2xl border border-[#e2e6e3] bg-white p-8 text-center shadow-[0_10px_30px_rgba(24,134,67,0.06)] sm:p-10">
        <img src="/brand/icon-192.png" alt="" width={56} height={56} className="mx-auto size-14 rounded-2xl shadow-[0_8px_24px_rgba(24,134,67,0.25)]" />
        <p className="mt-6 text-5xl font-semibold tracking-[-0.04em] text-[#15803d]">404</p>
        <h1 className="mt-2 text-xl font-semibold">This page does not exist</h1>
        <p className="mx-auto mt-2 max-w-sm text-sm leading-6 text-[#66736f]">The link may be out of date or the page may have been removed.</p>
        <div className="mt-7 grid gap-3">
          <button type="button" onClick={() => setLocation("/")} className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-[#15803d] text-sm font-semibold text-white shadow-sm transition hover:bg-[#166534]">
            Go to the home page
          </button>
          <Link href="/order/status" className="inline-flex items-center justify-center gap-1.5 text-sm font-semibold text-[#15803d] hover:underline">
            <Compass className="size-4" /> Track an order instead <ArrowLeft className="size-3.5 rotate-180" />
          </Link>
        </div>
      </div>
    </main>
  </div>;
}
