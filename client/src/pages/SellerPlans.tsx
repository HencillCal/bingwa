import { useMemo, useRef, useState } from "react";
import { ArrowLeft, Check, CircleAlert, Clock, Database, Download, Grid3x3, Landmark, LibraryBig, MoreVertical, Pencil, Plus, RefreshCw, Search, Settings2, Share2, ShieldCheck, Smartphone, Tag, Trash2, Upload, X } from "lucide-react";
import { Link } from "wouter";
import { useAuth } from "@/_core/hooks/useAuth";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { SellerShell } from "@/components/SellerShell";
import { SellerAccessShell } from "@/components/SellerAccessShell";
import { formatProfit, groupPlansByCategory, normalizePlanCategory, planProfitKes } from "@shared/plansLibrary";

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
  // Phase 52 — Browse plans library + "For all plans" global settings.
  const libraryQuery = trpc.seller.catalogue.library.useQuery(undefined, { enabled: isSeller });
  const settingsQuery = trpc.seller.settings.get.useQuery(undefined, { enabled: isSeller });
  const settingsMutation = trpc.seller.settings.update.useMutation({
    onSuccess: () => { settingsQuery.refetch(); setGlobalOpen(false); showToast("For-all-plans settings saved."); },
    onError: error => showToast(error.message),
  });
  const addFromLibraryMutation = trpc.seller.catalogue.addFromLibrary.useMutation({
    onSuccess: result => {
      catalogueQuery.refetch();
      libraryQuery.refetch();
      setBrowseSelection([]);
      setBrowseOpen(false);
      showToast(result.added > 0
        ? `Added ${result.added} plan${result.added === 1 ? "" : "s"}, switched off. Test each, then switch it on.`
        : "No new plans were added.");
    },
    onError: error => showToast(error.message),
  });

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
  const [search, setSearch] = useState("");
  const [toast, setToast] = useState<string | null>(null);
  const [browseOpen, setBrowseOpen] = useState(false);
  const [browseFilter, setBrowseFilter] = useState<"ALL" | "NEW">("ALL");
  const [browseSelection, setBrowseSelection] = useState<string[]>([]);
  const [globalOpen, setGlobalOpen] = useState(false);
  const [globalDraft, setGlobalDraft] = useState<{ globalExecuteSim: string; globalMessageSim: string; globalAutoRetry: string; globalPoints: string } | null>(null);
  const [checkedLabel, setCheckedLabel] = useState("Checked for plan changes just now");
  // Optimistic on/off: productId -> available, rolled back on error.
  const [availableOverrides, setAvailableOverrides] = useState<Record<number, boolean>>({});
  const showToast = (message: string) => {
    setToast(message);
    window.setTimeout(() => setToast(current => (current === message ? null : current)), 5000);
  };
  const [draft, setDraft] = useState<PlanDraft | null>(null);
  const [editingProductId, setEditingProductId] = useState<number | null>(null);
  const [menuFor, setMenuFor] = useState<number | null>(null);
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [confirmDelete, setConfirmDelete] = useState<{ ids: number[]; label: string } | null>(null);

  const catalogue = (catalogueQuery.data ?? []) as unknown as CatalogueRow[];
  // Phase 52 — one chip/group per normalised category (case duplicates
  // merge), with counts; search matches plan name or price.
  const categoryCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const row of catalogue) {
      const category = normalizePlanCategory(row.product.category);
      counts.set(category, (counts.get(category) ?? 0) + 1);
    }
    return counts;
  }, [catalogue]);
  const categories = useMemo(
    () => ["All", ...groupPlansByCategory(catalogue, row => row.product.category).map(group => group.category)],
    [catalogue],
  );
  const searchTerm = search.trim().toLowerCase();
  const visible = catalogue.filter(row =>
    (categoryFilter === "All" || normalizePlanCategory(row.product.category) === categoryFilter)
    && (!searchTerm || row.product.name.toLowerCase().includes(searchTerm) || String(row.offer.priceKes).includes(searchTerm)));
  const visibleGroups = groupPlansByCategory(visible, row => row.product.category);
  const library = libraryQuery.data;
  const settings = settingsQuery.data;
  const effectiveSim = (planSim: "SIM1" | "SIM2") =>
    settings && settings.globalExecuteSim !== "PLAN" ? settings.globalExecuteSim : planSim;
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
    // Phase 52 — instant one-tap toggle: flip locally first, roll back
    // if the server rejects it. No confirmation.
    if (patch.available !== undefined) {
      setAvailableOverrides(current => ({ ...current, [row.product.id]: patch.available! }));
    }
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
    }, {
      onError: error => {
        if (patch.available !== undefined) {
          setAvailableOverrides(current => ({ ...current, [row.product.id]: row.offer.available }));
        }
        showToast(error.message);
      },
      onSuccess: () => {
        if (patch.available !== undefined) {
          setAvailableOverrides(current => {
            const next = { ...current };
            delete next[row.product.id];
            return next;
          });
        }
      },
    });
  };

  const isAvailable = (row: CatalogueRow) => availableOverrides[row.product.id] ?? row.offer.available;

  // Phase 52 — Check now re-fetches the library and reports honestly:
  // new plans waiting, or changes to plans already added. It never
  // changes the seller's plans by itself.
  const checkLibraryNow = async () => {
    const result = await libraryQuery.refetch();
    const data = result.data;
    setCheckedLabel("Checked for plan changes just now");
    if (!data) { showToast("Could not check the library. Try again."); return; }
    const changed = data.plans.filter(plan => plan.changes.length > 0);
    if (changed.length > 0) {
      showToast(`Checked: ${changed.length} plan${changed.length === 1 ? "" : "s"} changed in the library (${changed.map(plan => plan.name).join(", ")}). Your plans were not changed.`);
    } else if (data.newCount > 0) {
      showToast(`Checked: ${data.newCount} new plan${data.newCount === 1 ? "" : "s"} in the library. No changes to your plans.`);
    } else {
      showToast("Checked: no changes to your plans.");
    }
  };

  const openGlobalSettings = () => {
    setGlobalDraft({
      globalExecuteSim: settings?.globalExecuteSim ?? "PLAN",
      globalMessageSim: settings?.globalMessageSim ?? "PLAN",
      globalAutoRetry: settings?.globalAutoRetry ?? "PLAN",
      globalPoints: settings?.globalPoints ?? "PLAN",
    });
    setGlobalOpen(true);
  };
  const globalSimLabel = (value?: string) => value === "SIM1" ? "SIM 1" : value === "SIM2" ? "SIM 2" : "Each plan's SIM";
  const globalSwitchLabel = (value?: string) => value === "ON" ? "On" : value === "OFF" ? "Off" : "Each plan's setting";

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
        <p className="mt-3 text-sm text-[#53635d]">This adds the offers published by the Bingwa admin, with their verified USSD signatures, to your shop. Existing offers are not deleted: offers already in your catalog are updated in place, and running this again adds nothing new.</p>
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

    {toast && <div role="status" className="fixed bottom-5 left-1/2 z-40 w-[calc(100%-2rem)] max-w-md -translate-x-1/2 rounded-2xl bg-[#123528] px-4 py-3 text-center text-sm font-semibold text-white shadow-xl">{toast}</div>}

    <div className="relative">
      <Search className="pointer-events-none absolute left-4 top-1/2 size-4 -translate-y-1/2 text-[#8b9892]" />
      <input value={search} onChange={event => setSearch(event.target.value)} placeholder="Search plans by name or price" aria-label="Search plans by name or price" className="h-12 w-full rounded-full border border-[#cfe0d6] bg-white pl-11 pr-4 text-sm outline-none focus:border-[#087e58] focus:ring-2 focus:ring-[#087e58]/30" />
    </div>

    <section className="mt-4 rounded-3xl border border-[#b9d6c4] bg-[#eef7f1] p-5 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-start gap-3">
          <span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-[#087e58] text-white"><LibraryBig className="size-5" /></span>
          <div>
            <h2 className="font-bold">Browse plans</h2>
            <p className="text-sm text-[#53635d]">Ready-made plans, checked by Bingwa{library ? ` · ${library.total} in the library${library.newCount > 0 ? ` · ${library.newCount} new for you` : ""}` : ""}</p>
            <p className="mt-1 text-xs font-semibold text-[#0b7a52]">{checkedLabel}</p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" disabled={libraryQuery.isFetching} className="rounded-full border-[#9fc7ae] bg-white text-[#0d6b5d]" onClick={() => void checkLibraryNow()}>
            <RefreshCw className={`size-4 ${libraryQuery.isFetching ? "animate-spin" : ""}`} /> Check now
          </Button>
          <Button type="button" className="rounded-full bg-[#087e58] text-white hover:bg-[#065f43]" onClick={() => setBrowseOpen(true)}>Browse plans</Button>
        </div>
      </div>
    </section>

    <section className="mt-4 rounded-3xl border border-[#dfe9e2] bg-white p-5 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="inline-flex items-center gap-2 font-bold"><Settings2 className="size-4 text-[#0d6b5d]" /> For all plans</h2>
        <Button type="button" variant="outline" className="rounded-full border-[#b9d6c4] text-[#0d6b5d]" onClick={openGlobalSettings}>Change</Button>
      </div>
      <dl className="mt-3 grid grid-cols-2 gap-3 text-sm lg:grid-cols-4">
        <Fact icon={<Smartphone className="size-4" />} label="Bundles sent from" value={globalSimLabel(settings?.globalExecuteSim)} />
        <Fact icon={<Smartphone className="size-4" />} label="Customer messages from" value={globalSimLabel(settings?.globalMessageSim)} />
        <Fact icon={<RefreshCw className="size-4" />} label="Auto retry" value={globalSwitchLabel(settings?.globalAutoRetry)} />
        <Fact icon={<Tag className="size-4" />} label="Points" value={globalSwitchLabel(settings?.globalPoints)} />
      </dl>
    </section>

    <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
      <div className="flex flex-wrap gap-2">
        {categories.map(category => <button key={category} type="button" onClick={() => setCategoryFilter(category)} className={`rounded-full px-4 py-2 text-sm font-semibold ${categoryFilter === category ? "bg-[#087e58] text-white" : "border border-[#cfe0d4] bg-white text-[#31524a]"}`}>{category} <span className="opacity-75">{category === "All" ? catalogue.length : categoryCounts.get(category) ?? 0}</span></button>)}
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

      <section className="mt-5 grid gap-6">
        {visible.length === 0 && <p className="rounded-3xl border border-dashed border-[#bfd4c8] bg-white p-10 text-center text-sm text-[#66736f]">{searchTerm ? `No plans match "${search}".` : "No plans in this category yet. Add your first plan, or browse ready-made plans above."}</p>}
        {visibleGroups.map(group => <div key={group.category}>
          <h2 className="mb-3 text-xs font-bold uppercase tracking-[0.14em] text-[#53635d]">{group.category} <span className="text-[#8b9892]">· {group.items.length}</span></h2>
          <div className="grid gap-4">
          {group.items.map(row => {
            const available = isAvailable(row);
            const profit = planProfitKes(row.offer.priceKes, row.offer.referencePriceKes);
            return <article key={row.product.id} className={`relative rounded-3xl border border-[#dfe9e2] bg-white p-5 shadow-sm transition-opacity ${available ? "" : "opacity-60"}`}>
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <input type="checkbox" aria-label={`Select ${row.product.name}`} checked={selectedIds.includes(row.product.id)} onChange={() => toggleSelected(row.product.id)} className="mt-1 size-4 shrink-0 accent-[#087e58]" />
                <div>
                <h3 className="text-lg font-bold">{row.product.name}{!available && <span className="font-semibold text-[#8b9892]"> · off</span>}</h3>
                <p className="mt-1 text-sm font-semibold text-[#31524a]">
                  KES {row.offer.priceKes}
                  {row.offer.referencePriceKes !== null && <> · costs {row.offer.referencePriceKes}</>}
                  {profit !== null && <> · <span className={profit > 0 ? "text-[#0b7a52]" : profit < 0 ? "text-[#b14e38]" : "text-[#8b9892]"}>{formatProfit(profit)}</span></>}
                </p>
                <p className="mt-2 flex flex-wrap items-center gap-2 text-xs">
                  {row.hasSignature
                    ? <span className="rounded-full bg-[#e3ecfd] px-2 py-0.5 font-bold text-[#2456a6]">Signature</span>
                    : <span className="inline-flex items-center gap-1 rounded-full bg-[#fdf0d5] px-2 py-0.5 font-bold text-[#8a6d1a]"><CircleAlert className="size-3" /> No signature</span>}
                  <span className="rounded-full bg-[#e8f4ec] px-2 py-0.5 font-semibold text-[#0d6b5d]">{effectiveSim(row.offer.executeSim).replace("SIM", "SIM ")}</span>
                  {row.offer.isTunukiwa && <span className="rounded-full bg-[#fff3d6] px-2 py-0.5 font-bold text-[#8a6d1a]">Tunukiwa</span>}
                  {row.schedules.map(schedule => <span key={`${schedule.startTime}-${schedule.endTime}`} className="inline-flex items-center gap-1 rounded-full bg-[#e8f4ec] px-2 py-0.5 font-semibold text-[#0d6b5d]"><Clock className="size-3" /> {schedule.startTime}–{schedule.endTime}{schedule.startTime > schedule.endTime ? " · overnight" : ""}</span>)}
                  {row.alternativeName && <span className="rounded-full bg-[#eef1f6] px-2 py-0.5 font-semibold text-[#53635d]">Falls back to: {row.alternativeName}</span>}
                  {row.offer.confirmationSmsEnabled && <span className="rounded-full bg-[#eef1f6] px-2 py-0.5 font-semibold text-[#53635d]">Confirmation SMS{row.offer.confirmationSmsSimSlot ? ` · ${row.offer.confirmationSmsSimSlot.replace("SIM", "SIM ")}` : ""}</span>}
                </p>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <button type="button" role="switch" aria-checked={available} aria-label={`${available ? "Switch off" : "Switch on"} ${row.product.name}`}
                  onClick={() => togglePlan(row, { available: !available })}
                  className={`relative h-7 w-12 rounded-full transition-colors ${available ? "bg-[#087e58]" : "bg-[#c9d2cd]"}`}>
                  <span className={`absolute top-0.5 size-6 rounded-full bg-white shadow transition-all ${available ? "left-[22px]" : "left-0.5"}`} />
                </button>
                <div className="relative">
                  <button type="button" aria-label="Plan actions" onClick={() => setMenuFor(menuFor === row.product.id ? null : row.product.id)} className="rounded-full p-2 hover:bg-[#eef4f0]"><MoreVertical className="size-4" /></button>
                  {menuFor === row.product.id && <div className="absolute right-0 z-10 mt-1 w-44 rounded-2xl border border-[#dfe9e2] bg-white p-1 shadow-lg">
                    <button type="button" onClick={() => openEdit(row)} className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-sm hover:bg-[#eef4f0]"><Pencil className="size-4" /> Edit plan</button>
                    <button type="button" onClick={() => { setMenuFor(null); togglePlan(row, { available: !available }); }} className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-sm hover:bg-[#eef4f0]">{available ? <X className="size-4" /> : <Check className="size-4" />}{available ? "Disable plan" : "Enable plan"}</button>
                    <button type="button" onClick={() => { setMenuFor(null); setConfirmDelete({ ids: [row.product.id], label: row.product.name }); }} className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-sm font-semibold text-[#b14e38] hover:bg-[#fdf1ec]"><Trash2 className="size-4" /> Delete plan</button>
                  </div>}
                </div>
              </div>
            </div>
            <div className="mt-4 flex flex-wrap gap-2">
              <ToggleChip active={row.offer.pointsEnabled} onClick={() => togglePlan(row, { pointsEnabled: !row.offer.pointsEnabled })} activeLabel="Points: On" inactiveLabel="Points: Off" />
            </div>
            <dl className="mt-4 grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
              <Fact icon={<Grid3x3 className="size-4" />} label="USSD" value={<span className="font-mono text-xs">{row.offer.ussdCode ?? "Not set"}</span>} />
              <Fact icon={<Landmark className="size-4" />} label="Payment Mode" value={row.offer.paymentMode === "TILL_SIM" ? "Till SIM" : "All"} />
              <Fact icon={<Tag className="size-4" />} label="Selling Price" value={`KES ${row.offer.priceKes}`} />
              <Fact icon={<Tag className="size-4" />} label="Safaricom Price" value={row.offer.referencePriceKes ? `KES ${row.offer.referencePriceKes}` : "—"} />
              <Fact icon={<Smartphone className="size-4" />} label="Execute SIM" value={effectiveSim(row.offer.executeSim).replace("SIM", "SIM ")} />
              <Fact icon={<Smartphone className="size-4" />} label="Notification SIM" value={row.offer.notificationSim.replace("SIM", "SIM ")} />
              <Fact icon={<RefreshCw className="size-4" />} label="Auto Retry" value={row.offer.autoRetry ? `On · ${row.offer.autoRetryMax}× · Pending/Failed` : "Off"} />
              <Fact icon={<ShieldCheck className="size-4" />} label="Type" value="Simple" />
            </dl>
            <p className="mt-4 text-xs text-[#5f7168]">Last updated: {new Date(row.offer.updatedAt).toLocaleString()}</p>
          </article>;
          })}
          </div>
        </div>)}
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

    {browseOpen && <div className="fixed inset-0 z-30 flex flex-col bg-[#f6f9f7]">
      <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col px-4 pb-4 pt-4 sm:px-6">
        <div className="flex items-center gap-3">
          <button type="button" aria-label="Back to data plans" onClick={() => setBrowseOpen(false)} className="grid size-10 shrink-0 place-items-center rounded-full border border-[#cfe0d6] bg-white text-[#0d6b5d]"><ArrowLeft className="size-5" /></button>
          <div>
            <h2 className="text-xl font-bold">Browse plans</h2>
            <p className="text-sm text-[#66736f]">{library ? `${library.total} plans in the library · ${library.newCount} new` : "Loading the library…"}</p>
          </div>
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => setBrowseFilter("ALL")} className={`rounded-full px-4 py-2 text-sm font-semibold ${browseFilter === "ALL" ? "bg-[#087e58] text-white" : "border border-[#cfe0d4] bg-white text-[#31524a]"}`}>All {library?.total ?? 0}</button>
          <button type="button" onClick={() => setBrowseFilter("NEW")} className={`rounded-full px-4 py-2 text-sm font-semibold ${browseFilter === "NEW" ? "bg-[#087e58] text-white" : "border border-[#cfe0d4] bg-white text-[#31524a]"}`}>New {library?.newCount ?? 0}</button>
          {browseSelection.length > 0 && <button type="button" onClick={() => setBrowseSelection([])} className="rounded-full px-3 py-2 text-sm font-semibold text-[#b14e38]">Clear selection</button>}
        </div>
        <div className="mt-4 flex-1 overflow-y-auto pb-2">
          {libraryQuery.isLoading && <p className="rounded-3xl border border-dashed border-[#bfd4c8] bg-white p-10 text-center text-sm text-[#66736f]">Loading ready-made plans…</p>}
          {library && groupPlansByCategory(
            library.plans.filter(plan => browseFilter === "ALL" || plan.status === "new"),
            plan => plan.category,
          ).map(group => <div key={group.category} className="mb-6">
            <h3 className="mb-3 text-xs font-bold uppercase tracking-[0.14em] text-[#53635d]">{group.category} <span className="text-[#8b9892]">· {group.items.length}</span></h3>
            <div className="grid gap-3">
              {group.items.map(plan => {
                const added = plan.status === "added";
                const selected = browseSelection.includes(plan.externalKey);
                return <label key={plan.externalKey} className={`flex items-start gap-3 rounded-3xl border bg-white p-4 shadow-sm ${added ? "border-[#e3eae5] opacity-70" : selected ? "border-[#087e58] ring-1 ring-[#087e58]/40" : "border-[#dfe9e2] cursor-pointer"}`}>
                  <input type="checkbox" disabled={added} checked={added || selected} aria-label={`Add ${plan.name}`}
                    onChange={() => setBrowseSelection(current => selected ? current.filter(key => key !== plan.externalKey) : [...current, plan.externalKey])}
                    className="mt-1 size-5 shrink-0 accent-[#087e58]" />
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-2">
                      <span className="font-bold">{plan.name}</span>
                      {added
                        ? <span className="rounded-full bg-[#e8f4ec] px-2 py-0.5 text-[11px] font-bold text-[#0b7a52]">Added</span>
                        : <span className="rounded-full bg-[#087e58] px-2 py-0.5 text-[11px] font-bold text-white">New</span>}
                      {plan.isTunukiwa && <span className="rounded-full bg-[#fff3d6] px-2 py-0.5 text-[11px] font-bold text-[#8a6d1a]">Tunukiwa</span>}
                    </span>
                    <span className="mt-1 block text-sm text-[#53635d]">KES {plan.priceKes} · <span className="font-mono text-xs">{plan.ussdCode}</span></span>
                    <span className="mt-1 block text-xs font-semibold text-[#66736f]">
                      {plan.stats && plan.stats.successPercent !== null
                        ? `${plan.stats.successPercent}% delivery success · ${plan.stats.phones > 0 ? `${plan.stats.phones} phone${plan.stats.phones === 1 ? "" : "s"} · ` : ""}${plan.stats.attempts} recorded sale${plan.stats.attempts === 1 ? "" : "s"}`
                        : "No sales data yet"}
                    </span>
                    {plan.changes.length > 0 && <span className="mt-1 block text-xs font-semibold text-[#8a6d1a]">Changed in library: {plan.changes.join("; ")}. Your plan was not changed.</span>}
                  </span>
                </label>;
              })}
            </div>
          </div>)}
          {library && library.total === 0 && <p className="rounded-3xl border border-dashed border-[#bfd4c8] bg-white p-10 text-center text-sm text-[#66736f]">No plans in the library yet.</p>}
        </div>
        <div className="border-t border-[#dfe9e2] pt-3">
          <p className="text-center text-xs text-[#66736f]">Added plans arrive switched off. Adding plans doesn't change the plans you already have.</p>
          <Button type="button" disabled={browseSelection.length === 0 || addFromLibraryMutation.isPending}
            className="mt-3 h-12 w-full rounded-full bg-[#087e58] text-base font-bold text-white hover:bg-[#065f43] disabled:opacity-50"
            onClick={() => addFromLibraryMutation.mutate({ externalKeys: browseSelection })}>
            {addFromLibraryMutation.isPending ? "Adding…" : `Add ${browseSelection.length}`}
          </Button>
        </div>
      </div>
    </div>}

    {globalOpen && globalDraft && <div className="fixed inset-0 z-30 flex items-end justify-center bg-black/40 p-0 sm:items-center sm:p-6" onClick={() => setGlobalOpen(false)}>
      <div onClick={event => event.stopPropagation()} className="w-full max-w-lg rounded-t-3xl bg-white p-6 shadow-xl sm:rounded-3xl">
        <div className="flex items-center justify-between">
          <h2 className="text-xl font-bold">For all plans</h2>
          <button type="button" aria-label="Close" onClick={() => setGlobalOpen(false)} className="rounded-full p-2 hover:bg-[#eef4f0]"><X className="size-4" /></button>
        </div>
        <p className="mt-2 text-sm text-[#53635d]">These apply to every plan. Choose "Each plan's setting" to keep a plan's own choice.</p>
        <div className="mt-5 grid gap-4">
          {([
            ["globalExecuteSim", "Bundles sent from", [["PLAN", "Each plan's SIM"], ["SIM1", "SIM 1"], ["SIM2", "SIM 2"]]],
            ["globalMessageSim", "Customer messages from", [["PLAN", "Each plan's SIM"], ["SIM1", "SIM 1"], ["SIM2", "SIM 2"]]],
            ["globalAutoRetry", "Auto retry", [["PLAN", "Each plan's setting"], ["ON", "On"], ["OFF", "Off"]]],
            ["globalPoints", "Points", [["PLAN", "Each plan's points"], ["ON", "On"], ["OFF", "Off"]]],
          ] as const).map(([key, label, options]) => <label key={key} className="grid gap-2 text-sm font-semibold text-[#31524a]">{label}
            <Select value={globalDraft[key]} onValueChange={value => setGlobalDraft({ ...globalDraft, [key]: value })}>
              <SelectTrigger className="h-11 w-full rounded-xl border-[#d7e3dc] bg-white px-3 font-normal hover:border-[#9fb9ac] focus:border-[#087e58] focus:ring-[#087e58]/20 data-[state=open]:border-[#087e58]"><SelectValue /></SelectTrigger>
              <SelectContent position="popper" className="rounded-xl border-[#d7e3dc] p-1 shadow-xl shadow-black/10">
                {options.map(([value, text]) => <SelectItem key={value} value={value} className="rounded-lg py-2.5 data-[highlighted]:bg-[#eef4f0] data-[highlighted]:text-[#0b7a52]">{text}</SelectItem>)}
              </SelectContent>
            </Select>
          </label>)}
        </div>
        <div className="mt-6 flex gap-2">
          <Button type="button" disabled={settingsMutation.isPending} className="rounded-full bg-[#087e58] text-white hover:bg-[#065f43]"
            onClick={() => settingsMutation.mutate({
              globalExecuteSim: globalDraft.globalExecuteSim as "PLAN" | "SIM1" | "SIM2",
              globalMessageSim: globalDraft.globalMessageSim as "PLAN" | "SIM1" | "SIM2",
              globalAutoRetry: globalDraft.globalAutoRetry as "PLAN" | "ON" | "OFF",
              globalPoints: globalDraft.globalPoints as "PLAN" | "ON" | "OFF",
            })}>{settingsMutation.isPending ? "Saving…" : "Save for all plans"}</Button>
          <Button type="button" variant="outline" className="rounded-full" onClick={() => setGlobalOpen(false)}>Cancel</Button>
        </div>
      </div>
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
