import type { ReactNode } from "react";
import { ExternalLink } from "lucide-react";
import { BackButton } from "@/components/BackButton";
import { SiteHeader } from "@/components/SiteHeader";
import { trpc } from "@/lib/trpc";

export function SellerShell({ title, subtitle, actions, children }: { title: string; subtitle?: string; actions?: ReactNode; children: ReactNode }) {
  const dashboardQuery = trpc.seller.dashboard.useQuery(undefined);
  const storefront = dashboardQuery.data?.storefront;

  return <div className="min-h-screen bg-[#f6f7f6] text-[#1b2a26]">
    <SiteHeader
      drawerFooter={storefront && <a href={`/store/${storefront.slug}`} className="flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium text-[#42554f] hover:bg-[#f3f5f4]">
        <ExternalLink className="size-[18px] text-[#7b8a85]" /> View my shop
      </a>}
    />

    <main className="mx-auto max-w-6xl px-4 py-7 sm:px-6 sm:py-9">
      <div className="mb-4"><BackButton /></div>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-[-0.03em] sm:text-3xl">{title}</h1>
          {subtitle && <p className="mt-2 max-w-2xl text-sm leading-6 text-[#66736f]">{subtitle}</p>}
        </div>
        {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
      </div>
      <div className="mt-6">{children}</div>
    </main>
  </div>;
}
