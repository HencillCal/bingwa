import { useMemo, useState } from "react";
import { format } from "date-fns";
import { MessageSquareText, Send, UsersRound } from "lucide-react";
import { useAuth } from "@/_core/hooks/useAuth";
import { SellerShell } from "@/components/SellerShell";
import { SellerAccessShell } from "@/components/SellerAccessShell";
import { trpc } from "@/lib/trpc";
import { countSmsParts, renderSmsTemplate, SMS_TEMPLATES, type SmsTemplateKey } from "@shared/sms";

type RecipientFilter = "ALL" | "ACTIVE_ONLY" | "FILTERED" | "MANUAL";
type SimSlot = "AUTO" | "SIM1" | "SIM2";

const filterLabels: Record<RecipientFilter, string> = {
  ALL: "All Customers",
  ACTIVE_ONLY: "Active Only",
  FILTERED: "Current Filter",
  MANUAL: "Manual Selection",
};

const filterHints: Record<RecipientFilter, string> = {
  ALL: "Every customer except blacklisted ones.",
  ACTIVE_ONLY: "Only customers with Active status.",
  FILTERED: "Customers matching the search and status below.",
  MANUAL: "Only the customers you tick below.",
};

const statusTone: Record<string, string> = {
  QUEUED: "bg-[#fff7df] text-[#80651f]",
  RUNNING: "bg-[#e8f1fb] text-[#1d5fae]",
  COMPLETED: "bg-[#eaf6ef] text-[#128a3e]",
  FAILED: "bg-[#fdf4f2] text-[#b34037]",
  CANCELLED: "bg-[#f3f5f4] text-[#7b8a85]",
  DRAFT: "bg-[#f3f5f4] text-[#7b8a85]",
};

const recipientTone: Record<string, string> = {
  PENDING: "bg-[#fff7df] text-[#80651f]",
  SENT: "bg-[#eaf6ef] text-[#128a3e]",
  FAILED: "bg-[#fdf4f2] text-[#b34037]",
  SKIPPED: "bg-[#f3f5f4] text-[#7b8a85]",
};

export default function SellerBulkSms() {
  const auth = useAuth();
  const isSeller = auth.user?.role === "seller";
  const [templateKey, setTemplateKey] = useState<SmsTemplateKey | "">("");
  const [message, setMessage] = useState("");
  const [filter, setFilter] = useState<RecipientFilter>("ALL");
  const [search, setSearch] = useState("");
  const [filterStatus, setFilterStatus] = useState<"ALL" | "ACTIVE" | "AUTO_OFF" | "BLACKLISTED">("ALL");
  const [manualIds, setManualIds] = useState<number[]>([]);
  const [simSlot, setSimSlot] = useState<SimSlot>("AUTO");
  const [selectedCampaignId, setSelectedCampaignId] = useState<number | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const previewInput = useMemo(() => ({
    recipientFilter: filter,
    search: search || undefined,
    status: filterStatus,
    manualCustomerIds: manualIds.length > 0 ? manualIds : undefined,
  }), [filter, search, filterStatus, manualIds]);
  const previewQuery = trpc.seller.bulkSms.previewRecipients.useQuery(previewInput, { enabled: isSeller });
  const customersQuery = trpc.seller.customers.list.useQuery(
    { search: search || undefined, status: "ALL" },
    { enabled: isSeller && (filter === "MANUAL" || filter === "FILTERED") },
  );
  const campaignsQuery = trpc.seller.bulkSms.list.useQuery(undefined, { enabled: isSeller });
  const detailQuery = trpc.seller.bulkSms.get.useQuery(
    { campaignId: selectedCampaignId ?? 0 },
    { enabled: isSeller && selectedCampaignId !== null, refetchInterval: query => (query.state.data?.status === "QUEUED" || query.state.data?.status === "RUNNING") ? 5000 : false },
  );
  const utils = trpc.useUtils();

  const createMutation = trpc.seller.bulkSms.create.useMutation({
    onSuccess: campaign => {
      setNotice(`Campaign queued for ${campaign.recipientCount} recipient${campaign.recipientCount === 1 ? "" : "s"}. Your executor phone will send them one by one${campaign.blacklistedExcluded > 0 ? ` (${campaign.blacklistedExcluded} blacklisted excluded)` : ""}.`);
      setError(null);
      setSelectedCampaignId(campaign.id);
      utils.seller.bulkSms.list.invalidate();
    },
    onError: err => setError(err.message),
  });
  const cancelMutation = trpc.seller.bulkSms.cancel.useMutation({
    onSuccess: () => {
      setNotice("Campaign cancelled. Recipients not yet sent were skipped.");
      utils.seller.bulkSms.list.invalidate();
      utils.seller.bulkSms.get.invalidate();
    },
    onError: err => setError(err.message),
  });

  if (!auth.isAuthenticated) return <SellerAccessShell title="Sign in to send bulk SMS" body="Bulk SMS is available once you sign in as a seller." action="Sign in" onAction={() => { window.location.href = "/login"; }} />;
  if (!isSeller) return <SellerAccessShell title="Seller access required" body="Complete seller onboarding before sending bulk SMS." action="Open seller onboarding" onAction={() => { window.location.href = "/seller"; }} />;
  if (campaignsQuery.error) return <SellerAccessShell title="Bulk SMS is unavailable" body={campaignsQuery.error.message} action="Back to dashboard" onAction={() => { window.location.href = "/seller/dashboard"; }} />;

  const parts = countSmsParts(message);
  const preview = previewQuery.data;
  const recipientCount = preview?.recipients.length ?? 0;
  const canSend = message.trim().length > 0 && recipientCount > 0 && parts.parts <= 5 && !createMutation.isPending;
  const manualCustomers = customersQuery.data?.customers ?? [];
  const campaigns = campaignsQuery.data ?? [];
  const detail = detailQuery.data;

  const pickTemplate = (key: SmsTemplateKey | "") => {
    setTemplateKey(key);
    if (!key) return;
    const template = SMS_TEMPLATES.find(item => item.key === key);
    if (template) setMessage(renderSmsTemplate(template.text, {}));
  };

  const toggleManual = (customerId: number) => {
    setManualIds(current => current.includes(customerId) ? current.filter(id => id !== customerId) : [...current, customerId]);
  };

  const send = () => {
    setError(null);
    setNotice(null);
    createMutation.mutate({
      message,
      templateKey: templateKey || null,
      recipientFilter: filter,
      search: search || undefined,
      status: filterStatus,
      manualCustomerIds: manualIds.length > 0 ? manualIds : undefined,
      simSlot,
    });
  };

  return <SellerShell title="Bulk SMS" subtitle="Send one message to many customers at once, from your executor phone. SMS charges apply per recipient, charged by your carrier.">
    {notice ? <p className="mb-4 rounded-lg border border-[#cfe8d8] bg-[#eaf6ef] px-4 py-3 text-sm text-[#0f7a37]">{notice}</p> : null}
    {error ? <p className="mb-4 rounded-lg border border-[#f3d2cf] bg-[#fdf4f2] px-4 py-3 text-sm text-[#b34037]">{error}</p> : null}

    <div className="grid gap-4 lg:grid-cols-3">
      {/* Step 1 — Compose Message */}
      <section className="rounded-2xl border border-[#e7ebe8] bg-white p-5 shadow-sm">
        <p className="text-xs font-bold uppercase tracking-wide text-[#8a9791]">Step 1</p>
        <h2 className="mt-1 text-base font-bold text-[#1b2a26]">Compose Message</h2>
        <label className="mt-4 block text-xs font-semibold text-[#5d6f68]" htmlFor="bulk-sms-template">Template</label>
        <select
          id="bulk-sms-template"
          value={templateKey}
          onChange={event => pickTemplate(event.target.value as SmsTemplateKey | "")}
          className="mt-1 h-10 w-full rounded-lg border border-[#dfe6e1] bg-white px-3 text-sm outline-none focus:border-[#16a34a]"
        >
          <option value="">No template — write your own</option>
          {SMS_TEMPLATES.map(template => (
            <option key={template.key} value={template.key}>{template.label}</option>
          ))}
        </select>
        <label className="mt-4 block text-xs font-semibold text-[#5d6f68]" htmlFor="bulk-sms-message">Message</label>
        <textarea
          id="bulk-sms-message"
          value={message}
          onChange={event => setMessage(event.target.value)}
          rows={5}
          maxLength={2000}
          placeholder="Write your message…"
          className="mt-1 w-full rounded-lg border border-[#dfe6e1] px-3 py-2 text-sm outline-none focus:border-[#16a34a]"
        />
        <p className="mt-2 text-xs text-[#8a9791]">
          {parts.characters} characters · {parts.parts} SMS {parts.parts === 1 ? "part" : "parts"} per recipient ({parts.encoding === "GSM_7BIT" ? "GSM" : "Unicode"} · {parts.charsPerPart} chars/part)
        </p>
        {parts.parts > 5 ? <p className="mt-1 text-xs font-semibold text-[#b34037]">Message is too long — shorten it to {5} parts or fewer.</p> : null}
      </section>

      {/* Step 2 — Choose Recipients */}
      <section className="rounded-2xl border border-[#e7ebe8] bg-white p-5 shadow-sm">
        <p className="text-xs font-bold uppercase tracking-wide text-[#8a9791]">Step 2</p>
        <h2 className="mt-1 text-base font-bold text-[#1b2a26]">Choose Recipients</h2>
        <div className="mt-4 flex flex-col gap-2">
          {(Object.keys(filterLabels) as RecipientFilter[]).map(option => (
            <label key={option} className={`flex cursor-pointer items-start gap-2 rounded-lg border px-3 py-2 text-sm ${filter === option ? "border-[#16a34a] bg-[#eaf6ef]" : "border-[#dfe6e1]"}`}>
              <input type="radio" name="bulk-sms-filter" value={option} checked={filter === option} onChange={() => setFilter(option)} className="mt-0.5 accent-[#16a34a]" />
              <span>
                <span className="font-semibold text-[#1b2a26]">{filterLabels[option]}</span>
                <span className="block text-xs text-[#8a9791]">{filterHints[option]}</span>
              </span>
            </label>
          ))}
        </div>
        {filter === "FILTERED" ? (
          <div className="mt-3 flex gap-2">
            <input
              value={search}
              onChange={event => setSearch(event.target.value)}
              placeholder="Search name or phone…"
              className="h-10 min-w-0 flex-1 rounded-lg border border-[#dfe6e1] px-3 text-sm outline-none focus:border-[#16a34a]"
            />
            <select
              value={filterStatus}
              onChange={event => setFilterStatus(event.target.value as typeof filterStatus)}
              className="h-10 rounded-lg border border-[#dfe6e1] bg-white px-2 text-sm outline-none focus:border-[#16a34a]"
            >
              <option value="ALL">All statuses</option>
              <option value="ACTIVE">Active</option>
              <option value="AUTO_OFF">Auto Off</option>
              <option value="BLACKLISTED">Blacklisted</option>
            </select>
          </div>
        ) : null}
        {filter === "MANUAL" ? (
          <div className="mt-3">
            <input
              value={search}
              onChange={event => setSearch(event.target.value)}
              placeholder="Search customers to tick…"
              className="h-10 w-full rounded-lg border border-[#dfe6e1] px-3 text-sm outline-none focus:border-[#16a34a]"
            />
            <ul className="mt-2 max-h-56 divide-y divide-[#f0f3f1] overflow-y-auto rounded-lg border border-[#eef1ef]">
              {manualCustomers.length === 0 ? <li className="px-3 py-3 text-xs text-[#8a9791]">No customers match. Add customers from your orders first.</li> : manualCustomers.map(customer => (
                <li key={customer.id}>
                  <label className="flex cursor-pointer items-center gap-2 px-3 py-2 text-sm hover:bg-[#f7f9f7]">
                    <input type="checkbox" checked={manualIds.includes(customer.id)} onChange={() => toggleManual(customer.id)} className="accent-[#16a34a]" />
                    <span className="min-w-0">
                      <span className="block truncate font-semibold text-[#1b2a26]">{customer.name ?? "Unnamed customer"}</span>
                      <span className="block font-mono text-xs text-[#8a9791]">{customer.phone}</span>
                    </span>
                  </label>
                </li>
              ))}
            </ul>
            <p className="mt-1 text-xs text-[#8a9791]">{manualIds.length} selected</p>
          </div>
        ) : null}
        <p className="mt-4 rounded-lg bg-[#f3f5f4] px-3 py-2 text-sm font-semibold text-[#1b2a26]">
          {previewQuery.isLoading ? "Counting recipients…" : `${recipientCount.toLocaleString()} recipient${recipientCount === 1 ? "" : "s"} selected`}
          {preview && preview.blacklistedExcluded > 0 ? ` · ${preview.blacklistedExcluded} blacklisted excluded` : ""}
        </p>
      </section>

      {/* Step 3 — Send */}
      <section className="rounded-2xl border border-[#e7ebe8] bg-white p-5 shadow-sm">
        <p className="text-xs font-bold uppercase tracking-wide text-[#8a9791]">Step 3</p>
        <h2 className="mt-1 text-base font-bold text-[#1b2a26]">Send</h2>
        <label className="mt-4 block text-xs font-semibold text-[#5d6f68]" htmlFor="bulk-sms-sim">SIM to Use — Bulk SMS only</label>
        <select
          id="bulk-sms-sim"
          value={simSlot}
          onChange={event => setSimSlot(event.target.value as SimSlot)}
          className="mt-1 h-10 w-full rounded-lg border border-[#dfe6e1] bg-white px-3 text-sm outline-none focus:border-[#16a34a]"
        >
          <option value="AUTO">Auto (your selected line)</option>
          <option value="SIM1">SIM 1</option>
          <option value="SIM2">SIM 2</option>
        </select>
        <p className="mt-4 text-sm text-[#5d6f68]">
          {recipientCount.toLocaleString()} recipient{recipientCount === 1 ? "" : "s"} · {parts.parts} SMS {parts.parts === 1 ? "part" : "parts"} per recipient · about {recipientCount * parts.parts} SMS in total.
        </p>
        <p className="mt-1 text-xs text-[#8a9791]">Your executor phone sends each message one by one. SMS charges apply per recipient, charged by your carrier — no USSD tokens are used.</p>
        <button
          type="button"
          disabled={!canSend}
          onClick={send}
          className="mt-4 inline-flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-[#16a34a] px-4 text-sm font-bold text-white hover:bg-[#128a3e] disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Send className="size-4" /> {createMutation.isPending ? "Queueing…" : message.trim().length === 0 ? "Write a message first" : "Send Bulk SMS"}
        </button>
      </section>
    </div>

    {/* Campaign progress / results */}
    {detail ? (
      <section className="mt-4 rounded-2xl border border-[#e7ebe8] bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-[#1b2a26]">Campaign #{detail.id}</h2>
            <p className="mt-1 text-sm text-[#5d6f68]">{detail.message}</p>
            <p className="mt-1 text-xs text-[#8a9791]">
              {detail.sentCount} sent · {detail.failedCount} failed · {detail.pendingCount} pending of {detail.recipientCount} · SIM {detail.simSlot} · created {format(new Date(detail.createdAt), "d MMM yyyy, HH:mm")}
            </p>
          </div>
          <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${statusTone[detail.status] ?? ""}`}>{detail.status}</span>
        </div>
        {(detail.status === "QUEUED" || detail.status === "RUNNING") ? (
          <button
            type="button"
            disabled={cancelMutation.isPending}
            onClick={() => { if (window.confirm("Cancel this campaign? Recipients not yet sent will be skipped.")) cancelMutation.mutate({ campaignId: detail.id }); }}
            className="mt-3 inline-flex h-9 items-center rounded-lg border border-[#dfe6e1] px-3 text-xs font-bold text-[#b34037] hover:bg-[#fdf4f2] disabled:opacity-60"
          >
            Cancel campaign
          </button>
        ) : null}
        <ul className="mt-4 max-h-72 divide-y divide-[#f0f3f1] overflow-y-auto rounded-lg border border-[#eef1ef]">
          {detail.recipients.map(recipient => (
            <li key={recipient.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm">
              <span className="min-w-0">
                <span className="block font-semibold text-[#1b2a26]">{recipient.name ?? "Unnamed customer"}</span>
                <span className="block font-mono text-xs text-[#8a9791]">{recipient.phone}</span>
                {recipient.error ? <span className="block text-xs text-[#b34037]">{recipient.error}</span> : null}
              </span>
              <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${recipientTone[recipient.status] ?? ""}`}>{recipient.status}</span>
            </li>
          ))}
        </ul>
      </section>
    ) : null}

    {/* Campaign history */}
    <section className="mt-4 overflow-hidden rounded-2xl border border-[#e7ebe8] bg-white shadow-sm">
      <div className="flex items-center gap-2 border-b border-[#eef1ef] px-5 py-4">
        <MessageSquareText className="size-4 text-[#8a9791]" />
        <h2 className="text-base font-bold text-[#1b2a26]">Campaigns</h2>
      </div>
      {campaigns.length === 0 ? (
        <div className="px-5 py-12 text-center">
          <UsersRound className="mx-auto size-8 text-[#b6c2bc]" />
          <p className="mt-3 text-sm font-semibold text-[#3f544d]">No bulk SMS campaigns yet</p>
          <p className="mx-auto mt-1 max-w-sm text-sm text-[#8a9791]">Write a message, pick your recipients and send — campaigns and their results will appear here.</p>
        </div>
      ) : (
        <ul className="divide-y divide-[#f0f3f1]">
          {campaigns.map(campaign => (
            <li key={campaign.id}>
              <button type="button" onClick={() => setSelectedCampaignId(campaign.id)} className="flex w-full flex-wrap items-center justify-between gap-3 px-5 py-4 text-left hover:bg-[#f7f9f7]">
                <span className="min-w-0">
                  <span className="block truncate text-sm font-semibold text-[#1b2a26]">{campaign.message}</span>
                  <span className="mt-1 block text-xs text-[#8a9791]">
                    #{campaign.id} · {campaign.recipientCount} recipients · {campaign.sentCount} sent · {campaign.failedCount} failed · {campaign.pendingCount} pending · {format(new Date(campaign.createdAt), "d MMM yyyy, HH:mm")}
                  </span>
                </span>
                <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${statusTone[campaign.status] ?? ""}`}>{campaign.status}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  </SellerShell>;
}
