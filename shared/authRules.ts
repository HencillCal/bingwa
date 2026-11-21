/**
 * Validation shared by the sign-up form and the server endpoint, so the browser
 * and the API agree on what a valid account looks like.
 */

export const USERNAME_PATTERN = /^[a-z0-9][a-z0-9-]{2,29}$/;
export const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
export const PASSWORD_MIN = 8;

export const USERNAME_HINT = "3–30 characters, lowercase letters, numbers or dashes. Becomes your shop URL.";
export const PASSWORD_HINT = "At least 8 characters.";

export function normalizeUsername(raw: string): string {
  return raw.trim().toLowerCase();
}

export function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

/** Kenyan mobile numbers to +2547XXXXXXXX / +2541XXXXXXXX, or null when invalid. */
export function normalizeKenyanPhone(raw: string): string | null {
  let digits = raw.replace(/[^\d]/g, "");
  if (digits.startsWith("254")) {
    // already international
  } else if (digits.startsWith("0")) {
    digits = "254" + digits.slice(1);
  } else if (digits.length === 9 && (digits.startsWith("7") || digits.startsWith("1"))) {
    digits = "254" + digits;
  }
  if (digits.length !== 12 || !digits.startsWith("254")) return null;
  const prefix = digits[3];
  return prefix === "7" || prefix === "1" ? `+${digits}` : null;
}

export function prettyKenyanPhone(msisdn: string): string {
  const normalized = normalizeKenyanPhone(msisdn);
  if (!normalized) return msisdn;
  const digits = normalized.slice(1);
  return `0${digits.slice(3, 6)} ${digits.slice(6, 9)} ${digits.slice(9)}`;
}

/** Paybill / till / M-Pesa payment shortcodes: 5–9 digits. */
export function normalizePaymentNumber(raw: string): string | null {
  const digits = raw.replace(/[^\d]/g, "");
  return /^\d{5,9}$/.test(digits) ? digits : null;
}

export function validateUsername(raw: string): string | null {
  return USERNAME_PATTERN.test(raw.trim()) ? null : "Use 3–30 lowercase letters, numbers or dashes, starting with a letter or number.";
}

export function validateDisplayName(raw: string): string | null {
  const value = raw.trim();
  return value.length >= 2 && value.length <= 80 ? null : "Display name must be 2–80 characters.";
}

export function validateEmail(raw: string): string | null {
  return EMAIL_PATTERN.test(raw.trim()) ? null : "Enter a valid email address.";
}

export function validatePassword(raw: string): string | null {
  return raw.length >= PASSWORD_MIN ? null : `Password must be at least ${PASSWORD_MIN} characters.`;
}

export function validatePhone(raw: string): string | null {
  return normalizeKenyanPhone(raw) ? null : "Enter a Kenyan mobile number, for example 0712 345 678.";
}

export function validatePaymentNumber(raw: string): string | null {
  return normalizePaymentNumber(raw) ? null : "Enter the M-Pesa till or paybill number customers pay into.";
}
