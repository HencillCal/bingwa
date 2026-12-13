// Phase 15 — Transactions + Dashboard (Bingwa Auto APK port).
//
// Pure helpers shared by the browser and the server, so the status
// mapping, the Nairobi day boundaries and the search rules are defined
// exactly once and unit-tested without a database.
//
// Status mapping — the APK's Transactions screen filters All /
// Processing / Successful / Failed. The repo keeps payment and
// fulfilment states separate (orders.status vs fulfillmentStatus), so
// the groups below are defined on orders.status only, the same set the
// repo itself treats as "paid" in backfillCustomersWithDb:
//   PROCESSING  — the customer has not paid yet, or a human still has
//                 to look at the order (MANUAL_REVIEW).
//   SUCCESSFUL  — the payment succeeded (PAID and every status after
//                 it). A paid order whose bundle delivery later FAILED
//                 still counts here, because the money was received;
//                 the Transactions list shows both pills so the seller
//                 can see the failed delivery.
//   FAILED      — the sale did not complete: FAILED, CANCELLED, or a
//                 refund (REFUND_PENDING / REFUNDED — the money went
//                 back, so the sale is failed even while the refund is
//                 still processing).
// Every one of the 11 order statuses is in exactly one group; an
// unknown status maps to null and is never silently counted.

import { matchesMaskedPhone, parseMaskedPhone, phoneDigits } from "./phones";

export const TRANSACTION_STATUS_GROUPS = {
  PROCESSING: ["CREATED", "AWAITING_PAYMENT", "MANUAL_REVIEW"],
  SUCCESSFUL: ["PAID", "FULFILLMENT_QUEUED", "FULFILLMENT_PROCESSING", "FULFILLED"],
  FAILED: ["FAILED", "CANCELLED", "REFUND_PENDING", "REFUNDED"],
} as const;

export type TransactionStatusGroup = keyof typeof TRANSACTION_STATUS_GROUPS;

export function transactionStatusGroup(status: string): TransactionStatusGroup | null {
  if ((TRANSACTION_STATUS_GROUPS.PROCESSING as readonly string[]).includes(status)) return "PROCESSING";
  if ((TRANSACTION_STATUS_GROUPS.SUCCESSFUL as readonly string[]).includes(status)) return "SUCCESSFUL";
  if ((TRANSACTION_STATUS_GROUPS.FAILED as readonly string[]).includes(status)) return "FAILED";
  return null;
}

export const TRANSACTION_TIME_FILTERS = ["ALL_TIME", "TODAY", "YESTERDAY", "LAST_7_DAYS", "LAST_30_DAYS"] as const;
export type TransactionTimeFilter = (typeof TRANSACTION_TIME_FILTERS)[number];

export const TRANSACTION_TIME_FILTER_LABELS: Record<TransactionTimeFilter, string> = {
  ALL_TIME: "All Time",
  TODAY: "Today",
  YESTERDAY: "Yesterday",
  LAST_7_DAYS: "Last 7 days",
  LAST_30_DAYS: "Last 30 days",
};

/** Nairobi is UTC+3 all year (no DST), so a fixed offset is exact. */
export const NAIROBI_OFFSET_MS = 3 * 60 * 60 * 1000;
const DAY_MS = 86_400_000;

/** Start of the Nairobi calendar day containing `instant`, as a UTC Date. */
export function nairobiDayStart(instant: Date): Date {
  const shifted = new Date(instant.getTime() + NAIROBI_OFFSET_MS);
  const startUtc = Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate());
  return new Date(startUtc - NAIROBI_OFFSET_MS);
}

/** "YYYY-MM-DD" for a Date in Nairobi local time. */
export function nairobiDayKey(instant: Date): string {
  const shifted = new Date(instant.getTime() + NAIROBI_OFFSET_MS);
  const year = shifted.getUTCFullYear();
  const month = String(shifted.getUTCMonth() + 1).padStart(2, "0");
  const day = String(shifted.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

const WEEKDAY_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTH_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "Mon 1 Dec" for a Date in Nairobi local time. */
export function nairobiDayLabel(instant: Date): string {
  const shifted = new Date(instant.getTime() + NAIROBI_OFFSET_MS);
  return `${WEEKDAY_SHORT[shifted.getUTCDay()]} ${shifted.getUTCDate()} ${MONTH_SHORT[shifted.getUTCMonth()]}`;
}

/**
 * Half-open [from, to) window for a time filter, in Nairobi local days.
 * ALL_TIME has no bounds (null). LAST_7_DAYS is today plus the 6 days
 * before it — 7 Nairobi days ending at tomorrow's local midnight.
 */
export function transactionTimeWindow(
  filter: TransactionTimeFilter,
  now = new Date(),
): { from: Date | null; to: Date | null } {
  const todayStart = nairobiDayStart(now);
  switch (filter) {
    case "ALL_TIME":
      return { from: null, to: null };
    case "TODAY":
      return { from: todayStart, to: new Date(todayStart.getTime() + DAY_MS) };
    case "YESTERDAY":
      return { from: new Date(todayStart.getTime() - DAY_MS), to: todayStart };
    case "LAST_7_DAYS":
      return { from: new Date(todayStart.getTime() - 6 * DAY_MS), to: new Date(todayStart.getTime() + DAY_MS) };
    case "LAST_30_DAYS":
      return { from: new Date(todayStart.getTime() - 29 * DAY_MS), to: new Date(todayStart.getTime() + DAY_MS) };
  }
}

export type NairobiDayBucket = { date: string; label: string; from: Date; to: Date };

/** The 7 Nairobi days ending today, oldest first, for the weekly chart. */
export function last7NairobiDays(now = new Date()): NairobiDayBucket[] {
  const todayStart = nairobiDayStart(now);
  const days: NairobiDayBucket[] = [];
  for (let offset = 6; offset >= 0; offset -= 1) {
    const from = new Date(todayStart.getTime() - offset * DAY_MS);
    days.push({
      date: nairobiDayKey(from),
      label: nairobiDayLabel(from),
      from,
      to: new Date(from.getTime() + DAY_MS),
    });
  }
  return days;
}

/**
 * Whether an order matches a Transactions search query. One query matches
 * any of: the customer name (case-insensitive substring), either phone
 * (digits anywhere in the number — a local-form query like "0712" also
 * matches a canonical "+254712…" phone), the offer name, or the amount
 * (the query's digits appear in the KES amount, so "120" finds KES 120
 * and KES 1,200). An empty query matches everything.
 *
 * A masked query (`07123***456`, pasted from an M-Pesa message) only
 * matches when `resolveMasked` is true (the shop's "Resolve Masked
 * Numbers" setting): the phone's visible prefix AND suffix must fit the
 * mask. With resolution off, a masked query matches nothing — the hidden
 * middle digits make a substring match a guess. Note this is a per-order
 * check only: callers resolving a search must first confirm the mask
 * matches exactly one stored phone (see resolveMaskedPhone in
 * ./phones), or an ambiguous mask could match several orders at once.
 */
export function matchesTransactionSearch(
  order: { payingPhone: string; receivingPhone: string; totalKes: number },
  items: { productNameSnapshot: string }[],
  customerName: string | null,
  query: string,
  resolveMasked = false,
): boolean {
  const trimmed = query.trim();
  if (trimmed === "") return true;
  const lower = trimmed.toLowerCase();
  if (customerName && customerName.toLowerCase().includes(lower)) return true;
  if (items.some(item => item.productNameSnapshot.toLowerCase().includes(lower))) return true;
  if (trimmed.includes("*")) {
    if (!resolveMasked) return false;
    const masked = parseMaskedPhone(trimmed);
    if (!masked) return false;
    return [order.payingPhone, order.receivingPhone].some(phone => matchesMaskedPhone(masked, phone));
  }
  const queryDigits = phoneDigits(trimmed);
  if (queryDigits.length > 0) {
    for (const phone of [order.payingPhone, order.receivingPhone]) {
      const digits = phoneDigits(phone);
      if (digits.includes(queryDigits)) return true;
      // Sellers type the local form ("0712…") but phones are stored
      // canonical ("254712…") — retry in country-code form.
      if (queryDigits.startsWith("0") && digits.includes(`254${queryDigits.slice(1)}`)) return true;
    }
    if (String(order.totalKes).includes(queryDigits)) return true;
  }
  return false;
}
