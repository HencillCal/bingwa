import { useMemo, useRef, useState } from "react";
import { Check, Clock, Database, Download, Grid3x3, Landmark, MoreVertical, Pencil, Plus, RefreshCw, Share2, ShieldCheck, Smartphone, Tag, Trash2, Upload, X } from "lucide-react";
import { Link } from "wouter";
import { useAuth } from "@/_core/hooks/useAuth";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { SellerShell } from "@/components/SellerShell";
import { SellerAccessShell } from "@/components/SellerAccessShell";

const emptyPlan = {
  category: "Hourly Data",
  name: "",
  value: "",
  validity: "",
  description: "",
  ussdCode: "",
  priceKes: "",
  referencePriceKes: "",
  paymentMode: "TILL_SIM" as "TILL_SIM" | "ALL",
  executeSim: "SIM1" as "SIM1" | "SIM2",
  notificationSim: "SIM1" as "SIM1" | "SIM2",
  autoRetry: true,
  autoRetryMax: 1,
  pointsEnabled: false,
  available: true,
};
type PlanDraft = typeof emptyPlan;

type CatalogueRow = {
  product: { id: number; category: string; name: string; value: string; validity: string; description: string | null; updatedAt: Date };
  offer: {
    id: number; priceKes: number; available: boolean; ussdCode: string | null; referencePriceKes: number | null;
    paymentMode: "TILL_SIM" | "ALL"; executeSim: "SIM1" | "SIM2"; notificationSim: "SIM1" | "SIM2";
    autoRetry: boolean; autoRetryMax: number; pointsEnabled: boolean; updatedAt: Date;
    externalKey: string | null; isTunukiwa: boolean; alternativeOfferId: number | null;
    confirmationSmsEnabled: boolean; confirmationSmsTemplate: string | null;
    confirmationSmsSimSlot: "SIM1" | "SIM2" | null;
  };
  schedules: { startTime: string; endTime: string }[];
  alternativeName: string | null;
  alternativeExternalKey: string | null;
  hasSignature: boolean;
};

type ImportSummary = {
  title: string;
  imported: number;
  updated?: number;
  skipped: number;
  errors: { message: string; externalKey?: string }[];
  warnings: { message: string; externalKey?: string }[];
};

export default function SellerPlans() {
  const auth = useAuth();
  const isSeller = auth.user?.role === "seller" || auth.user?.role === "admin";
  const catalogueQuery = trpc.seller.catalogue.list.useQuery(undefined, { enabled: isSeller });
  const dashboardQuery = trpc.seller.dashboard.useQuery(undefined, { enabled: isSeller });
  const createMutation = trpc.seller.catalogue.create.useMutation({ onSuccess: () => { catalogueQuery.refetch(); closeForm(); } });
  const updateMutation = trpc.seller.catalogue.update.useMutation({ onSuccess: () => catalogueQuery.refetch() });
  const deleteMutation = trpc.seller.catalogue.delete.useMutation({
    onSuccess: () => { catalogueQuery.refetch(); setSelectedIds([]); setConfirmDelete(null); setMenuFor(null); },
  });
  const openShopMutation = trpc.seller.storefront.update.useMutation({ onSuccess: () => dashboardQuery.refetch() });

  // Phase 11 — Import/Export Offers + Signatures (Bingwa Auto APK port).
  const [catalogueMenuOpen, setCatalogueMenuOpen] = useState(false);
  const [importSummary, setImportSummary] = useState<ImportSummary | null>(null);
  const [confirmDefault, setConfirmDefault] = useState(false);
  const importOffersInputRef = useRef<HTMLInputElement | null>(null);
  const importSignaturesInputRef = useRef<HTMLInputElement | null>(null);
  const importOffersMutation = trpc.seller.catalogue.importOffers.useMutation({
    onSuccess: result => { setImportSummary({ title: "Offers imported", ...result }); catalogueQuery.refetch(); },
    onError: error => setImportSummary({ title: "Offers import failed", imported: 0, skipped: 0, errors: [{ message: error.message }], warnings: [] }),
  });
  const importSignaturesMutation = trpc.seller.catalogue.importSignatures.useMutation({
    onSuccess: result => { setImportSummary({ title: "Signatures imported", ...result }); catalogueQuery.refetch(); },
    onError: error => setImportSummary({ title: "Signatures import failed", imported: 0, skipped: 0, errors: [{ message: error.message }], warnings: [] }),
  });
  const exportOffersMutation = trpc.seller.catalogue.exportOffers.useMutation({
    onSuccess: result => {
      downloadJson("bingwa-offers.json", result.offers);
      setImportSummary({ title: "Offers exported", imported: result.offers.length, skipped: 0, errors: [], warnings: result.excludedManualCount > 0 ? [{ message: `${result.excludedManualCount} manual plan(s) were not exported: only plans with an import key round-trip exactly.` }] : [] });
    },
    onError: error => setImportSummary({ title: "Offers export failed", imported: 0, skipped: 0, errors: [{ message: error.message }], warnings: [] }),
  });
  const exportSignaturesMutation = trpc.seller.catalogue.exportSignatures.useMutation({
    onSuccess: result => {
      downloadJson("bingwa-signatures.json", result.signatures);
      setImportSummary({ title: "Signatures exported", imported: result.signatures.length, skipped: 0, errors: [], warnings: result.excludedCount > 0 ? [{ message: `${result.excludedCount} signature(s) were not exported: their offers have no import key.` }] : [] });
    },
    onError: error => setImportSummary({ title: "Signatures export failed", imported: 0, skipped: 0, errors: [{ message: error.message }], warnings: [] }),
  });
  const insertDefaultMutation = trpc.seller.catalogue.insertDefaultCatalog.useMutation({
    onSuccess: result => {
      setConfirmDefault(false);
      setImportSummary({
        title: "Default catalog inserted",
        imported: result.offers.imported + result.signatures.imported,
        updated: result.offers.updated,
        skipped: result.offers.skipped + result.signatures.skipped,
        errors: [...result.offers.errors, ...result.signatures.errors],
        warnings: [...result.offers.warnings, ...result.signatures.warnings],
      });
      catalogueQuery.refetch();
    },
    onError: error => { setConfirmDefault(false); setImportSummary({ title: "Default catalog failed", imported: 0, skipped: 0, errors: [{ message: error.message }], warnings: [] }); },
  });

  const downloadJson = (filename: string, data: unknown) => {
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    link.click();
    URL.revokeObjectURL(url);
  };

  const importJsonFile = async (file: File, kind: "offers" | "signatures") => {
    try {
      const parsed: unknown = JSON.parse(await file.text());
      if (!Array.isArray(parsed)) throw new Error("The file must contain a JSON array.");
      if (kind === "offers") importOffersMutation.mutate({ offers: parsed });
      else importSignaturesMutation.mutate({ signatures: parsed });
    } catch (error) {
      setImportSummary({ title: kind === "offers" ? "Offers import failed" : "Signatures import failed", imported: 0, skipped: 0, errors: [{ message: error instanceof Error ? error.message : "The file could not be read as JSON." }], warnings: [] });
    }
  };

  const [categoryFilter, setCategoryFilter] = useState("All");
  const [draft, setDraft] = useState<PlanDraft | null>(null);
  const [editingProductId, setEditingProductId] = useState<number | null>(null);
  const [menuFor, setMenuFor] = useState<number | null>(null);
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [confirmDelete, setConfirmDelete] = useState<{ ids: number[]; label: string } | null>(null);

  const catalogue = (catalogueQuery.data ?? []) as unknown as CatalogueRow[];
  const categories = useMemo(() => ["All", ...Array.from(new Set(catalogue.map(row => row.product.category)))], [catalogue]);
  const visible = categoryFilter === "All" ? catalogue : catalogue.filter(row => row.product.category === categoryFilter);
  const visibleIds = visible.map(row => row.product.id);
  const allVisibleSelected = visibleIds.length > 0 && visibleIds.every(id => selectedIds.includes(id));
  const toggleSelected = (id: number) => setSelectedIds(current => current.includes(id) ? current.filter(item => item !== id) : [...current, id]);
  const toggleSelectAllVisible = () => setSelectedIds(current => allVisibleSelected
    ? current.filter(id => !visibleIds.includes(id))
    : Array.from(new Set([...current, ...visibleIds])));

  if (!auth.isAuthenticated) return <SellerAccessShell title="Sign in to manage data plans" body="Create USSD fulfilment plans and pair the phone that executes them." action="Sign in" onAction={() => { window.location.href = "/login"; }} secondary={{ label: "Create an account", href: "/signup" }} />;
  if (!isSeller) return <SellerAccessShell title="Seller access required" body="Complete seller onboarding before managing data plans." action="Open seller onboarding" onAction={() => { window.location.href = "/seller"; }} />;
  if (catalogueQuery.error) return <SellerAccessShell title="Seller access is not active" body={catalogueQuery.error.message} action="Review onboarding" onAction={() => { window.location.href = "/seller"; }} />;

  const openNew = () => { setEditingProductId(null); setDraft({ ...emptyPlan }); };
  const openEdit = (row: CatalogueRow) => {
    setEditingProductId(row.product.id);
    setDraft({
      category: row.product.category,
      name: row.product.name,
      value: row.product.value,
      validity: row.product.validity,
      description: row.product.description ?? "",
      ussdCode: row.offer.ussdCode ?? "",
      priceKes: String(row.offer.priceKes),
      referencePriceKes: row.offer.referencePriceKes ? String(row.offer.referencePriceKes) : "",
      paymentMode: row.offer.paymentMode,
      executeSim: row.offer.executeSim,
      notificationSim: row.offer.notificationSim,
      autoRetry: row.offer.autoRetry,
      autoRetryMax: row.offer.autoRetryMax,
      pointsEnabled: row.offer.pointsEnabled,
      available: row.offer.available,
    });
    setMenuFor(null);
  };
  const closeForm = () => { setDraft(null); setEditingProductId(null); };

  const submitPlan = (event: React.FormEvent) => {
    event.preventDefault();
    if (!draft) return;
    const payload = {
      category: draft.category.trim(),
      name: draft.name.trim(),
      value: draft.value.trim(),
      validity: draft.validity.trim(),
      description: draft.description.trim() || null,
      priceKes: Number(draft.priceKes),
      referencePriceKes: draft.referencePriceKes ? Number(draft.referencePriceKes) : null,
      ussdCode: draft.ussdCode.trim() || null,
      paymentMode: draft.paymentMode,
      executeSim: draft.executeSim,
      notificationSim: draft.notificationSim,
      autoRetry: draft.autoRetry,
      autoRetryMax: draft.autoRetryMax,
      pointsEnabled: draft.pointsEnabled,
      available: draft.available,
    };
    if (editingProductId) updateMutation.mutate({ productId: editingProductId, ...payload });
    else createMutation.mutate(payload);
  };

  const togglePlan = (row: CatalogueRow, patch: { available?: boolean; pointsEnabled?: boolean }) => {
    updateMutation.mutate({
      productId: row.product.id,
      category: row.product.category,
      name: row.product.name,
      value: row.product.value,
      validity: row.product.validity,
      description: row.product.description,
      priceKes: row.offer.priceKes,
      ussdCode: row.offer.ussdCode,
      referencePriceKes: row.offer.referencePriceKes,
      paymentMode: row.offer.paymentMode,
      executeSim: row.offer.executeSim,
      notificationSim: row.offer.notificationSim,
      autoRetry: row.offer.autoRetry,
      autoRetryMax: row.offer.autoRetryMax,
      pointsEnabled: patch.pointsEnabled ?? row.offer.pointsEnabled,
      available: patch.available ?? row.offer.available,
    });
  };

  const sharePlans = async () => {
    const text = visible.map(row => `${row.product.name} — KES ${row.offer.priceKes}`).join("\n");
    const slug = dashboardQuery.data?.storefront.slug ?? "";
    const payload = `Data plans${slug ? ` (${slug})` : ""}:\n${text}`;
    if (navigator.share) await navigator.share({ title: "Data plans", text: payload }).catch(() => {});
    else await navigator.clipboard.writeText(payload).catch(() => {});
  };

  const formError = createMutation.error?.message ?? updateMutation.error?.message;

  return <SellerShell
    title="Data plans"
    subtitle="Plans bought through your shop are paid to your till, then executed automatically on your paired phone by dialling the plan USSD code."
    actions={<>
      <Button type="button" variant="outline" className="rounded-full border-[#b9d6c4] text-[#0d6b5d]" onClick={sharePlans}><Share2 className="size-4" /> Share plans</Button>
      <div className="relative">
        <Button type="button" variant="outline" aria-label="Catalogue actions" className="rounded-full border-[#b9d6c4] text-[#0d6b5d]" onClick={() => setCatalogueMenuOpen(open => !open)}><MoreVertical className="size-4" /></Button>
        {catalogueMenuOpen && <div className="absolute right-0 z-10 mt-1 w-72 rounded-2xl border border-[#dfe9e2] bg-white p-1 shadow-lg">
          <button type="button" onClick={() => { setCatalogueMenuOpen(false); setConfirmDefault(true); }} className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-sm hover:bg-[#eef4f0]"><Database className="size-4" /> Insert Default Catalog &amp; Signatures</button>
          <button type="button" onClick={() => { setCatalogueMenuOpen(false); importOffersInputRef.current?.click(); }} className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-sm hover:bg-[#eef4f0]"><Upload className="size-4" /> Import Offers</button>
          <button type="button" onClick={() => { setCatalogueMenuOpen(false); exportOffersMutation.mutate(); }} className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-sm hover:bg-[#eef4f0]"><Download className="size-4" /> Export Offers</button>
          <button type="button" onClick={() => { setCatalogueMenuOpen(false); importSignaturesInputRef.current?.click(); }} className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-sm hover:bg-[#eef4f0]"><Upload className="size-4" /> Import Signatures</button>
          <button type="button" onClick={() => { setCatalogueMenuOpen(false); exportSignaturesMutation.mutate(); }} className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-sm hover:bg-[#eef4f0]"><Download className="size-4" /> Export Signatures</button>
        </div>}
      </div>
      <input ref={importOffersInputRef} type="file" accept=".json,application/json" className="hidden" onChange={event => { const file = event.target.files?.[0]; if (file) void importJsonFile(file, "offers"); event.target.value = ""; }} />
      <input ref={importSignaturesInputRef} type="file" accept=".json,application/json" className="hidden" onChange={event => { const file = event.target.files?.[0]; if (file) void importJsonFile(file, "signatures"); event.target.value = ""; }} />
      <Button type="button" className="rounded-full bg-[#087e58] text-white hover:bg-[#065f43]" onClick={openNew}><Plus className="size-4" /> Add plan</Button>
    </>}
  >
    {importSummary && <section className="mb-5 rounded-3xl border border-[#dfe9e2] bg-white p-5 shadow-sm">
      <div className="flex items-start justify-between gap-3">
        <h2 className="text-base font-bold">{importSummary.title}</h2>
        <button type="button" aria-label="Dismiss" onClick={() => setImportSummary(null)} className="rounded-full p-2 hover:bg-[#eef4f0]"><X className="size-4" /></button>
      </div>
      <p className="mt-1 text-sm text-[#53635d]">
        Imported {importSummary.imported}{importSummary.updated ? ` · Updated ${importSummary.updated}` : ""}{importSummary.skipped > 0 ? ` · Skipped ${importSummary.skipped}` : ""}{importSummary.errors.length > 0 ? ` · ${importSummary.errors.length} error(s)` : ""}{importSummary.warnings.length > 0 ? ` · ${importSummary.warnings.length} warning(s)` : ""}
      </p>
      {importSummary.errors.length > 0 && <ul className="mt-3 grid gap-1 text-sm text-[#b14e38]">{importSummary.errors.map((issue, index) => <li key={index}>• {issue.externalKey ? `${issue.externalKey}: ` : ""}{issue.message}</li>)}</ul>}
      {importSummary.warnings.length > 0 && <ul className="mt-3 grid gap-1 text-sm text-[#8a6d1a]">{importSummary.warnings.map((issue, index) => <li key={index}>• {issue.externalKey ? `${issue.externalKey}: ` : ""}{issue.message}</li>)}</ul>}
    </section>}

    {confirmDefault && <div className="fixed inset-0 z-20 flex items-end justify-center bg-black/40 p-0 sm:items-center sm:p-6" onClick={() => setConfirmDefault(false)}>
      <div onClick={event => event.stopPropagation()} className="w-full max-w-lg rounded-t-3xl bg-white p-6 shadow-xl sm:rounded-3xl">
        <h2 className="text-xl font-bold">Insert Default Catalog &amp; Signatures</h2>
        <p className="mt-3 text-sm text-[#53635d]">This adds the default Bingwa catalog (30 offers) and its verified USSD signatures (17) to your shop. Existing offers are not deleted: offers already in your catalog are updated in place, and running this again adds nothing new. One default offer (1000SMS - 7Days) has a malformed USSD code and will be reported instead of imported.</p>
        <div className="mt-5 flex gap-2">
          <Button type="button" disabled={insertDefaultMutation.isPending} className="rounded-full bg-[#087e58] text-white hover:bg-[#065f43]" onClick={() => insertDefaultMutation.mutate()}>Insert default catalog</Button>
          <Button type="button" variant="outline" className="rounded-full" onClick={() => setConfirmDefault(false)}>Cancel</Button>
        </div>
      </div>
    </div>}

    {dashboardQuery.data?.storefront && dashboardQuery.data.storefront.status !== "open" && <section className="mb-5 rounded-3xl border border-[#f0d9a8] bg-[#fffaf0] p-5 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-bold text-[#80651f]">Your shop is {dashboardQuery.data.storefront.status} — customers cannot see your plans yet</h2>
          <p className="mt-1 text-sm text-[#66736f]">You have {catalogue.filter(row => row.offer.available).length} enabled plan(s). Open the shop to show them on your public shop page.</p>
        </div>
        <Button type="button" disabled={openShopMutation.isPending} className="rounded-full bg-[#087e58] text-white hover:bg-[#065f43]" onClick={() => {
          const shop = dashboardQuery.data!.storefront;
          openShopMutation.mutate({
            name: shop.name,
            supportPhone: shop.supportPhone || "+254769365617",
            contactEmail: shop.contactEmail || "",
            tillNumber: shop.tillNumber || "",
            c2bShortcode: shop.c2bShortcode || "",
            status: "open",
          });
        }}>{openShopMutation.isPending ? "Opening…" : "Open shop"}</Button>
      </div>
      {openShopMutation.error && <p className="mt-2 text-xs font-semibold text-[#b14e38]">{openShopMutation.error.message}</p>}
    </section>}

    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex flex-wrap gap-2">
        {categories.map(category => <button key={category} type="button" onClick={() => setCategoryFilter(category)} className={`rounded-full px-4 py-2 text-sm font-semibold ${categoryFilter === category ? "bg-[#087e58] text-white" : "border border-[#cfe0d4] bg-white text-[#31524a]"}`}>{category}</button>)}
      </div>
      <Link href="/seller/devices" className="inline-flex items-center gap-2 rounded-full border border-[#cfe0d4] bg-white px-4 py-2 text-sm font-semibold text-[#0d6b5d] hover:bg-[#eef7f1]"><Smartphone className="size-4" /> Executor phones</Link>
    </div>

    {visible.length > 0 && <div className="mt-4 flex flex-wrap items-center gap-3 rounded-2xl border border-[#dfe9e2] bg-white px-4 py-3 shadow-sm">
      <label className="inline-flex items-center gap-2 text-sm font-semibold text-[#31524a]">
        <input type="checkbox" checked={allVisibleSelected} onChange={toggleSelectAllVisible} className="size-4 accent-[#087e58]" />
        Select all {categoryFilter === "All" ? "plans" : `${categoryFilter} plans`} ({visible.length})
      </label>
      <span className="text-sm text-[#66736f]">{selectedIds.length} selected</span>
      {selectedIds.length > 0 && <>
        <Button type="button" variant="outline" className="rounded-full border-[#d8b4a5] text-[#b14e38]" onClick={() => setConfirmDelete({ ids: selectedIds, label: `${selectedIds.length} selected plan(s)` })}>
          <Trash2 className="size-4" /> Delete selected
        </Button>
        <Button type="button" variant="outline" className="rounded-full" onClick={() => setSelectedIds([])}>Clear selection</Button>
      </>}
    </div>}

      <section className="mt-5 grid gap-4">
        {visible.length === 0 && <p className="rounded-3xl border border-dashed border-[#bfd4c8] bg-white p-10 text-center text-sm text-[#66736f]">No plans in this category yet. Add your first plan.</p>}
        {visible.map(row => <article key={row.product.id} className="relative rounded-3xl border border-[#dfe9e2] bg-white p-5 shadow-sm">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-3">
              <input type="checkbox" aria-label={`Select ${row.product.name}`} checked={selectedIds.includes(row.product.id)} onChange={() => toggleSelected(row.product.id)} className="mt-1 size-4 shrink-0 accent-[#087e58]" />
              <div>
              <h2 className="text-lg font-bold">{row.product.name}</h2>
              <p className="mt-1 flex flex-wrap items-center gap-2 text-xs font-semibold uppercase tracking-[0.12em] text-[#0a7a52]">
                {row.product.category}
                {row.product.value && <span className="rounded-full bg-[#e8f4ec] px-2 py-0.5 normal-case tracking-normal text-[#0d6b5d]">{row.product.value}</span>}
                {row.product.validity && <span className="rounded-full bg-[#e8f4ec] px-2 py-0.5 normal-case tracking-normal text-[#0d6b5d]">{row.product.validity}</span>}
              </p>
              {(row.offer.isTunukiwa || row.schedules.length > 0 || row.alternativeName || row.hasSignature || row.offer.confirmationSmsEnabled) && <p className="mt-2 flex flex-wrap items-center gap-2 text-xs">
                {row.offer.isTunukiwa && <span className="rounded-full bg-[#fff3d6] px-2 py-0.5 font-bold text-[#8a6d1a]">Tunukiwa</span>}
                {row.schedules.map(schedule => <span key={`${schedule.startTime}-${schedule.endTime}`} className="inline-flex items-center gap-1 rounded-full bg-[#e8f4ec] px-2 py-0.5 font-semibold text-[#0d6b5d]"><Clock className="size-3" /> {schedule.startTime}–{schedule.endTime}{schedule.startTime > schedule.endTime ? " · overnight" : ""}</span>)}
                {row.alternativeName && <span className="rounded-full bg-[#eef1f6] px-2 py-0.5 font-semibold text-[#53635d]">Falls back to: {row.alternativeName}</span>}
                {row.hasSignature && <span className="rounded-full bg-[#e2f4e9] px-2 py-0.5 font-semibold text-[#0b7a52]">Signature verified</span>}
                {row.offer.confirmationSmsEnabled && <span className="rounded-full bg-[#eef1f6] px-2 py-0.5 font-semibold text-[#53635d]">Confirmation SMS{row.offer.confirmationSmsSimSlot ? ` · ${row.offer.confirmationSmsSimSlot.replace("SIM", "SIM ")}` : ""}</span>}
              </p>}
              </div>
            </div>
            <div className="relative">
              <button type="button" aria-label="Plan actions" onClick={() => setMenuFor(menuFor === row.product.id ? null : row.product.id)} className="rounded-full p-2 hover:bg-[#eef4f0]"><MoreVertical className="size-4" /></button>
              {menuFor === row.product.id && <div className="absolute right-0 z-10 mt-1 w-44 rounded-2xl border border-[#dfe9e2] bg-white p-1 shadow-lg">
                <button type="button" onClick={() => openEdit(row)} className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-sm hover:bg-[#eef4f0]"><Pencil className="size-4" /> Edit plan</button>
                <button type="button" onClick={() => togglePlan(row, { available: !row.offer.available })} className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-sm hover:bg-[#eef4f0]">{row.offer.available ? <X className="size-4" /> : <Check className="size-4" />}{row.offer.available ? "Disable plan" : "Enable plan"}</button>
                <button type="button" onClick={() => { setMenuFor(null); setConfirmDelete({ ids: [row.product.id], label: row.product.name }); }} className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-sm font-semibold text-[#b14e38] hover:bg-[#fdf1ec]"><Trash2 className="size-4" /> Delete plan</button>
              </div>}
            </div>
          </div>
          <div className="mt-4 flex flex-wrap gap-2">
            <ToggleChip active={row.offer.available} onClick={() => togglePlan(row, { available: !row.offer.available })} activeLabel="Enabled" inactiveLabel="Disabled" />
            <ToggleChip active={row.offer.pointsEnabled} onClick={() => togglePlan(row, { pointsEnabled: !row.offer.pointsEnabled })} activeLabel="Points: On" inactiveLabel="Points: Off" />
          </div>
          <dl className="mt-4 grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
            <Fact icon={<Grid3x3 className="size-4" />} label="USSD" value={<span className="font-mono text-xs">{row.offer.ussdCode ?? "Not set"}</span>} />
            <Fact icon={<Landmark className="size-4" />} label="Payment Mode" value={row.offer.paymentMode === "TILL_SIM" ? "Till SIM" : "All"} />
            <Fact icon={<Tag className="size-4" />} label="Selling Price" value={`KES ${row.offer.priceKes}`} />
            <Fact icon={<Tag className="size-4" />} label="Safaricom Price" value={row.offer.referencePriceKes ? `KES ${row.offer.referencePriceKes}` : "—"} />
            <Fact icon={<Smartphone className="size-4" />} label="Execute SIM" value={row.offer.executeSim.replace("SIM", "SIM ")} />
            <Fact icon={<Smartphone className="size-4" />} label="Notification SIM" value={row.offer.notificationSim.replace("SIM", "SIM ")} />
            <Fact icon={<RefreshCw className="size-4" />} label="Auto Retry" value={row.offer.autoRetry ? `On · ${row.offer.autoRetryMax}× · Pending/Failed` : "Off"} />
            <Fact icon={<ShieldCheck className="size-4" />} label="Type" value="Simple" />
          </dl>
          <p className="mt-4 text-xs text-[#5f7168]">Last updated: {new Date(row.offer.updatedAt).toLocaleString()}</p>
        </article>)}
    </section>

    {confirmDelete && <div className="fixed inset-0 z-30 flex items-end justify-center bg-black/40 p-0 sm:items-center sm:p-6" onClick={() => setConfirmDelete(null)}>
      <div onClick={event => event.stopPropagation()} className="w-full max-w-lg rounded-t-3xl bg-white p-6 shadow-xl sm:rounded-3xl">
        <h2 className="text-xl font-bold">Delete {confirmDelete.label}?</h2>
        <p className="mt-3 text-sm leading-6 text-[#53635d]">This permanently deletes {confirmDelete.ids.length === 1 ? "this plan" : `these ${confirmDelete.ids.length} plans`} from your shop. Scheduled sales for deleted plans are also removed. Past order history is kept.</p>
        {deleteMutation.error && <p className="mt-3 text-sm font-semibold text-[#b14e38]">{deleteMutation.error.message}</p>}
        <div className="mt-5 flex flex-wrap gap-2">
          <Button type="button" disabled={deleteMutation.isPending} className="rounded-full bg-[#b14e38] text-white hover:bg-[#943f2d]" onClick={() => deleteMutation.mutate({ productIds: confirmDelete.ids })}>
            <Trash2 className="size-4" /> {deleteMutation.isPending ? "Deleting…" : `Delete ${confirmDelete.ids.length === 1 ? "plan" : `${confirmDelete.ids.length} plans`}`}
          </Button>
          <Button type="button" variant="outline" className="rounded-full" onClick={() => setConfirmDelete(null)}>Cancel</Button>
        </div>
      </div>
    </div>}

    {draft && <div className="fixed inset-0 z-20 flex items-end justify-center bg-black/40 p-0 sm:items-center sm:p-6" onClick={closeForm}>
      <form onSubmit={submitPlan} onClick={event => event.stopPropagation()} className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-t-3xl bg-white p-6 shadow-xl sm:rounded-3xl">
        <div className="flex items-center justify-between"><h2 className="text-xl font-bold">{editingProductId ? "Edit plan" : "Add plan"}</h2><button type="button" onClick={closeForm} className="rounded-full p-2 hover:bg-[#eef4f0]"><X className="size-4" /></button></div>
        <div className="mt-5 grid gap-4 sm:grid-cols-2">
          <Field label="Category" value={draft.category} onChange={value => setDraft({ ...draft, category: value })} placeholder="Hourly Data" hint="Any label e.g. Data, Minutes, Night Bundles, Social." />
          <Field label="Plan name" value={draft.name} onChange={value => setDraft({ ...draft, name: value })} placeholder="1GB valid for 1hr" hint="Example: 1GB 1hr, 250MB till midnight" />
          <Field label="Bundle amount" value={draft.value} onChange={value => setDraft({ ...draft, value })} placeholder="1GB" />
          <Field label="Validity" value={draft.validity} onChange={value => setDraft({ ...draft, validity: value })} placeholder="1 hour" />
          <div className="sm:col-span-2"><Field label="USSD code" value={draft.ussdCode} onChange={value => setDraft({ ...draft, ussdCode: value })} placeholder="*180*5*2*pn*7*1#" hint='Use *pn* (with a trailing asterisk) for the customer number. Example: *544*1*pn*2#' /></div>
          <Field label="Selling Price (KES)" value={draft.priceKes} type="number" onChange={value => setDraft({ ...draft, priceKes: value })} placeholder="19" hint="Your price to customers" />
          <Field label="Safaricom Price (KES)" value={draft.referencePriceKes} type="number" onChange={value => setDraft({ ...draft, referencePriceKes: value })} placeholder="20" hint="Reference network price" />
          <label className="grid gap-2 text-sm font-semibold text-[#31524a]">Payment Mode
            <Select value={draft.paymentMode} onValueChange={value => setDraft({ ...draft, paymentMode: value as PlanDraft["paymentMode"] })}>
              <SelectTrigger className="h-11 w-full rounded-xl border-[#d7e3dc] bg-white px-3 font-normal hover:border-[#9fb9ac] focus:border-[#087e58] focus:ring-[#087e58]/20 data-[state=open]:border-[#087e58]"><SelectValue /></SelectTrigger>
              <SelectContent position="popper" className="rounded-xl border-[#d7e3dc] p-1 shadow-xl shadow-black/10">
                <SelectItem value="TILL_SIM" className="rounded-lg py-2.5 data-[highlighted]:bg-[#eef4f0] data-[highlighted]:text-[#0b7a52]">Till SIM</SelectItem>
                <SelectItem value="ALL" className="rounded-lg py-2.5 data-[highlighted]:bg-[#eef4f0] data-[highlighted]:text-[#0b7a52]">All</SelectItem>
              </SelectContent>
            </Select>
            <span className="text-xs font-normal text-[#5f7168]">Where the user should send payment</span>
          </label>
          <label className="grid gap-2 text-sm font-semibold text-[#31524a]">Auto Retry
            <Select value={draft.autoRetry ? String(draft.autoRetryMax) : "0"} onValueChange={value => { const next = Number(value); setDraft({ ...draft, autoRetry: next > 0, autoRetryMax: Math.max(1, next) }); }}>
              <SelectTrigger className="h-11 w-full rounded-xl border-[#d7e3dc] bg-white px-3 font-normal hover:border-[#9fb9ac] focus:border-[#087e58] focus:ring-[#087e58]/20 data-[state=open]:border-[#087e58]"><SelectValue /></SelectTrigger>
              <SelectContent position="popper" className="rounded-xl border-[#d7e3dc] p-1 shadow-xl shadow-black/10">
                <SelectItem value="0" className="rounded-lg py-2.5 data-[highlighted]:bg-[#eef4f0] data-[highlighted]:text-[#0b7a52]">Off</SelectItem>
                <SelectItem value="1" className="rounded-lg py-2.5 data-[highlighted]:bg-[#eef4f0] data-[highlighted]:text-[#0b7a52]">On · 1 retry</SelectItem>
                <SelectItem value="2" className="rounded-lg py-2.5 data-[highlighted]:bg-[#eef4f0] data-[highlighted]:text-[#0b7a52]">On · 2 retries</SelectItem>
                <SelectItem value="3" className="rounded-lg py-2.5 data-[highlighted]:bg-[#eef4f0] data-[highlighted]:text-[#0b7a52]">On · 3 retries</SelectItem>
              </SelectContent>
            </Select>
            <span className="text-xs font-normal text-[#5f7168]">Retries pending/failed executions automatically</span>
          </label>
          <label className="grid gap-2 text-sm font-semibold text-[#31524a]">Execute on SIM
            <Select value={draft.executeSim} onValueChange={value => setDraft({ ...draft, executeSim: value as PlanDraft["executeSim"] })}>
              <SelectTrigger className="h-11 w-full rounded-xl border-[#d7e3dc] bg-white px-3 font-normal hover:border-[#9fb9ac] focus:border-[#087e58] focus:ring-[#087e58]/20 data-[state=open]:border-[#087e58]"><SelectValue /></SelectTrigger>
              <SelectContent position="popper" className="rounded-xl border-[#d7e3dc] p-1 shadow-xl shadow-black/10">
                <SelectItem value="SIM1" className="rounded-lg py-2.5 data-[highlighted]:bg-[#eef4f0] data-[highlighted]:text-[#0b7a52]">SIM 1</SelectItem>
                <SelectItem value="SIM2" className="rounded-lg py-2.5 data-[highlighted]:bg-[#eef4f0] data-[highlighted]:text-[#0b7a52]">SIM 2</SelectItem>
              </SelectContent>
            </Select>
            <span className="text-xs font-normal text-[#5f7168]">SIM that dials the USSD code</span>
          </label>
          <label className="grid gap-2 text-sm font-semibold text-[#31524a]">Notification SIM
            <Select value={draft.notificationSim} onValueChange={value => setDraft({ ...draft, notificationSim: value as PlanDraft["notificationSim"] })}>
              <SelectTrigger className="h-11 w-full rounded-xl border-[#d7e3dc] bg-white px-3 font-normal hover:border-[#9fb9ac] focus:border-[#087e58] focus:ring-[#087e58]/20 data-[state=open]:border-[#087e58]"><SelectValue /></SelectTrigger>
              <SelectContent position="popper" className="rounded-xl border-[#d7e3dc] p-1 shadow-xl shadow-black/10">
                <SelectItem value="SIM1" className="rounded-lg py-2.5 data-[highlighted]:bg-[#eef4f0] data-[highlighted]:text-[#0b7a52]">SIM 1</SelectItem>
                <SelectItem value="SIM2" className="rounded-lg py-2.5 data-[highlighted]:bg-[#eef4f0] data-[highlighted]:text-[#0b7a52]">SIM 2</SelectItem>
              </SelectContent>
            </Select>
            <span className="text-xs font-normal text-[#5f7168]">SIM that receives delivery SMS</span>
          </label>
          <label className="flex items-center gap-2 text-sm text-[#53635d] sm:col-span-2"><input type="checkbox" checked={draft.available} onChange={event => setDraft({ ...draft, available: event.target.checked })} /> Enable plan <span className="text-xs text-[#5f7168]">— when disabled, purchases of this plan are marked as failed</span></label>
          <label className="flex items-center gap-2 text-sm text-[#53635d] sm:col-span-2"><input type="checkbox" checked={draft.pointsEnabled} onChange={event => setDraft({ ...draft, pointsEnabled: event.target.checked })} /> Enable points for this plan <span className="text-xs text-[#5f7168]">— award points on purchase (rules pending, see open decisions)</span></label>
        </div>
        {formError && <p className="mt-3 text-xs text-[#b14e38]">{formError}</p>}
        <Button type="submit" disabled={createMutation.isPending || updateMutation.isPending} className="mt-5 w-full rounded-full bg-[#087e58] text-white hover:bg-[#065f43] sm:w-fit">{editingProductId ? "Save plan" : "Add plan"}</Button>
      </form>
    </div>}
  </SellerShell>;
}

function ToggleChip({ active, onClick, activeLabel, inactiveLabel }: { active: boolean; onClick: () => void; activeLabel: string; inactiveLabel: string }) {
  return <button type="button" onClick={onClick} className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-bold ${active ? "bg-[#e2f4e9] text-[#0b7a52]" : "bg-[#f1f3f2] text-[#5f7168]"}`}>
    <span className={`grid size-4 place-items-center rounded-full ${active ? "bg-[#087e58] text-white" : "bg-[#c9d2cd]"}`}>{active ? <Check className="size-3" /> : <X className="size-3" />}</span>
    {active ? activeLabel : inactiveLabel}
  </button>;
}

function Fact({ icon, label, value }: { icon: React.ReactNode; label: string; value: React.ReactNode }) {
  return <div className="rounded-2xl border border-[#e9f0eb] p-3"><div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-[0.1em] text-[#5f7168]">{icon}{label}</div><p className="mt-1.5 text-sm font-semibold text-[#172321]">{value}</p></div>;
}

function Field({ label, value, onChange, placeholder, type = "text", hint }: { label: string; value: string; onChange: (value: string) => void; placeholder: string; type?: string; hint?: string }) {
  return <label className="grid gap-2 text-sm font-semibold text-[#31524a]">{label}
    <input required value={value} type={type} onChange={event => onChange(event.target.value)} placeholder={placeholder} className="h-11 rounded-xl border border-[#d7e3dc] px-3 font-normal outline-none focus:border-[#087e58]" />
    {hint && <span className="text-xs font-normal text-[#5f7168]">{hint}</span>}
  </label>;
}
