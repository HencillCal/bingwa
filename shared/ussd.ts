export const USSD_CUSTOMER_PLACEHOLDER = "*pn*";

export function validateUssdCode(code: string): string | null {
  const trimmed = code.trim();
  if (!trimmed) return "Enter the USSD code that purchases this plan.";
  if (trimmed.length > 64) return "USSD code must be 64 characters or fewer.";
  if (!trimmed.startsWith("*") || !trimmed.endsWith("#")) return "USSD code must start with * and end with #.";
  const withoutPlaceholders = trimmed.split(USSD_CUSTOMER_PLACEHOLDER).join("PN");
  if (trimmed.includes("pn") && !trimmed.includes(USSD_CUSTOMER_PLACEHOLDER)) return "Use *pn* (with asterisks) as the customer-number placeholder.";
  if (!/^[*#0-9PN]+$/.test(withoutPlaceholders)) return "USSD code may only contain digits, * and #, plus the *pn* placeholder.";
  if (!trimmed.includes(USSD_CUSTOMER_PLACEHOLDER)) return "Include *pn* where the customer's number should be dialed.";
  return null;
}

export function ussdCustomerDigits(normalizedPhone: string): string {
  return normalizedPhone.replace(/^\+/, "");
}

export function renderUssdCode(code: string, normalizedCustomerPhone: string): string {
  return code.split(USSD_CUSTOMER_PLACEHOLDER).join(ussdCustomerDigits(normalizedCustomerPhone));
}
