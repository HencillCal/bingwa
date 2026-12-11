import { Clock3, ReceiptText, ShieldCheck, UserRound } from "lucide-react";
import { startGoogleLogin, googleConfigured } from "@/const";
import { useAuth } from "@/_core/hooks/useAuth";
import { trpc } from "@/lib/trpc";
import { SiteHeader } from "@/components/SiteHeader";
import { AuthCard, AuthLayout, primaryButtonClass, secondaryButtonClass } from "@/components/AuthFrame";
import { Button } from "@/components/ui/button";

function formatDate(value: string | Date) {
  return new Intl.DateTimeFormat("en-KE", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
}

export default function AccountOrders() {
  const auth = useAuth();
  const ordersQuery = trpc.orders.mine.useQuery(undefined, { enabled: auth.isAuthenticated });

  if (!auth.isAuthenticated) {
    return <AuthLayout title="Sign in to view order history" subtitle="Your customer account keeps purchase records private to you. You can browse the storefront and track orders without signing in.">
      <AuthCard>
        <div className="grid gap-3">
          <button type="button" onClick={() => { window.location.href = "/login"; }} className={primaryButtonClass}>Sign in</button>
          <button type="button" onClick={() => { window.location.href = "/signup"; }} className={secondaryButtonClass}>Create an account</button>
          {googleConfigured() && <button type="button" onClick={() => startGoogleLogin()} className="h-10 text-sm font-medium text-[#66736f] hover:text-[#3f544d]">Or continue with Google</button>}
        </div>
      </AuthCard>
    </AuthLayout>;
  }

  return (
    <div className="min-h-screen bg-[#f6f7f6] text-[#1b2a26]">
      <SiteHeader />
      <main className="mx-auto max-w-5xl px-5 py-10 sm:px-8 sm:py-14">
        <div className="max-w-2xl">
          <p className="text-xs font-bold uppercase tracking-[0.18em] text-[#15803d]">My orders</p>
          <h1 className="mt-3 text-4xl font-semibold tracking-[-0.05em] sm:text-5xl">Your purchases, in one place.</h1>
          <p className="mt-5 text-base leading-7 text-[#5c6b63]">Orders stay scoped to your account. Payment and fulfilment states remain separate as the live checkout phases are enabled.</p>
        </div>

        <section className="mt-10">
          <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
            <div className="flex items-center gap-3">
              <div className="grid size-10 place-items-center rounded-full bg-[#e8f5ec] text-[#15803d]"><UserRound className="size-5" /></div>
              <div>
                <p className="text-sm font-semibold">{auth.user?.name || auth.user?.email || "Signed-in customer"}</p>
                <p className="mt-1 text-xs text-[#8b9892]">{auth.user?.email || "Signed in"}</p>
              </div>
            </div>
            <span className="inline-flex items-center gap-2 text-xs text-[#5c6b63]"><ShieldCheck className="size-4 text-[#15803d]" /> Orders are account-scoped</span>
          </div>

          {ordersQuery.isLoading ? (
            <div className="mt-6 rounded-3xl border border-[#e2e6e3] bg-white p-8 text-sm text-[#5c6b63]">Loading your orders…</div>
          ) : ordersQuery.error ? (
            <div className="mt-6 rounded-3xl border border-[#f0d5cd] bg-[#fdf3f0] p-8 text-sm text-[#b14e38]">We could not load order history yet. The account is signed in, but order persistence is still being connected.</div>
          ) : ordersQuery.data?.length === 0 ? (
            <div className="mt-6 rounded-3xl border border-dashed border-[#cfd8d2] bg-white px-6 py-14 text-center">
              <ReceiptText className="mx-auto size-8 text-[#8b9892]" />
              <h2 className="mt-4 text-xl font-semibold">No purchases yet</h2>
              <p className="mx-auto mt-2 max-w-md text-sm leading-6 text-[#5c6b63]">Once a live order is created and payment is confirmed, it will appear here with its package, amount, date, and status.</p>
              <Button asChild className="mt-6 rounded-full bg-[#15803d] text-white hover:bg-[#166534]"><a href="/order/status">Track an order</a></Button>
            </div>
          ) : (
            <div className="mt-6 space-y-3">
              {ordersQuery.data?.map(order => (
                <article key={order.id} className="rounded-3xl border border-[#e2e6e3] bg-white p-5 shadow-sm">
                  <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-start">
                    <div>
                      <p className="text-xs font-bold uppercase tracking-[0.14em] text-[#15803d]">Order {order.publicId}</p>
                      <p className="mt-2 text-sm text-[#5c6b63]">{formatDate(order.createdAt)}</p>
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="inline-flex items-center gap-2 rounded-full bg-[#eef4ef] px-3 py-1.5 text-xs font-semibold text-[#1b2a26]"><Clock3 className="size-3.5" /> {order.status}</span>
                      <span className="text-lg font-semibold">KES {order.totalKes.toLocaleString()}</span>
                    </div>
                  </div>
                  <div className="mt-4 border-t border-[#edf1ed] pt-4 text-sm text-[#5c6b63]">
                    {order.items.map(item => <p key={item.id}>{item.productNameSnapshot} · {item.valueSnapshot} · Qty {item.quantity}</p>)}
                  </div>
                </article>
              ))}
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
