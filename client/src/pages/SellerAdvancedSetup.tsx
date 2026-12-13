import { useEffect, useRef, useState } from "react";
import { ArchiveRestore, Download, SlidersHorizontal } from "lucide-react";
import { useAuth } from "@/_core/hooks/useAuth";
import { SellerShell } from "@/components/SellerShell";
import { SellerAccessShell } from "@/components/SellerAccessShell";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/Select";
import { Switch } from "@/components/ui/switch";
import { POLL_INTERVAL_MS, type HomeDataRange, type SpeedMode, type ThemeSetting, type UssdSimSetting, type WeekStartSetting } from "@shared/sellerSettings";
import {
  BACKUP_PASSWORD_MIN_LENGTH,
  decryptBackup,
  encryptBackup,
  summarizeBackup,
  type BackupCollection,
  type BackupPayload,
  type BackupRestoreResult,
} from "@shared/backup";

type FormState = {
  ussdSim: UssdSimSetting;
  ussdTimeoutSeconds: number;
  senderFilter: string;
  processPaybillSales: boolean;
  delayAfterPaymentSeconds: number;
  autoRetry: boolean;
  autoRetryMax: number;
  speedMode: SpeedMode;
  remoteControl: boolean;
  cloudSync: boolean;
  keepScreenOn: boolean;
  autoSaveContacts: boolean;
  resolveMaskedNumbers: boolean;
  welcomeSms: boolean;
  welcomeSmsText: string;
  globalAutoConfirmationSms: boolean;
  failedSms: boolean;
  failedSmsText: string;
  unavailableSms: boolean;
  unavailableSmsText: string;
  disabledSms: boolean;
  disabledSmsText: string;
  alreadyRecommendedSms: boolean;
  alreadyRecommendedSmsText: string;
  autoScheduledSms: boolean;
  autoScheduledSmsText: string;
  mpesaInboxSync: boolean;
  scanMissedSmsOnLaunch: boolean;
  offersAutoReply: boolean;
  retryDelaySeconds: number;
  keyInputDelayMs: number;
  autoCloseDialogs: boolean;
  notifyOnFailed: boolean;
  notifyOnProcessing: boolean;
  hapticFeedback: boolean;
  theme: ThemeSetting;
  weekStart: WeekStartSetting;
  homeDataRange: HomeDataRange;
  autoDeleteDays: number;
  newClientDays: number;
  churnClientDays: number;
  signatureLearningNumber: string;
  clientToContactsSync: boolean;
  pushNotifications: boolean;
  eddyPayApiToken: string;
};

const OUTCOME_MESSAGES: Array<{
  toggle: "failedSms" | "unavailableSms" | "disabledSms" | "alreadyRecommendedSms" | "autoScheduledSms";
  text: "failedSmsText" | "unavailableSmsText" | "disabledSmsText" | "alreadyRecommendedSmsText" | "autoScheduledSmsText";
  title: string;
  hint: string;
}> = [
  { toggle: "failedSms", text: "failedSmsText", title: "Failed", hint: "Sent once per order when delivery finally fails and no retry is left." },
  { toggle: "unavailableSms", text: "unavailableSmsText", title: "Unavailable offer", hint: "Sent when a till payment arrives that matches no waiting order or package amount." },
  { toggle: "disabledSms", text: "disabledSmsText", title: "Plan / system disabled", hint: "Sent when a scheduled package is no longer available, or till processing is switched off." },
  { toggle: "alreadyRecommendedSms", text: "alreadyRecommendedSmsText", title: "Already recommended", hint: "Sent instead of Failed when the phone reports the bundle is already active on the customer's number today." },
  { toggle: "autoScheduledSms", text: "autoScheduledSmsText", title: "Auto-scheduled", hint: "Sent when a sale is scheduled for a customer, with the date it will run." },
];

const SPEED_LABELS: Record<SpeedMode, string> = {
  SLOW: "Slow — checks for paid orders every 30 seconds",
  NORMAL: "Normal — checks every 15 seconds",
  FAST: "Fast — checks every 8 seconds",
  ULTRA: "Ultra — checks every 5 seconds",
};

function StoredOnlyBadge() {
  return <span className="rounded-full bg-[#fff7df] px-2.5 py-1 text-[11px] font-bold text-[#80651f]">Saved — not yet active in this build</span>;
}

function ToggleRow(props: {
  title: string;
  hint: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  storedOnly?: boolean;
  warning?: string | null;
}) {
  return <div className="flex items-start justify-between gap-4 rounded-2xl border border-[#e4ece6] p-4">
    <div>
      <p className="flex flex-wrap items-center gap-2 font-bold">{props.title}{props.storedOnly && <StoredOnlyBadge />}</p>
      <p className="mt-1 text-sm leading-6 text-[#66736f]">{props.hint}</p>
      {props.warning && <p className="mt-1 text-xs font-semibold leading-5 text-[#b14e38]">{props.warning}</p>}
    </div>
    <Switch checked={props.checked} onCheckedChange={props.onChange} aria-label={props.title} />
  </div>;
}

function NumberField(props: {
  label: string;
  hint: string;
  value: number;
  min: number;
  max: number;
  suffix: string;
  onChange: (value: number) => void;
}) {
  return <label className="grid gap-2 rounded-2xl border border-[#e4ece6] p-4 text-sm font-semibold text-[#31524a]">
    {props.label}
    <span className="flex items-center gap-2">
      <input
        type="number"
        min={props.min}
        max={props.max}
        value={props.value}
        onChange={event => props.onChange(Number(event.target.value))}
        className="h-11 w-24 rounded-xl border border-[#d7e3dc] px-3 font-normal outline-none focus:border-[#087e58]"
      />
      <span className="font-normal text-[#66736f]">{props.suffix} ({props.min}–{props.max})</span>
    </span>
    <span className="text-xs font-normal text-[#5f7168]">{props.hint}</span>
  </label>;
}

const BACKUP_COLLECTION_LABELS: Array<{ key: BackupCollection; title: string; hint: string }> = [
  { key: "offers", title: "Plans / offers", hint: "Names, prices, USSD codes, active times and fallback plans." },
  { key: "settings", title: "Settings", hint: "Everything on this page, including your message templates." },
  { key: "customers", title: "Customers", hint: "Phone numbers, names and status (including blacklist). Purchase totals are not backed up." },
  { key: "schedules", title: "Schedules", hint: "Pending scheduled sales only. Past or finished sales stay in your history." },
];

function PasswordField(props: {
  label: string;
  value: string;
  autoComplete: string;
  onChange: (value: string) => void;
}) {
  return <label className="grid gap-2 text-sm font-semibold text-[#31524a]">
    {props.label}
    <input
      type="password"
      value={props.value}
      autoComplete={props.autoComplete}
      onChange={event => props.onChange(event.target.value)}
      className="h-11 rounded-xl border border-[#d7e3dc] px-3 font-normal outline-none focus:border-[#087e58]"
    />
  </label>;
}

// Phase 48 — Encrypted Backup & Restore. Encryption and decryption happen
// in this browser with a password only the seller knows; the server never
// sees the password or the backup file. Tokens, balances, subscriptions,
// orders and payments are never in a backup.
function BackupRestoreSection(props: { onRestored: () => void }) {
  const utils = trpc.useUtils();
  const exportMutation = trpc.seller.backup.export.useMutation();
  const restoreMutation = trpc.seller.backup.restore.useMutation();
  const [selected, setSelected] = useState<Record<BackupCollection, boolean>>({
    offers: true, settings: true, customers: true, schedules: true,
  });
  const [exportPassword, setExportPassword] = useState("");
  const [exportConfirm, setExportConfirm] = useState("");
  const [exportBusy, setExportBusy] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [exportNotice, setExportNotice] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const [fileName, setFileName] = useState<string | null>(null);
  const [fileText, setFileText] = useState<string | null>(null);
  const [restorePassword, setRestorePassword] = useState("");
  const [restoreBusy, setRestoreBusy] = useState(false);
  const [restoreError, setRestoreError] = useState<string | null>(null);
  const [opened, setOpened] = useState<BackupPayload | null>(null);
  const [restoreResult, setRestoreResult] = useState<BackupRestoreResult | null>(null);

  const chosen = BACKUP_COLLECTION_LABELS.filter(item => selected[item.key]).map(item => item.key);

  const runExport = async () => {
    setExportError(null);
    setExportNotice(null);
    if (chosen.length === 0) { setExportError("Choose at least one thing to back up."); return; }
    if (exportPassword.length < BACKUP_PASSWORD_MIN_LENGTH) {
      setExportError(`Backup password must be at least ${BACKUP_PASSWORD_MIN_LENGTH} characters.`);
      return;
    }
    if (exportPassword !== exportConfirm) { setExportError("The two passwords do not match."); return; }
    setExportBusy(true);
    try {
      const payload = await exportMutation.mutateAsync({ collections: chosen });
      const envelope = await encryptBackup(payload, exportPassword);
      const summary = summarizeBackup(payload);
      const blob = new Blob([JSON.stringify(envelope, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `bingwa-backup-${new Date().toISOString().slice(0, 10)}.bingwa-backup`;
      link.click();
      URL.revokeObjectURL(url);
      setExportPassword("");
      setExportConfirm("");
      setExportNotice(
        `Backup downloaded: ${summary.offers} plans, ${summary.customers} customers, ${summary.schedules} schedules${summary.settings ? ", plus settings" : ""}. Keep the file and its password safe — without the password nobody can open it, including us.`,
      );
    } catch (error) {
      setExportError(error instanceof Error ? error.message : "The backup could not be created.");
    } finally {
      setExportBusy(false);
    }
  };

  const openBackup = async () => {
    setRestoreError(null);
    setRestoreResult(null);
    if (!fileText) { setRestoreError("Choose your .bingwa-backup file first."); return; }
    if (!restorePassword) { setRestoreError("Enter the password you set when you made this backup."); return; }
    setRestoreBusy(true);
    try {
      const decrypted = await decryptBackup(fileText, restorePassword);
      if (!decrypted.ok) { setOpened(null); setRestoreError(decrypted.error); return; }
      setOpened(decrypted.value);
    } finally {
      setRestoreBusy(false);
    }
  };

  const runRestore = async () => {
    if (!opened) return;
    setRestoreError(null);
    setRestoreBusy(true);
    try {
      const result = await restoreMutation.mutateAsync({ payload: opened });
      setRestoreResult(result);
      setOpened(null);
      setRestorePassword("");
      setFileName(null);
      setFileText(null);
      if (fileInputRef.current) fileInputRef.current.value = "";
      await utils.seller.settings.get.invalidate();
      props.onRestored();
    } catch (error) {
      setRestoreError(error instanceof Error ? error.message : "The backup could not be restored.");
    } finally {
      setRestoreBusy(false);
    }
  };

  const openedSummary = opened ? summarizeBackup(opened) : null;

  return <section className="mt-6 rounded-3xl border border-[#dfe9e2] bg-white p-6 shadow-sm">
    <div className="flex items-center gap-2"><ArchiveRestore className="size-4 text-[#087e58]" /><h2 className="text-lg font-bold">Backup &amp; restore</h2></div>
    <p className="mt-1 text-sm leading-6 text-[#66736f]">
      Download an encrypted copy of your shop data, or restore one you made earlier. The file is locked with a
      password you choose here — it is encrypted on this device and we never see the password. Tokens, balances,
      subscriptions, orders and payments are never in a backup; they stay safely on your account.
    </p>

    <div className="mt-5 grid gap-6 lg:grid-cols-2">
      <div className="grid content-start gap-3 rounded-2xl border border-[#e4ece6] p-4">
        <h3 className="font-bold">Create a backup</h3>
        {BACKUP_COLLECTION_LABELS.map(item => (
          <label key={item.key} className="flex items-start gap-3 text-sm">
            <input
              type="checkbox"
              checked={selected[item.key]}
              onChange={event => setSelected(current => ({ ...current, [item.key]: event.target.checked }))}
              className="mt-1 size-4 accent-[#087e58]"
            />
            <span>
              <span className="font-semibold text-[#31524a]">{item.title}</span>
              <span className="block text-xs leading-5 text-[#5f7168]">{item.hint}</span>
            </span>
          </label>
        ))}
        <PasswordField label={`Backup password (at least ${BACKUP_PASSWORD_MIN_LENGTH} characters)`} value={exportPassword} autoComplete="new-password" onChange={setExportPassword} />
        <PasswordField label="Repeat the backup password" value={exportConfirm} autoComplete="new-password" onChange={setExportConfirm} />
        <div>
          <Button type="button" disabled={exportBusy} onClick={runExport} className="rounded-full bg-[#087e58] text-white hover:bg-[#065f43]">
            <Download className="size-4" /> {exportBusy ? "Preparing backup…" : "Export backup"}
          </Button>
        </div>
        {exportError && <p className="text-sm font-semibold text-[#b14e38]">{exportError}</p>}
        {exportNotice && <p className="text-sm font-semibold text-[#15803d]">{exportNotice}</p>}
      </div>

      <div className="grid content-start gap-3 rounded-2xl border border-[#e4ece6] p-4">
        <h3 className="font-bold">Restore a backup</h3>
        <p className="text-xs leading-5 text-[#5f7168]">
          Restoring updates plans and customers that already exist (matched by plan name and customer phone),
          adds the ones that are missing, and applies the backed-up settings. Nothing is deleted, and no
          customer is messaged. Schedules whose plan is missing, whose time has passed, or that already exist
          are skipped and counted.
        </p>
        <div className="grid gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept=".bingwa-backup,application/json"
            className="hidden"
            aria-label="Choose backup file"
            onChange={async event => {
              const file = event.target.files?.[0];
              setOpened(null);
              setRestoreResult(null);
              setRestoreError(null);
              if (!file) { setFileName(null); setFileText(null); return; }
              setFileName(file.name);
              setFileText(await file.text());
            }}
          />
          <div className="flex flex-wrap items-center gap-3">
            <Button type="button" variant="outline" onClick={() => fileInputRef.current?.click()} className="rounded-full">
              Choose backup file
            </Button>
            <span className="text-sm text-[#66736f]">{fileName ?? "No file chosen"}</span>
          </div>
        </div>
        <PasswordField label="Backup password" value={restorePassword} autoComplete="current-password" onChange={setRestorePassword} />
        {!opened && (
          <div>
            <Button type="button" disabled={restoreBusy} onClick={openBackup} className="rounded-full bg-[#087e58] text-white hover:bg-[#065f43]">
              {restoreBusy ? "Opening…" : "Open backup"}
            </Button>
          </div>
        )}
        {opened && openedSummary && (
          <div className="grid gap-3 rounded-2xl bg-[#f2f7f4] p-4 text-sm">
            <p className="font-semibold text-[#31524a]">This backup contains:</p>
            <ul className="grid gap-1 text-[#31524a]">
              <li>{openedSummary.offers} plans / offers</li>
              <li>{openedSummary.settings ? "Settings (including message templates)" : "No settings"}</li>
              <li>{openedSummary.customers} customers</li>
              <li>{openedSummary.schedules} pending schedules</li>
            </ul>
            <div className="flex flex-wrap gap-3">
              <Button type="button" disabled={restoreBusy} onClick={runRestore} className="rounded-full bg-[#087e58] text-white hover:bg-[#065f43]">
                {restoreBusy ? "Restoring…" : "Restore into my shop"}
              </Button>
              <Button type="button" variant="outline" disabled={restoreBusy} onClick={() => setOpened(null)} className="rounded-full">
                Cancel
              </Button>
            </div>
          </div>
        )}
        {restoreError && <p className="text-sm font-semibold text-[#b14e38]">{restoreError}</p>}
        {restoreResult && (
          <p className="text-sm font-semibold leading-6 text-[#15803d]">
            Restore complete: {restoreResult.offersCreated} plans added, {restoreResult.offersUpdated} updated;{" "}
            {restoreResult.customersCreated} customers added, {restoreResult.customersUpdated} updated;{" "}
            settings {restoreResult.settingsApplied ? "applied" : "not in this backup"};{" "}
            {restoreResult.schedulesCreated} schedules added, {restoreResult.schedulesSkipped} skipped.
          </p>
        )}
      </div>
    </div>
  </section>;
}

export default function SellerAdvancedSetup() {
  const auth = useAuth();
  const isSeller = auth.user?.role === "seller" || auth.user?.role === "admin";
  const settingsQuery = trpc.seller.settings.get.useQuery(undefined, { enabled: isSeller });
  const updateMutation = trpc.seller.settings.update.useMutation();
  const [form, setForm] = useState<FormState | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [newSender, setNewSender] = useState("");

  // Phase 49 — theme preview on this page (the executor applies the same
  // setting to its own screens; most website pages keep their light
  // shop colours, the dark class covers themed components).
  useEffect(() => {
    if (!form) return;
    const dark = form.theme === "DARK" ||
      (form.theme === "SYSTEM" && window.matchMedia("(prefers-color-scheme: dark)").matches);
    document.documentElement.classList.toggle("dark", dark);
  }, [form?.theme]);

  useEffect(() => {
    if (settingsQuery.data && form === null) {
      const data = settingsQuery.data;
      setForm({
        ussdSim: data.ussdSim,
        ussdTimeoutSeconds: data.ussdTimeoutSeconds,
        senderFilter: data.senderFilter,
        processPaybillSales: data.processPaybillSales,
        delayAfterPaymentSeconds: data.delayAfterPaymentSeconds,
        autoRetry: data.autoRetry,
        autoRetryMax: data.autoRetryMax,
        speedMode: data.speedMode,
        remoteControl: data.remoteControl,
        cloudSync: data.cloudSync,
        keepScreenOn: data.keepScreenOn,
        autoSaveContacts: data.autoSaveContacts,
        resolveMaskedNumbers: data.resolveMaskedNumbers,
        welcomeSms: data.welcomeSms,
        welcomeSmsText: data.welcomeSmsText,
        globalAutoConfirmationSms: data.globalAutoConfirmationSms,
        failedSms: data.failedSms,
        failedSmsText: data.failedSmsText,
        unavailableSms: data.unavailableSms,
        unavailableSmsText: data.unavailableSmsText,
        disabledSms: data.disabledSms,
        disabledSmsText: data.disabledSmsText,
        alreadyRecommendedSms: data.alreadyRecommendedSms,
        alreadyRecommendedSmsText: data.alreadyRecommendedSmsText,
        autoScheduledSms: data.autoScheduledSms,
        autoScheduledSmsText: data.autoScheduledSmsText,
        mpesaInboxSync: data.mpesaInboxSync,
        scanMissedSmsOnLaunch: data.scanMissedSmsOnLaunch,
        offersAutoReply: data.offersAutoReply,
        retryDelaySeconds: data.retryDelaySeconds,
        keyInputDelayMs: data.keyInputDelayMs,
        autoCloseDialogs: data.autoCloseDialogs,
        notifyOnFailed: data.notifyOnFailed,
        notifyOnProcessing: data.notifyOnProcessing,
        hapticFeedback: data.hapticFeedback,
        theme: data.theme,
        weekStart: data.weekStart,
        homeDataRange: data.homeDataRange,
        autoDeleteDays: data.autoDeleteDays,
        newClientDays: data.newClientDays,
        churnClientDays: data.churnClientDays,
        signatureLearningNumber: data.signatureLearningNumber,
        clientToContactsSync: data.clientToContactsSync,
        pushNotifications: data.pushNotifications,
        // Masked by the server (••••last4). Saving it back unchanged
        // keeps the saved token; typing a new one replaces it.
        eddyPayApiToken: data.eddyPayApiToken,
      });
    }
  }, [settingsQuery.data, form]);

  if (!auth.isAuthenticated) return <SellerAccessShell title="Sign in for Advanced Setup" body="Advanced Setup controls how your executor phone dials USSD." action="Sign in" onAction={() => { window.location.href = "/login"; }} secondary={{ label: "Create an account", href: "/signup" }} />;
  if (!isSeller) return <SellerAccessShell title="Seller access required" body="Complete seller onboarding before changing Advanced Setup." action="Open seller onboarding" onAction={() => { window.location.href = "/seller"; }} />;
  if (settingsQuery.error) return <SellerAccessShell title="Seller access is not active" body={settingsQuery.error.message} action="Review onboarding" onAction={() => { window.location.href = "/seller"; }} />;

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => {
    setForm(current => (current ? { ...current, [key]: value } : current));
    setNotice(null);
  };

  return <SellerShell title="Advanced Setup" subtitle="How the executor phone dials USSD, handles payments and syncs M-PESA messages. Settings marked saved-only are stored but not active yet.">
    {!form ? (
      <section className="rounded-3xl border border-[#dfe9e2] bg-white p-6 shadow-sm"><p className="text-sm text-[#66736f]">Loading settings…</p></section>
    ) : (
      <form onSubmit={event => {
        event.preventDefault();
        updateMutation.mutate(form, {
          onSuccess: () => setNotice("Settings saved. The executor phone picks them up the next time it checks in."),
          onError: () => setNotice(null),
        });
      }}>
        <div className="grid gap-6 lg:grid-cols-2">
          <section className="rounded-3xl border border-[#dfe9e2] bg-white p-6 shadow-sm">
            <div className="flex items-center gap-2"><SlidersHorizontal className="size-4 text-[#087e58]" /><h2 className="text-lg font-bold">USSD dialling</h2></div>
            <div className="mt-4 grid gap-2">
              <div className="grid gap-2 rounded-2xl border border-[#e4ece6] p-4 text-sm font-semibold text-[#31524a]">
                SIM to run USSDs
                <Select
                  value={form.ussdSim}
                  onChange={value => set("ussdSim", value as UssdSimSetting)}
                  options={[
                    { value: "AUTO", label: "Auto — the line picked in the app" },
                    { value: "SIM1", label: "SIM 1" },
                    { value: "SIM2", label: "SIM 2" },
                  ]}
                  ariaLabel="SIM to run USSDs"
                />
                <span className="text-xs font-normal text-[#5f7168]">Used when a data plan does not pin its own SIM. Plans always win over this setting.</span>
              </div>
              <NumberField
                label="USSD timeout"
                hint="How long the executor waits for a USSD dialog before giving up and reporting the attempt."
                value={form.ussdTimeoutSeconds}
                min={10}
                max={120}
                suffix="seconds"
                onChange={value => set("ussdTimeoutSeconds", value)}
              />
              <div className="grid gap-2 rounded-2xl border border-[#e4ece6] p-4 text-sm font-semibold text-[#31524a]">
                Speed
                <Select
                  value={form.speedMode}
                  onChange={value => set("speedMode", value as SpeedMode)}
                  options={(Object.keys(SPEED_LABELS) as SpeedMode[]).map(mode => ({ value: mode, label: SPEED_LABELS[mode] }))}
                  ariaLabel="Speed"
                />
                <span className="text-xs font-normal text-[#5f7168]">Speed is how often the executor checks for the next paid order — {POLL_INTERVAL_MS[form.speedMode] / 1000} seconds between checks right now. Faster uses more battery.</span>
              </div>
              <NumberField
                label="Delay after payment"
                hint="Seconds the executor waits after a job is claimed before dialling, so a just-paid till payment has time to settle."
                value={form.delayAfterPaymentSeconds}
                min={0}
                max={300}
                suffix="seconds"
                onChange={value => set("delayAfterPaymentSeconds", value)}
              />
              <ToggleRow
                title="Auto-retry failed dials"
                hint="When on, a failed USSD execution is retried automatically, up to the limit below and the plan's own limit — whichever is smaller."
                checked={form.autoRetry}
                onChange={checked => set("autoRetry", checked)}
              />
              <NumberField
                label="Auto-retry limit"
                hint="Maximum automatic retries per order. 0 means no retries at all."
                value={form.autoRetryMax}
                min={0}
                max={5}
                suffix="retries"
                onChange={value => set("autoRetryMax", value)}
              />
              <NumberField
                label="Retry delay"
                hint="Seconds the executor waits before dialling a retry, so the network has time to settle."
                value={form.retryDelaySeconds}
                min={0}
                max={120}
                suffix="seconds"
                onChange={value => set("retryDelaySeconds", value)}
              />
              <NumberField
                label="Key input delay"
                hint="Milliseconds a USSD dialog is left to settle before the executor closes it. Raise it if dialogs close before you can read them."
                value={form.keyInputDelayMs}
                min={0}
                max={5000}
                suffix="milliseconds"
                onChange={value => set("keyInputDelayMs", value)}
              />
              <ToggleRow
                title="Auto-close USSD dialogs"
                hint="Close finished USSD dialogs automatically. When off, the final dialog stays on the phone screen until you dismiss it."
                checked={form.autoCloseDialogs}
                onChange={checked => set("autoCloseDialogs", checked)}
              />
              <ToggleRow
                title="Notify on processing"
                hint="Show the order being processed in the executor phone's notification while it dials."
                checked={form.notifyOnProcessing}
                onChange={checked => set("notifyOnProcessing", checked)}
              />
              <ToggleRow
                title="Notify on failed"
                hint="Post a phone notification when a job fails or its result cannot be confirmed."
                checked={form.notifyOnFailed}
                onChange={checked => set("notifyOnFailed", checked)}
              />
              <ToggleRow
                title="Vibration"
                hint="Vibrate the executor phone when a job finishes."
                checked={form.hapticFeedback}
                onChange={checked => set("hapticFeedback", checked)}
              />
            </div>
          </section>

          <section className="rounded-3xl border border-[#dfe9e2] bg-white p-6 shadow-sm">
            <h2 className="text-lg font-bold">Payments</h2>
            <div className="mt-4 grid gap-2">
              <ToggleRow
                title="Process M-Pesa till payments"
                hint="When on, M-Pesa till payments are matched to waiting orders. Applies to payments received after you save."
                checked={form.processPaybillSales}
                onChange={checked => set("processPaybillSales", checked)}
                warning={!form.processPaybillSales ? "When off, till payments are recorded but never mark an order paid — those orders stay awaiting payment." : null}
              />
              <div className="grid gap-2 rounded-2xl border border-[#e4ece6] p-4 text-sm font-semibold text-[#31524a]">
                Verified senders
                <div className="flex flex-wrap gap-2">
                  {form.senderFilter.split(",").map(part => part.trim()).filter(Boolean).map(sender => (
                    <span key={sender} className="inline-flex items-center gap-1.5 rounded-full bg-[#eaf6ef] px-3 py-1 text-xs font-bold text-[#0d6b5d]">
                      {sender}
                      <button
                        type="button"
                        aria-label={`Remove ${sender}`}
                        className="text-[#0d6b5d] hover:text-[#b34037]"
                        onClick={() => set("senderFilter", form.senderFilter.split(",").map(part => part.trim()).filter(part => part && part !== sender).join(","))}
                      >×</button>
                    </span>
                  ))}
                </div>
                <span className="flex gap-2">
                  <input
                    value={newSender}
                    onChange={event => setNewSender(event.target.value.toUpperCase())}
                    placeholder="Add sender, e.g. MPESA"
                    aria-label="Add verified sender"
                    className="h-11 flex-1 rounded-xl border border-[#d7e3dc] px-3 font-normal outline-none focus:border-[#087e58]"
                  />
                  <Button
                    type="button"
                    variant="outline"
                    className="rounded-full"
                    onClick={() => {
                      const sender = newSender.trim();
                      if (!sender) return;
                      const current = form.senderFilter.split(",").map(part => part.trim()).filter(Boolean);
                      if (!current.includes(sender)) set("senderFilter", [...current, sender].join(","));
                      setNewSender("");
                    }}
                  >Add</Button>
                </span>
                <span className="text-xs font-normal text-[#5f7168]">Only SMS from these senders is synced to M-PESA Messages — everything else is ignored on the phone and rejected by the server. Keep at least one sender.</span>
              </div>
              <ToggleRow
                title="Sync M-PESA messages"
                hint="The executor phone sends payment messages from your verified senders to the M-PESA Messages page. Needs SMS permission on the phone. A synced message never marks an order paid by itself."
                checked={form.mpesaInboxSync}
                onChange={checked => set("mpesaInboxSync", checked)}
              />
              <ToggleRow
                title="Scan missed messages on launch"
                hint="When the executor app opens, it checks the SMS inbox for payment messages that arrived while it was closed."
                checked={form.scanMissedSmsOnLaunch}
                onChange={checked => set("scanMissedSmsOnLaunch", checked)}
              />
              <ToggleRow
                title="OFFERS auto-reply"
                hint="When a customer texts OFFERS to the executor phone, it replies with your published plans, prices and how to pay — at most once per hour per customer."
                checked={form.offersAutoReply}
                onChange={checked => set("offersAutoReply", checked)}
              />
              <a href="/seller/mpesa-messages" className="text-sm font-bold text-[#087e58] hover:underline">Open M-PESA Messages →</a>
            </div>

            <h2 className="mt-6 text-lg font-bold">Phone</h2>
            <div className="mt-4 grid gap-2">
              <ToggleRow
                title="Keep screen on"
                hint="Keeps the executor phone's screen on while the app is open, so Android never sleeps it mid-dial."
                checked={form.keepScreenOn}
                onChange={checked => set("keepScreenOn", checked)}
              />
              <ToggleRow
                title="Resolve masked numbers"
                hint="When on, a masked number like 07123***456 pasted into customer or transaction search is matched against your customers by its visible digits — only when exactly one customer matches. With it off, a masked search finds nothing."
                checked={form.resolveMaskedNumbers}
                onChange={checked => set("resolveMaskedNumbers", checked)}
              />
            </div>

            <h2 className="mt-6 text-lg font-bold">Messages</h2>
            <div className="mt-4 grid gap-2">
              <ToggleRow
                title="Welcome SMS"
                hint="Send a welcome message to new customers — once per customer, when they first buy. Never sent twice to the same customer."
                checked={form.welcomeSms}
                onChange={checked => set("welcomeSms", checked)}
              />
              <label className="grid gap-2 rounded-2xl border border-[#e4ece6] p-4 text-sm font-semibold text-[#31524a]">
                <span className="flex flex-wrap items-center gap-2">Welcome SMS text</span>
                <textarea
                  value={form.welcomeSmsText}
                  onChange={event => set("welcomeSmsText", event.target.value)}
                  rows={3}
                  maxLength={500}
                  placeholder="Karibu! Thank you for buying from us."
                  className="rounded-xl border border-[#d7e3dc] px-3 py-2 font-normal outline-none focus:border-[#087e58]"
                />
                <span className="text-xs font-normal text-[#5f7168]">Sent with the Welcome SMS switch above. Nothing is sent while the switch is off or this text is empty.</span>
              </label>
              <ToggleRow
                title="Global auto-confirmation SMS"
                hint="Send a confirmation SMS to the customer only after delivery is confirmed — once per order, using the package's own confirmation text when it has one. A verified payment alone never sends it. If delivery can't be confirmed, the customer gets a plain “we're checking your order” message instead — never a claim that the bundle arrived. Nothing is sent while the switch is off."
                checked={form.globalAutoConfirmationSms}
                onChange={checked => set("globalAutoConfirmationSms", checked)}
              />
            </div>

            <h2 className="mt-6 text-lg font-bold">Customer messages</h2>
            <p className="mt-1 text-sm leading-6 text-[#66736f]">One message per outcome, sent once, only while its switch is on. Placeholders: {"{bundle}"} {"{amount}"} {"{phone}"} {"{date}"} {"{shopName}"}. Completed uses the confirmation switch above.</p>
            <div className="mt-4 grid gap-2">
              {OUTCOME_MESSAGES.map(outcome => (
                <div key={outcome.toggle} className="grid gap-2">
                  <ToggleRow
                    title={outcome.title}
                    hint={outcome.hint}
                    checked={form[outcome.toggle]}
                    onChange={checked => set(outcome.toggle, checked)}
                  />
                  <label className="grid gap-2 rounded-2xl border border-[#e4ece6] p-4 text-sm font-semibold text-[#31524a]">
                    {outcome.title} message
                    <textarea
                      value={form[outcome.text]}
                      onChange={event => set(outcome.text, event.target.value)}
                      rows={2}
                      maxLength={500}
                      className="rounded-xl border border-[#d7e3dc] px-3 py-2 font-normal outline-none focus:border-[#087e58]"
                    />
                  </label>
                </div>
              ))}
            </div>

            <h2 className="mt-6 text-lg font-bold">Cloud</h2>
            <div className="mt-4 grid gap-2">
              <ToggleRow
                title="Remote Control"
                hint="Control this executor phone from the website — pause automation and change its settings remotely. When off, the phone keeps working on its own settings and the website cannot pause or reconfigure it."
                checked={form.remoteControl}
                onChange={checked => set("remoteControl", checked)}
              />
              <ToggleRow
                title="Cloud Sync"
                hint="Sync this phone's data to the cloud — permission reports upload to the server, and contacts upload only to fill in a missing name for a customer who has already bought. The phone book is never imported into Customers. When off, the phone stops uploading them; jobs and settings still work."
                checked={form.cloudSync}
                onChange={checked => set("cloudSync", checked)}
              />
            </div>

            <h2 className="mt-6 text-lg font-bold">App settings</h2>
            <div className="mt-4 grid gap-2">
              <div className="grid gap-2 rounded-2xl border border-[#e4ece6] p-4 text-sm font-semibold text-[#31524a]">
                Theme
                <Select
                  value={form.theme}
                  onChange={value => set("theme", value as ThemeSetting)}
                  options={[
                    { value: "SYSTEM", label: "System — follow the phone" },
                    { value: "LIGHT", label: "Light" },
                    { value: "DARK", label: "Dark" },
                  ]}
                  ariaLabel="Theme"
                />
                <span className="text-xs font-normal text-[#5f7168]">Applies to the executor app's screens. Website pages keep their shop colours.</span>
              </div>
              <div className="grid gap-2 rounded-2xl border border-[#e4ece6] p-4 text-sm font-semibold text-[#31524a]">
                <span className="flex flex-wrap items-center gap-2">Week starts on <StoredOnlyBadge /></span>
                <Select
                  value={form.weekStart}
                  onChange={value => set("weekStart", value as WeekStartSetting)}
                  options={[
                    { value: "MONDAY", label: "Monday" },
                    { value: "SUNDAY", label: "Sunday" },
                  ]}
                  ariaLabel="Week starts on"
                />
              </div>
              <div className="grid gap-2 rounded-2xl border border-[#e4ece6] p-4 text-sm font-semibold text-[#31524a]">
                Home data range
                <Select
                  value={form.homeDataRange}
                  onChange={value => set("homeDataRange", value as HomeDataRange)}
                  options={[
                    { value: "TODAY", label: "Today" },
                    { value: "LAST_7_DAYS", label: "Last 7 days" },
                    { value: "LAST_30_DAYS", label: "Last 30 days" },
                    { value: "ALL_TIME", label: "All time" },
                  ]}
                  ariaLabel="Home data range"
                />
                <span className="text-xs font-normal text-[#5f7168]">The range the dashboard sales overview opens with.</span>
              </div>
              <NumberField
                label="Auto-delete old messages & logs"
                hint="Delete M-PESA messages and executor logs older than this. 0 keeps everything."
                value={form.autoDeleteDays}
                min={0}
                max={3650}
                suffix="days"
                onChange={value => set("autoDeleteDays", value)}
              />
              <NumberField
                label="New client window"
                hint="A buyer first seen within this many days is marked New client on the Customers page."
                value={form.newClientDays}
                min={1}
                max={90}
                suffix="days"
                onChange={value => set("newClientDays", value)}
              />
              <NumberField
                label="Churn window"
                hint="A buyer with no purchase for this many days is marked Churn risk on the Customers page."
                value={form.churnClientDays}
                min={1}
                max={365}
                suffix="days"
                onChange={value => set("churnClientDays", value)}
              />
              <label className="grid gap-2 rounded-2xl border border-[#e4ece6] p-4 text-sm font-semibold text-[#31524a]">
                <span className="flex flex-wrap items-center gap-2">Signature learning number <StoredOnlyBadge /></span>
                <input
                  value={form.signatureLearningNumber}
                  onChange={event => set("signatureLearningNumber", event.target.value)}
                  placeholder="0712345678"
                  className="h-11 rounded-xl border border-[#d7e3dc] px-3 font-normal outline-none focus:border-[#087e58]"
                />
                <span className="text-xs font-normal text-[#5f7168]">Saved for a future USSD menu learning feature. Nothing is dialled or learned yet.</span>
              </label>
              <ToggleRow
                title="Save clients to phone contacts"
                hint="Write new customers into the executor phone's contacts. Needs contacts permission on the phone; without it nothing is written."
                checked={form.clientToContactsSync}
                onChange={checked => set("clientToContactsSync", checked)}
              />
              <ToggleRow
                title="Phone notifications"
                hint="Allow the executor app's alert notifications (for example job failures). The running-service notice always shows while the executor is on."
                checked={form.pushNotifications}
                onChange={checked => set("pushNotifications", checked)}
              />
              <div className="grid gap-2 rounded-2xl border border-[#e4ece6] p-4 text-sm font-semibold text-[#31524a]">
                <span className="flex flex-wrap items-center gap-2">Eddy Pay SMS API token <StoredOnlyBadge /></span>
                <input
                  type="password"
                  value={form.eddyPayApiToken}
                  onChange={event => set("eddyPayApiToken", event.target.value)}
                  placeholder="Paste your Eddy Pay token"
                  autoComplete="off"
                  aria-label="Eddy Pay SMS API token"
                  className="h-11 rounded-xl border border-[#d7e3dc] px-3 font-normal outline-none focus:border-[#087e58]"
                />
                <span className="text-xs font-normal leading-5 text-[#5f7168]">
                  {form.eddyPayApiToken.startsWith("••••")
                    ? `A token is saved (${form.eddyPayApiToken}). Type a new one to replace it, or clear it below. `
                    : "No token saved. "}
                  Eddy Pay is not connected yet — the token is stored safely and never shown in full, and nothing is sent to Eddy Pay.
                </span>
                {form.eddyPayApiToken !== "" && (
                  <span>
                    <Button type="button" variant="outline" className="rounded-full" onClick={() => set("eddyPayApiToken", "")}>
                      Clear saved token
                    </Button>
                  </span>
                )}
              </div>
            </div>
          </section>
        </div>

        <div className="mt-6 flex flex-wrap items-center gap-3">
          <Button type="submit" disabled={updateMutation.isPending} className="rounded-full bg-[#087e58] text-white hover:bg-[#065f43]">
            {updateMutation.isPending ? "Saving…" : "Save settings"}
          </Button>
          {notice && <p className="text-sm font-semibold text-[#15803d]">{notice}</p>}
          {updateMutation.error && <p className="text-sm font-semibold text-[#b14e38]">{updateMutation.error.message}</p>}
        </div>
      </form>
    )}
    <BackupRestoreSection onRestored={() => setForm(null)} />
  </SellerShell>;
}
