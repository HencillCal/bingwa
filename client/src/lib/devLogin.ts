import { useEffect, useState } from "react";

let cachedAvailability: boolean | null = null;

async function probeDevLogin(): Promise<boolean> {
  if (cachedAvailability !== null) return cachedAvailability;
  try {
    const response = await fetch("/api/dev/login/status");
    const body = response.ok ? ((await response.json()) as { enabled?: boolean }) : null;
    cachedAvailability = body?.enabled === true;
  } catch {
    cachedAvailability = false;
  }
  return cachedAvailability;
}

export function useDevLogin() {
  const [available, setAvailable] = useState(cachedAvailability === true);
  const [pending, setPending] = useState(false);

  useEffect(() => {
    let active = true;
    probeDevLogin().then(value => {
      if (active) setAvailable(value);
    });
    return () => {
      active = false;
    };
  }, []);

  const signIn = async () => {
    setPending(true);
    try {
      const response = await fetch("/api/dev/login", { method: "POST" });
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { error?: string } | null;
        throw new Error(body?.error ?? "Local dev sign-in failed.");
      }
      window.location.reload();
    } catch (error) {
      setPending(false);
      window.alert(error instanceof Error ? error.message : "Local dev sign-in failed.");
    }
  };

  return { available, pending, signIn };
}
