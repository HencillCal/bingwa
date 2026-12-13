import { useState } from "react";
import { format } from "date-fns";
import { Copy, Inbox, RotateCcw, Search } from "lucide-react";
import { useAuth } from "@/_core/hooks/useAuth";
import { SellerShell } from "@/components/SellerShell";
import { SellerAccessShell } from "@/components/SellerAccessShell";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";

// Phase 49 — M-PESA Messages. Payment SMS the executor phone synced from
// verified senders (Advanced Setup → Verified senders). A message here
// is evidence to read, not a verified payment: Rerun links it to a
// payment the server already verified by receipt code, or flags a
// matching waiting order for manual review. It never marks an order
// paid from SMS text alone.

const STATUS_LABELS: Record<string, string> = {
  NEW: "New",
  MATCHED: "Matched",
  IGNORED: "Ignored",
  RERUN_QUEUED: "Needs review",
};

const STATUS_TONES: Record<string, string> = {
  NEW: "bg-[#eef3ff] text-[#3455a8]",
  MATCHED: "bg-[#eaf6ef] text-[#15803d]",
  IGNORED: "bg-[#f1f3f2] text-[#66736f]",
  RERUN_QUEUED: "bg-[#fff7df] text-[#80651f]",
};

export default function SellerMpesaInbox() {
  const auth = useAuth();
  const isSeller = auth.user?.role === "seller" || auth.user?.role === "admin";
  const [search, setSearch] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<number | null>(null);
  const utils = trpc.useUtils();
  const inboxQuery = trpc.seller.inbox.list.useQuery(
    { search: search.trim() || undefined, limit: 100 },
    { enabled: isSeller },
  );
  const rerunMutation = trpc.seller.inbox.rerun.useMutation({
    onSuccess: async result => {
      setNotice(result.note);
      await utils.seller.inbox.list.invalidate();
    },
    onError: error => setNotice(error.message),
  });

  if (!auth.isAuthenticated) return <SellerAccessShell title="Sign in for M-PESA Messages" body="M-PESA Messages shows payment messages synced from your executor phone." action="Sign in" onAction={() => { window.location.href = "/login"; }} secondary={{ label: "Create an account", href: "/signup" }} />;
  if (!isSeller) return <SellerAccessShell title="Seller access required" body="Complete seller onboarding before opening M-PESA Messages." action="Open seller onboarding" onAction={() => { window.location.href = "/seller"; }} />;
  if (inboxQuery.error) return <SellerAccessShell title="Seller access is not active" body={inboxQuery.error.message} action="Review onboarding" onAction={() => { window.location.href = "/seller"; }} />;

  const messages = inboxQuery.data ?? [];

  const copyMessage = async (id: number, body: string) => {
    try {
      await navigator.clipboard.writeText(body);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId(current => (current === id ? null : current)), 2000);
    } catch {
      setNotice("Copy failed — select the message text and copy it by hand.");
    }
  };

  return <SellerShell
    title="M-PESA Messages"
    subtitle="Payment messages your executor phone synced from verified senders. Rerun re-checks a message: it links to a payment already verified by receipt code, or flags a matching waiting order for your review. A message alone never marks an order paid."
  >
    <section className="rounded-3xl border border-[#dfe9e2] bg-white p-6 shadow-sm">
      <div className="flex flex-wrap items-center gap-3">
        <label className="flex min-w-64 flex-1 items-center gap-2 rounded-full border border-[#d7e3dc] px-4 py-2.5">
          <Search className="size-4 shrink-0 text-[#7b8a85]" />
          <input
            value={search}
            onChange={event => setSearch(event.target.value)}
            placeholder="Search sender, receipt, phone, amount or text…"
            aria-label="Search M-PESA messages"
            className="w-full bg-transparent text-sm outline-none"
          />
        </label>
        <span className="text-sm font-semibold text-[#66736f]">
          {inboxQuery.isLoading ? "Loading…" : `${messages.length} message${messages.length === 1 ? "" : "s"}`}
        </span>
      </div>
      {notice && <p className="mt-4 rounded-2xl bg-[#f2f7f4] px-4 py-3 text-sm font-semibold leading-6 text-[#31524a]">{notice}</p>}

      {!inboxQuery.isLoading && messages.length === 0 && (
        <div className="mt-8 grid place-items-center gap-2 py-10 text-center">
          <Inbox className="size-8 text-[#9db4a8]" />
          <p className="font-bold">No M-PESA messages yet</p>
          <p className="max-w-md text-sm leading-6 text-[#66736f]">
            Turn on “Sync M-PESA messages” in Advanced Setup, allow SMS permission on the executor
            phone, and payment messages from your verified senders will appear here.
          </p>
          <a href="/seller/advanced-setup" className="mt-2 rounded-full bg-[#087e58] px-5 py-2.5 text-sm font-bold text-white hover:bg-[#065f43]">
            Open Advanced Setup
          </a>
        </div>
      )}

      <div className="mt-5 grid gap-3">
        {messages.map(message => (
          <article key={message.id} className="rounded-2xl border border-[#e4ece6] p-4">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-bold">{message.sender}</span>
              <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${STATUS_TONES[message.status] ?? STATUS_TONES.NEW}`}>
                {STATUS_LABELS[message.status] ?? message.status}
              </span>
              {message.amountKes !== null && <span className="text-sm font-bold text-[#0d6b5d]">KES {message.amountKes.toLocaleString()}</span>}
              {message.phone && <span className="font-mono text-xs text-[#5f7168]">{message.phone}</span>}
              {message.receiptCode && <span className="font-mono text-xs text-[#5f7168]">{message.receiptCode}</span>}
              <span className="ml-auto text-xs text-[#7b8a85]">
                {format(new Date(message.receivedAt), "EEE d MMM yyyy, HH:mm")}
              </span>
            </div>
            <p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-[#31524a]">{message.body}</p>
            {message.matchedOrderReference && (
              <p className="mt-2 text-xs font-semibold text-[#5f7168]">
                Order: <span className="font-mono">{message.matchedOrderReference}</span>
              </p>
            )}
            {message.rerunNote && <p className="mt-1 text-xs leading-5 text-[#80651f]">{message.rerunNote}</p>}
            <div className="mt-3 flex flex-wrap gap-2">
              <Button
                type="button"
                variant="outline"
                className="rounded-full"
                onClick={() => copyMessage(message.id, message.body)}
              >
                <Copy className="size-4" /> {copiedId === message.id ? "Copied" : "Copy"}
              </Button>
              <Button
                type="button"
                disabled={rerunMutation.isPending}
                onClick={() => { setNotice(null); rerunMutation.mutate({ messageId: message.id }); }}
                className="rounded-full bg-[#087e58] text-white hover:bg-[#065f43]"
              >
                <RotateCcw className="size-4" /> Rerun
              </Button>
            </div>
          </article>
        ))}
      </div>
    </section>
  </SellerShell>;
}
