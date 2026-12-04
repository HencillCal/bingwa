export { COOKIE_NAME, ONE_YEAR_MS } from "@shared/const";

// Start Google sign-in (Phase 21 — replaced the Manus OAuth button).
// The server builds the Google authorization URL and holds the client secret,
// so the browser only navigates to /api/auth/google and Google sends the user
// back to /api/auth/google/callback.
export const startGoogleLogin = () => {
  window.location.href = "/api/auth/google";
};

// Whether the server has Google OAuth credentials. The public config only
// carries this boolean, never the secret.
export const googleConfigured = () => {
  if (typeof window === "undefined") return false;
  return window.__MANUS_CONFIG__?.googleAuthConfigured === true;
};
