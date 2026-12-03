export const USSD_CUSTOMER_PLACEHOLDER = "*pn*";

export function validateUssdCode(code: string): string | null {
  const trimmed = code.trim();
  if (!trimmed) return "Enter the USSD code that purchases this plan.";
  if (trimmed.length > 64) return "USSD code must be 64 characters or fewer.";
  if (!trimmed.startsWith("*") || !trimmed.endsWith("#")) return "USSD code must start with * and end with #.";
  // The placeholder is the letters `pn` between USSD separators. Mid-code
  // it reads `*pn*`; as the final segment it reads `*pn#`, because `#`
  // terminates the code and there is no trailing asterisk to include.
  const hasPlaceholder = trimmed.includes(USSD_CUSTOMER_PLACEHOLDER) || trimmed.endsWith("*pn#");
  if (trimmed.includes("pn") && !hasPlaceholder) return "Use *pn* (with asterisks) as the customer-number placeholder.";
  const withoutPlaceholders = trimmed.split(USSD_CUSTOMER_PLACEHOLDER).join("PN").replace(/\*pn#$/, "*PN#");
  if (!/^[*#0-9PN]+$/.test(withoutPlaceholders)) return "USSD code may only contain digits, * and #, plus the *pn* placeholder.";
  if (!hasPlaceholder) return "Include *pn* where the customer's number should be dialed.";
  return null;
}

export function ussdCustomerDigits(normalizedPhone: string): string {
  return normalizedPhone.replace(/^\+/, "");
}

export function renderUssdCode(code: string, normalizedCustomerPhone: string): string {
  // Replace the placeholder letters only. The surrounding asterisks (or the
  // terminating #) are USSD separators and must be preserved: replacing the
  // whole `*pn*` token would swallow one asterisk and dial a wrong code
  // (e.g. `*180*5*2*pn*7*1#` must become `*180*5*2*<number>*7*1#`).
  return code.split("pn").join(ussdCustomerDigits(normalizedCustomerPhone));
}
