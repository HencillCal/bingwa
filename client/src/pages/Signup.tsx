import { Eye, EyeOff, Loader2 } from "lucide-react";
import { useState } from "react";
import { Link } from "wouter";
import { AuthCard, AuthLayout, FieldShell, inputClass, primaryButtonClass, SectionDivider, StepHeader } from "@/components/AuthFrame";
import {
  normalizeUsername,
  USERNAME_HINT,
  validateDisplayName,
  validateEmail,
  validatePassword,
  validatePaymentNumber,
  validatePhone,
  validateUsername,
} from "@shared/authRules";

type Form = {
  username: string;
  displayName: string;
  email: string;
  password: string;
  confirm: string;
  phone: string;
  paymentNumber: string;
  notificationNumber: string;
  sameNumber: boolean;
};

const initial: Form = {
  username: "",
  displayName: "",
  email: "",
  password: "",
  confirm: "",
  phone: "",
  paymentNumber: "",
  notificationNumber: "",
  sameNumber: true,
};

export default function Signup() {
  const [form, setForm] = useState<Form>(initial);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);

  const update = (patch: Partial<Form>) => {
    setForm(current => ({ ...current, ...patch }));
    setErrors(current => {
      const next = { ...current };
      Object.keys(patch).forEach(key => delete next[key]);
      return next;
    });
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    const next: Record<string, string> = {};
    const usernameError = validateUsername(form.username);
    if (usernameError) next.username = usernameError;
    const displayError = validateDisplayName(form.displayName);
    if (displayError) next.displayName = displayError;
    const emailError = validateEmail(form.email);
    if (emailError) next.email = emailError;
    const passwordError = validatePassword(form.password);
    if (passwordError) next.password = passwordError;
    if (form.password && form.confirm !== form.password) next.confirm = "Passwords do not match.";
    if (!form.confirm) next.confirm = "Repeat your password.";
    const phoneError = validatePhone(form.phone);
    if (phoneError) next.phone = phoneError;
    const paymentError = validatePaymentNumber(form.paymentNumber);
    if (paymentError) next.paymentNumber = paymentError;
    if (!form.sameNumber) {
      const notificationError = validatePhone(form.notificationNumber);
      if (notificationError) next.notificationNumber = notificationError;
    }
    setErrors(next);
    setFormError(null);
    if (Object.keys(next).length > 0) return;

    setPending(true);
    try {
      const response = await fetch("/api/auth/signup", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          username: normalizeUsername(form.username),
          displayName: form.displayName,
          email: form.email,
          password: form.password,
          phone: form.phone,
          paymentNumber: form.paymentNumber,
          notificationPhone: form.sameNumber ? undefined : form.notificationNumber,
        }),
      });
      const body = (await response.json().catch(() => null)) as { error?: string; fields?: Record<string, string> } | null;
      if (response.ok) {
        window.location.href = "/seller/dashboard";
        return;
      }
      if (body?.fields) setErrors(body.fields);
      setFormError(body?.error ?? "The account could not be created.");
      setPending(false);
    } catch {
      setFormError("Could not reach the server. Check your connection and try again.");
      setPending(false);
    }
  };

  return <AuthLayout
    title="Create your seller account"
    subtitle="One form sets up your shop, your till and the number that gets order alerts."
    points={["Your shop gets its own link", "Prices always in KES", "Payment and delivery shown separately"]}
    footer={<>
      Already have an account?{" "}
      <Link href="/login" className="font-semibold text-[#15803d] hover:underline">Sign in</Link>
    </>}
  >
    <AuthCard>
      <StepHeader />
      <p className="mt-3 text-xs leading-5 text-[#5f7168]">Your seller dashboard opens as soon as the account is created. We email you a 6-digit code to verify your email address.</p>

      <form onSubmit={submit} noValidate className="mt-7 grid gap-x-5 gap-y-6 sm:grid-cols-2">
        <SectionDivider label="Your shop" className="sm:col-span-2" />
        <FieldShell label="Username" error={errors.username} hint={<>Your shop link: <span className="font-medium text-[#3f544d]">/store/{form.username || "username"}</span><br />{USERNAME_HINT}</>}>
          <input
            value={form.username}
            onChange={event => update({ username: normalizeUsername(event.target.value) })}
            placeholder="dataking"
            autoComplete="username"
            className={inputClass}
          />
        </FieldShell>
        <FieldShell label="Display name" error={errors.displayName} hint="Shown on your shop and order pages.">
          <input
            value={form.displayName}
            onChange={event => update({ displayName: event.target.value })}
            placeholder="DataKing Store"
            autoComplete="organization"
            className={inputClass}
          />
        </FieldShell>

        <SectionDivider label="Sign-in details" className="mt-1 sm:col-span-2" />
        <FieldShell className="sm:col-span-2" label="Email" error={errors.email} hint="Used to sign in. Order questions go to your contact email in Profile.">
          <input
            type="email"
            value={form.email}
            onChange={event => update({ email: event.target.value })}
            placeholder="you@example.com"
            autoComplete="email"
            className={inputClass}
          />
        </FieldShell>

        <FieldShell label="Password" error={errors.password} hint="At least 8 characters.">
          <div className="relative">
            <input
              type={showPassword ? "text" : "password"}
              value={form.password}
              onChange={event => update({ password: event.target.value })}
              placeholder="Min 8 characters"
              autoComplete="new-password"
              className={`${inputClass} pr-12`}
            />
            <button type="button" onClick={() => setShowPassword(value => !value)} aria-label={showPassword ? "Hide password" : "Show password"} className="absolute inset-y-0 right-0 grid w-12 place-items-center text-[#8b9892] hover:text-[#3f544d]">
              {showPassword ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
            </button>
          </div>
        </FieldShell>
        <FieldShell label="Confirm password" error={errors.confirm} hint="Type it again to be sure.">
          <div className="relative">
            <input
              type={showConfirm ? "text" : "password"}
              value={form.confirm}
              onChange={event => update({ confirm: event.target.value })}
              placeholder="Repeat password"
              autoComplete="new-password"
              className={`${inputClass} pr-12`}
            />
            <button type="button" onClick={() => setShowConfirm(value => !value)} aria-label={showConfirm ? "Hide password" : "Show password"} className="absolute inset-y-0 right-0 grid w-12 place-items-center text-[#8b9892] hover:text-[#3f544d]">
              {showConfirm ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
            </button>
          </div>
        </FieldShell>

        <SectionDivider label="Phone numbers" className="mt-1 sm:col-span-2" />

        <FieldShell label="Your phone number" error={errors.phone} hint="Used for your seller contact.">
          <input
            type="tel"
            value={form.phone}
            onChange={event => update({ phone: event.target.value })}
            placeholder="07XX XXX XXX"
            autoComplete="tel"
            className={inputClass}
          />
        </FieldShell>

        <FieldShell label="Notification number" error={errors.notificationNumber} hint="Gets order alerts.">
          <input
            type="tel"
            value={form.sameNumber ? form.phone : form.notificationNumber}
            onChange={event => update({ notificationNumber: event.target.value })}
            placeholder="07XX XXX XXX"
            disabled={form.sameNumber}
            className={inputClass}
          />
        </FieldShell>

        <label className="flex w-fit items-center gap-2 text-xs text-[#5f7168] sm:col-start-2">
          <input
            type="checkbox"
            checked={form.sameNumber}
            onChange={event => update({ sameNumber: event.target.checked, notificationNumber: event.target.checked ? form.phone : form.notificationNumber })}
            className="size-4 rounded border-[#c9d3ce] accent-[#15803d]"
          />
          Same as your phone number
        </label>

        <FieldShell className="sm:col-span-2" label="M-Pesa payment number" error={errors.paymentNumber} hint="Customer payments land here — the till or paybill you receive money on.">
          <input
            type="tel"
            value={form.paymentNumber}
            onChange={event => update({ paymentNumber: event.target.value })}
            placeholder="07XX XXX XXX"
            inputMode="numeric"
            className={inputClass}
          />
        </FieldShell>

        {formError && <p role="alert" className="rounded-xl border border-[#f0cdc9] bg-[#fdf4f2] px-4 py-3 text-sm text-[#b34037] sm:col-span-2">{formError}</p>}

        <button type="submit" disabled={pending} className={`${primaryButtonClass} mt-1 sm:col-span-2`}>
          {pending ? <span className="inline-flex items-center gap-2"><Loader2 className="size-4 animate-spin" /> Creating account…</span> : "Create account"}
        </button>
      </form>
    </AuthCard>
  </AuthLayout>;
}
