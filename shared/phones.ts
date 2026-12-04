// Phase 13 — Customers + Job Scheduler (Bingwa Auto APK port).
//
// Kenyan phone numbers, shared by the browser and the server.
//
// Canonical form is `+2547xxxxxxxx` / `+2541xxxxxxxx` — the exact form the
// repo already stores in `orders.payingPhone` / `receivingPhone` and in
// Daraja callbacks (see server/sellerValidation.ts `normalizeKenyanPhone`,
// which this module mirrors without throwing). The APK-side brief wrote
// the form as `2547xxxxxxxx` (no `+`); that form is accepted as input
// here, but it is NOT stored, because it would never match an order's
// `+254…` phone and customers would silently fail to join their orders.
// Display form is `0712 345 678` (the form sellers type and recognise).

/** A Kenyan mobile in canonical `+254…` form, or null when it is not one. */
export function normalizeKenyanPhoneInput(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const compact = input.replace(/[\s().-]/g, "");
  if (compact.length === 0) return null;
  const digits = compact.startsWith("+") ? compact.slice(1) : compact;
  if (!/^\d+$/.test(digits)) return null;
  // 07xx / 01xx (10 digits, leading zero).
  if (/^0[17]\d{8}$/.test(digits)) return `+254${digits.slice(1)}`;
  // 2547xx / 2541xx (12 digits, country code, no plus).
  if (/^254[17]\d{8}$/.test(digits)) return `+${digits}`;
  // +2547xx / +2541xx (already canonical).
  if (/^\+254[17]\d{8}$/.test(compact)) return compact;
  return null;
}

export function isValidKenyanPhone(input: unknown): boolean {
  return normalizeKenyanPhoneInput(input) !== null;
}

/** `+254712345678` -> `0712 345 678`. Anything else is returned as-is. */
export function formatKenyanPhoneForDisplay(phone: string): string {
  const canonical = normalizeKenyanPhoneInput(phone);
  if (!canonical) return phone;
  const local = `0${canonical.slice(4)}`;
  return `${local.slice(0, 4)} ${local.slice(4, 7)} ${local.slice(7)}`;
}

/** Digits only, for substring matching (`0712`, `712345`, `254712…`). */
export function phoneDigits(phone: string): string {
  return phone.replace(/\D/g, "");
}

/**
 * Whether a customer matches a free-text search: the name matches
 * case-insensitively, or the query's digits appear anywhere in the
 * phone's digits. A query with no digits and no name match does not
 * match; an empty query matches everything.
 */
export function matchesCustomerSearch(
  customer: { name: string | null; phone: string },
  query: string,
): boolean {
  const trimmed = query.trim();
  if (trimmed === "") return true;
  if (customer.name && customer.name.toLowerCase().includes(trimmed.toLowerCase())) return true;
  const queryDigits = phoneDigits(trimmed);
  if (queryDigits.length === 0) return false;
  const phone = phoneDigits(customer.phone);
  if (phone.includes(queryDigits)) return true;
  // Sellers type the local form ("0712…") but phones are stored canonical
  // ("254712…"), so retry a leading-zero query in country-code form.
  if (queryDigits.startsWith("0")) return phone.includes(`254${queryDigits.slice(1)}`);
  return false;
}
