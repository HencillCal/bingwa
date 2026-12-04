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

// ---------------------------------------------------------------------------
// Masked numbers (Phase 18 — "Resolve Masked Numbers").
//
// Safaricom masks the customer number in some M-Pesa payment messages,
// e.g. `07123***456` or `2547******123`: the visible prefix and suffix
// with the middle digits hidden. The APK resolves such a number against
// the customer database and contacts; this repo has no SMS intake, so the
// one place a masked number can arrive is a seller's search query —
// pasted from an M-Pesa message into customer or transaction search.
// A masked query only matches when resolution is on, and only when
// exactly one stored phone fits the visible digits; an ambiguous or
// unmatched mask matches nothing, never a guess.
// ---------------------------------------------------------------------------

export type MaskedPhone = { prefixDigits: string; suffixDigits: string };

/**
 * Parse a masked number like `07123***456` into its visible prefix and
 * suffix (digits only, prefix converted to country-code form). Returns
 * null when the query is not a masked number — no stars, or fewer than 2
 * visible digits on either side.
 */
export function parseMaskedPhone(query: string): MaskedPhone | null {
  const compact = query.replace(/[\s().-]/g, "");
  const match = /^(\+?\d{2,})\*+(\d{2,})$/.exec(compact);
  if (!match) return null;
  let prefix = match[1].startsWith("+") ? match[1].slice(1) : match[1];
  // Local form (`0712…`) and country-code form (`254712…`) both compare
  // against stored canonical digits (`254712…`).
  if (prefix.startsWith("0")) prefix = `254${prefix.slice(1)}`;
  return { prefixDigits: prefix, suffixDigits: match[2] };
}

/** Whether one stored phone fits a masked number's visible digits. */
export function matchesMaskedPhone(masked: MaskedPhone, phone: string): boolean {
  const digits = phoneDigits(phone);
  if (digits.length < masked.prefixDigits.length + masked.suffixDigits.length) return false;
  return digits.startsWith(masked.prefixDigits) && digits.endsWith(masked.suffixDigits);
}

/**
 * Resolve a masked number against stored phones: the single phone whose
 * visible digits fit, or null when none fits or more than one does.
 * Never guesses — an ambiguous mask stays unresolved.
 */
export function resolveMaskedPhone(
  query: string,
  candidates: { phone: string }[],
): { phone: string } | null {
  const masked = parseMaskedPhone(query);
  if (!masked) return null;
  const matches = candidates.filter(candidate => matchesMaskedPhone(masked, candidate.phone));
  return matches.length === 1 ? matches[0] : null;
}

/**
 * Whether a customer matches a free-text search: the name matches
 * case-insensitively, or the query's digits appear anywhere in the
 * phone's digits. A query with no digits and no name match does not
 * match; an empty query matches everything.
 *
 * A masked query (`07123***456`) is different: its digits must match the
 * phone's visible prefix AND suffix, and only when `resolveMasked` is
 * true (the shop's "Resolve Masked Numbers" setting). With resolution
 * off, a masked query matches nothing — the middle digits are unknown,
 * so a plain substring match would be a guess. Note this is a per-phone
 * check only: callers resolving a search must first confirm the mask
 * matches exactly one stored phone (see resolveMaskedPhone), or an
 * ambiguous mask could match several customers at once.
 */
export function matchesCustomerSearch(
  customer: { name: string | null; phone: string },
  query: string,
  resolveMasked = false,
): boolean {
  const trimmed = query.trim();
  if (trimmed === "") return true;
  if (customer.name && customer.name.toLowerCase().includes(trimmed.toLowerCase())) return true;
  if (trimmed.includes("*")) {
    if (!resolveMasked) return false;
    const masked = parseMaskedPhone(trimmed);
    return masked !== null && matchesMaskedPhone(masked, customer.phone);
  }
  const queryDigits = phoneDigits(trimmed);
  if (queryDigits.length === 0) return false;
  const phone = phoneDigits(customer.phone);
  if (phone.includes(queryDigits)) return true;
  // Sellers type the local form ("0712…") but phones are stored canonical
  // ("254712…"), so retry a leading-zero query in country-code form.
  if (queryDigits.startsWith("0")) return phone.includes(`254${queryDigits.slice(1)}`);
  return false;
}
