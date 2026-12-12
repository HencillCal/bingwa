import { Eye, EyeOff, Loader2 } from "lucide-react";
import { useState } from "react";
import { Link } from "wouter";
import { startGoogleLogin, googleConfigured } from "@/const";
import { AuthCard, AuthLayout, FieldShell, inputClass, primaryButtonClass, secondaryButtonClass } from "@/components/AuthFrame";
import { GoogleMark } from "@/components/GoogleMark";
import { useDevLogin } from "@/lib/devLogin";

export default function Login() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(() => {
    const code = new URLSearchParams(window.location.search).get("error");
    if (code === "google_state") return "That Google sign-in link expired. Please try Continue with Google again.";
    if (code === "google_unverified") return "That Google account's email is not verified with Google yet.";
    if (code === "google_failed") return "Google sign-in did not finish. Please try again.";
    return null;
  });
  const dev = useDevLogin();

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    if (!email.trim() || !password) {
      setError("Enter your email and password.");
      return;
    }
    setPending(true);
    try {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      const body = (await response.json().catch(() => null)) as { error?: string } | null;
      if (response.ok) {
        window.location.href = "/seller/dashboard";
        return;
      }
      setError(body?.error ?? "Sign-in failed.");
      setPending(false);
    } catch {
      setError("Could not reach the server. Check your connection and try again.");
      setPending(false);
    }
  };

  return <AuthLayout
    title="Welcome back"
    subtitle="Sign in to manage your plans, orders and executor phone."
    points={["Plans, orders and the executor phone in one dashboard", "Prices always in KES", "Payment and delivery shown separately"]}
    footer={<>
      New to Bingwa?{" "}
      <Link href="/signup" className="font-semibold text-[#15803d] hover:underline">Create a seller account</Link>
    </>}
  >
    <AuthCard>
      <form onSubmit={submit} noValidate className="grid gap-5">
        <FieldShell label="Email">
          <input
            type="email"
            value={email}
            onChange={event => setEmail(event.target.value)}
            placeholder="you@example.com"
            autoComplete="email"
            className={inputClass}
          />
        </FieldShell>
        <FieldShell label="Password">
          <div className="relative">
            <input
              type={showPassword ? "text" : "password"}
              value={password}
              onChange={event => setPassword(event.target.value)}
              placeholder="Your password"
              autoComplete="current-password"
              className={`${inputClass} pr-12`}
            />
            <button type="button" onClick={() => setShowPassword(value => !value)} aria-label={showPassword ? "Hide password" : "Show password"} className="absolute inset-y-0 right-0 grid w-12 place-items-center text-[#8b9892] hover:text-[#3f544d]">
              {showPassword ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
            </button>
          </div>
        </FieldShell>

        {error && <p role="alert" className="rounded-xl border border-[#f0cdc9] bg-[#fdf4f2] px-4 py-3 text-sm text-[#b34037]">{error}</p>}

        <button type="submit" disabled={pending} className={primaryButtonClass}>
          {pending ? <span className="inline-flex items-center gap-2"><Loader2 className="size-4 animate-spin" /> Signing in…</span> : "Sign in"}
        </button>

        <div className="flex items-center gap-3">
          <span className="h-px flex-1 bg-[#edf0ee]" />
          <span className="text-xs uppercase tracking-[0.14em] text-[#5f7168]">or</span>
          <span className="h-px flex-1 bg-[#edf0ee]" />
        </div>

        <div className="grid gap-3">
          {googleConfigured() ? (
            <button type="button" onClick={() => startGoogleLogin()} className={secondaryButtonClass}>
              <span className="inline-flex items-center justify-center gap-2"><GoogleMark /> Continue with Google</span>
            </button>
          ) : (
            <p className="text-center text-xs leading-5 text-[#5f7168]">Google sign-in is not set up yet — use your email and password above.</p>
          )}
          {dev.available && <button type="button" onClick={dev.signIn} disabled={dev.pending} className="h-11 w-full rounded-xl border border-dashed border-[#cdd8d2] text-sm font-semibold text-[#5d6f68] hover:bg-[#f6f8f7] disabled:opacity-60">
            {dev.pending ? "Signing in…" : "Local dev sign in"}
          </button>}
        </div>
      </form>
    </AuthCard>
    <p className="mt-4 text-center text-xs text-[#5f7168]">New accounts start as drafts — your shop only takes orders after you open it.</p>
  </AuthLayout>;
}
