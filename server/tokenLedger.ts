// Phase 28 — Token Wallet 2.0 foundation (Bingwa 2.0, Phase 1).
//
// The immutable token ledger. Every token movement is one append-only
// row in `tokenLedgerEntries`, so a token can never be created, spent
// or lost without a record. There is deliberately no update or delete
// code path for this table anywhere in the server.
//
// Ledger arithmetic (enforced here, never trusted from the caller):
// `balanceAfter` is the TOTAL token balance (available + reserved)
// after the entry; `reservedAfter` is the reserved part, so the
// tokens a seller can spend are `balanceAfter - reservedAfter`.
// `tokens` is the signed movement, never 0:
//   CREDIT     +N  tokens enter the wallet (a verified purchase)
//   DEBIT      -N  tokens leave the wallet (a delivery with no
//                  reservation, e.g. a job claimed before Phase 28)
//   RESERVE    +N  N tokens move available -> reserved (a claim)
//   RELEASE    -N  N tokens move reserved -> available (a failed or
//                  unknown execution gives its token back)
//   SETTLEMENT -N  a reserved token is consumed by a delivery
//   ADJUSTMENT ±N  a future admin adjustment (not used in Phase 1)
// A row is only appended from the previous row for the same
// storefront, so `balanceAfter` / `reservedAfter` can never drift
// from the history. `idempotencyKey` is globally unique: a retried
// write replays the original row instead of posting twice (same
// pattern as server/ledger.ts).
//
// Reservations close the claim race found in the Bingwa 2.0 audit:
// with one token left, the first claim holds it and the second claim
// is refused, instead of both executing and one delivery going
// unpaid. The balance row is read with a row lock inside the claim
// transaction, so two concurrent claims for the same shop serialize
// instead of racing on a stale snapshot. Reservations apply only to
// token-funded jobs — a job covered by an active time subscription
// never reserves (its settlement is chargedVia SUBSCRIPTION).

import { desc, eq } from "drizzle-orm";
import type { MySqlDatabase } from "drizzle-orm/mysql-core";
import type { MySql2PreparedQueryHKT, MySql2QueryResultHKT } from "drizzle-orm/mysql2";
import { stkCallbacks, tokenLedgerEntries, tokenReservations, ussdTokenBalances } from "../drizzle/schema";
import { availableTokens } from "@shared/ussdPlans";
import { isDuplicateKeyError } from "./ledger";

/** A drizzle database handle or a transaction: both run the same
 * queries. (The app opens drizzle with no schema, so both the handle
 * and the transaction extend this exact instantiation.) */
export type TokenLedgerStore = MySqlDatabase<MySql2QueryResultHKT, MySql2PreparedQueryHKT, Record<string, unknown>>;

export type TokenLedgerKind = "CREDIT" | "DEBIT" | "RESERVE" | "RELEASE" | "SETTLEMENT" | "ADJUSTMENT";

export type TokenLedgerEntryInput = {
  storefrontId: number;
  kind: TokenLedgerKind;
  /** Signed movement, never 0. See the arithmetic above. */
  tokens: number;
  /** What the movement refers to, e.g. "PURCHASE" or "ATTEMPT". */
  referenceType: string;
  /** The purchase id or attemptKey the movement refers to. */
  referenceId: string;
  actorUserId?: number | null;
  reason?: string | null;
  /** Globally unique: `purchase:<id>`, `reserve:<attemptKey>`, ... */
  idempotencyKey: string;
};

/** How long a reservation holds its token: 10 minutes, the same window
 * the stale-payment sweep uses. The Phase 2 recovery job will enforce
 * it; Phase 1 never releases a reservation on a timer. */
export const TOKEN_RESERVATION_LEASE_MS = 10 * 60 * 1000;

function ledgerAfter(kind: TokenLedgerKind, tokens: number, previous: { balanceAfter: number; reservedAfter: number } | undefined) {
  const prevBalance = previous ? Number(previous.balanceAfter) : 0;
  const prevReserved = previous ? Number(previous.reservedAfter) : 0;
  let balanceAfter = prevBalance;
  let reservedAfter = prevReserved;
  switch (kind) {
    case "CREDIT":
      if (tokens <= 0) throw new Error("A CREDIT ledger entry must add tokens.");
      balanceAfter = prevBalance + tokens;
      break;
    case "DEBIT":
      if (tokens >= 0) throw new Error("A DEBIT ledger entry must remove tokens.");
      balanceAfter = prevBalance + tokens;
      break;
    case "SETTLEMENT":
      if (tokens >= 0) throw new Error("A SETTLEMENT ledger entry must remove tokens.");
      balanceAfter = prevBalance + tokens;
      reservedAfter = prevReserved + tokens;
      break;
    case "RESERVE":
      if (tokens <= 0) throw new Error("A RESERVE ledger entry must hold tokens.");
      reservedAfter = prevReserved + tokens;
      break;
    case "RELEASE":
      if (tokens >= 0) throw new Error("A RELEASE ledger entry must free tokens.");
      reservedAfter = prevReserved + tokens;
      break;
    case "ADJUSTMENT":
      balanceAfter = prevBalance + tokens;
      break;
  }
  if (balanceAfter < 0) throw new Error("Token ledger entry would make the balance negative.");
  if (reservedAfter < 0 || reservedAfter > balanceAfter) throw new Error("Token ledger entry would leave more tokens reserved than the balance holds.");
  return { balanceAfter, reservedAfter };
}

/**
 * Append one ledger row, computing `balanceAfter` / `reservedAfter`
 * from the previous row for the same storefront. Idempotent on
 * `idempotencyKey`: a repeat returns the original row (and throws only
 * when the repeat disagrees with it, which means a caller bug).
 */
export async function appendTokenLedgerEntry(store: TokenLedgerStore, input: TokenLedgerEntryInput) {
  if (!Number.isInteger(input.tokens) || input.tokens === 0) {
    throw new Error("Token ledger entries must move a non-zero whole number of tokens.");
  }
  const existingRows = await store.select().from(tokenLedgerEntries).where(eq(tokenLedgerEntries.idempotencyKey, input.idempotencyKey)).limit(1);
  // The where clause does the filtering in production; the in-code
  // find keeps this correct against the in-memory test doubles, which
  // ignore where clauses.
  const existing = existingRows.find(row => row.idempotencyKey === input.idempotencyKey);
  if (existing) {
    if (existing.kind !== input.kind || Number(existing.tokens) !== input.tokens || Number(existing.storefrontId) !== input.storefrontId || existing.referenceId !== input.referenceId) {
      throw new Error("TOKEN_LEDGER_IDEMPOTENCY_MISMATCH");
    }
    return { entry: existing, replayed: true as const };
  }
  try {
    const previousRows = await store.select().from(tokenLedgerEntries).where(eq(tokenLedgerEntries.storefrontId, input.storefrontId)).orderBy(desc(tokenLedgerEntries.id)).limit(1);
    const previous = previousRows
      .filter(row => Number(row.storefrontId) === input.storefrontId)
      .reduce<typeof previousRows[number] | undefined>((latest, row) => (!latest || Number(row.id) > Number(latest.id) ? row : latest), undefined);
    const after = ledgerAfter(input.kind, input.tokens, previous);
    const inserted = await store.insert(tokenLedgerEntries).values({
      storefrontId: input.storefrontId,
      kind: input.kind,
      tokens: input.tokens,
      balanceAfter: after.balanceAfter,
      reservedAfter: after.reservedAfter,
      referenceType: input.referenceType,
      referenceId: input.referenceId,
      actorUserId: input.actorUserId ?? null,
      reason: input.reason ?? null,
      idempotencyKey: input.idempotencyKey,
    });
    const entry = {
      id: Number(inserted[0].insertId),
      storefrontId: input.storefrontId,
      kind: input.kind,
      tokens: input.tokens,
      balanceAfter: after.balanceAfter,
      reservedAfter: after.reservedAfter,
      referenceType: input.referenceType,
      referenceId: input.referenceId,
      actorUserId: input.actorUserId ?? null,
      reason: input.reason ?? null,
      idempotencyKey: input.idempotencyKey,
    };
    return { entry, replayed: false as const };
  } catch (error) {
    if (!isDuplicateKeyError(error)) throw error;
    const racedRows = await store.select().from(tokenLedgerEntries).where(eq(tokenLedgerEntries.idempotencyKey, input.idempotencyKey)).limit(1);
    const raced = racedRows.find(row => row.idempotencyKey === input.idempotencyKey);
    if (!raced) throw error;
    if (raced.kind !== input.kind || Number(raced.tokens) !== input.tokens || Number(raced.storefrontId) !== input.storefrontId || raced.referenceId !== input.referenceId) {
      throw new Error("TOKEN_LEDGER_IDEMPOTENCY_MISMATCH");
    }
    return { entry: raced, replayed: true as const };
  }
}

export type TokenAvailability = { balance: number; reserved: number; available: number };

/** Stored balance, tokens currently held by reservations, and what is
 * actually spendable. Read from the balance row plus HELD reservations
 * — never from the ledger alone, so a reservation always counts even
 * before any Phase 2 job looks at it. */
export async function getTokenAvailability(store: TokenLedgerStore, storefrontId: number): Promise<TokenAvailability> {
  const [balanceRows, reservationRows] = await Promise.all([
    store.select().from(ussdTokenBalances).where(eq(ussdTokenBalances.storefrontId, storefrontId)).limit(1),
    store.select().from(tokenReservations).where(eq(tokenReservations.storefrontId, storefrontId)),
  ]);
  const balanceRow = balanceRows.find(row => Number(row.storefrontId) === storefrontId);
  const balance = Math.max(0, Number(balanceRow?.balance ?? 0));
  const reserved = reservationRows
    .filter(row => Number(row.storefrontId) === storefrontId && row.status === "HELD")
    .reduce((sum, row) => sum + Math.max(0, Number(row.tokens ?? 0)), 0);
  return { balance, reserved, available: availableTokens(balance, reserved) };
}

export type ReservationResult =
  | { ok: true; reservation: { id: number; storefrontId: number; attemptKey: string; tokens: number; status: string; expiresAt: Date }; replayed: boolean }
  | { ok: false; reason: "INSUFFICIENT_TOKENS"; available: number };

/**
 * Hold one token for a claimed job. Must run inside the claim
 * transaction, so a failed reservation rolls the claim itself back
 * and the attempt stays PENDING. Returns INSUFFICIENT_TOKENS when
 * nothing is spendable — the caller refuses the claim. Idempotent per
 * attemptKey: a repeated call returns the original reservation.
 */
export async function reserveTokensForAttempt(store: TokenLedgerStore, storefrontId: number, attemptKey: string, now = new Date()): Promise<ReservationResult> {
  const existingRows = await store.select().from(tokenReservations).where(eq(tokenReservations.attemptKey, attemptKey)).limit(1);
  const existing = existingRows.find(row => row.attemptKey === attemptKey);
  if (existing) {
    return { ok: true, reservation: existing, replayed: true };
  }
  // Row-lock the balance row so two concurrent claims for the same
  // shop serialize here: the second re-reads the reservation total
  // after the first commits, instead of racing on a stale snapshot.
  await store.select().from(ussdTokenBalances).where(eq(ussdTokenBalances.storefrontId, storefrontId)).limit(1).for("update");
  const availability = await getTokenAvailability(store, storefrontId);
  if (availability.available < 1) {
    return { ok: false, reason: "INSUFFICIENT_TOKENS", available: availability.available };
  }
  const expiresAt = new Date(now.getTime() + TOKEN_RESERVATION_LEASE_MS);
  try {
    const inserted = await store.insert(tokenReservations).values({
      storefrontId,
      attemptKey,
      tokens: 1,
      status: "HELD",
      expiresAt,
    });
    await appendTokenLedgerEntry(store, {
      storefrontId,
      kind: "RESERVE",
      tokens: 1,
      referenceType: "ATTEMPT",
      referenceId: attemptKey,
      idempotencyKey: `reserve:${attemptKey}`,
    });
    return {
      ok: true,
      reservation: { id: Number(inserted[0].insertId), storefrontId, attemptKey, tokens: 1, status: "HELD", expiresAt },
      replayed: false,
    };
  } catch (error) {
    if (!isDuplicateKeyError(error)) throw error;
    const racedRows = await store.select().from(tokenReservations).where(eq(tokenReservations.attemptKey, attemptKey)).limit(1);
    const raced = racedRows.find(row => row.attemptKey === attemptKey);
    if (!raced) throw error;
    return { ok: true, reservation: raced, replayed: true };
  }
}

/**
 * Consume a held reservation when the execution was DELIVERED: the
 * reserved token leaves the wallet. A missing reservation (a job
 * claimed before Phase 28, or covered by a subscription) is not an
 * error — the debit path handles those with a plain DEBIT row.
 */
export async function settleReservation(store: TokenLedgerStore, storefrontId: number, attemptKey: string) {
  const rows = await store.select().from(tokenReservations).where(eq(tokenReservations.attemptKey, attemptKey)).limit(1);
  const reservation = rows.find(row => row.attemptKey === attemptKey);
  if (!reservation) return { settled: false as const, reason: "NO_RESERVATION" as const };
  if (reservation.status === "SETTLED") return { settled: true as const, replayed: true as const };
  if (reservation.status === "RELEASED") return { settled: false as const, reason: "ALREADY_RELEASED" as const };
  // Append first, then flip the status: if the process dies between
  // the two, the next settle call replays the same ledger row (same
  // idempotency key) and completes the flip, instead of leaving a
  // SETTLED reservation with no ledger record.
  await appendTokenLedgerEntry(store, {
    storefrontId,
    kind: "SETTLEMENT",
    tokens: -1,
    referenceType: "ATTEMPT",
    referenceId: attemptKey,
    idempotencyKey: `settle:${attemptKey}`,
  });
  await store.update(tokenReservations).set({ status: "SETTLED" }).where(eq(tokenReservations.id, reservation.id));
  return { settled: true as const, replayed: false as const };
}

/**
 * Give a held token back when the execution FAILED or its outcome is
 * UNKNOWN: the seller is never charged for a delivery that did not
 * happen. A missing reservation is not an error.
 */
export async function releaseReservation(store: TokenLedgerStore, storefrontId: number, attemptKey: string) {
  const rows = await store.select().from(tokenReservations).where(eq(tokenReservations.attemptKey, attemptKey)).limit(1);
  const reservation = rows.find(row => row.attemptKey === attemptKey);
  if (!reservation) return { released: false as const, reason: "NO_RESERVATION" as const };
  if (reservation.status === "RELEASED") return { released: true as const, replayed: true as const };
  if (reservation.status === "SETTLED") return { released: false as const, reason: "ALREADY_SETTLED" as const };
  // Append first, then flip the status (same self-healing order as
  // settleReservation above).
  await appendTokenLedgerEntry(store, {
    storefrontId,
    kind: "RELEASE",
    tokens: -1,
    referenceType: "ATTEMPT",
    referenceId: attemptKey,
    idempotencyKey: `release:${attemptKey}`,
  });
  await store.update(tokenReservations).set({ status: "RELEASED" }).where(eq(tokenReservations.id, reservation.id));
  return { released: true as const, replayed: false as const };
}

export type WalletStatementEntry = {
  id: number;
  kind: TokenLedgerKind;
  tokens: number;
  balanceAfter: number;
  reservedAfter: number;
  availableAfter: number;
  referenceType: string;
  referenceId: string;
  reason: string | null;
  createdAt: Date;
};

/**
 * Read-only wallet statement: the ledger rows newest-first, plus the
 * current balance / reserved / available snapshot. Paginated with
 * limit/offset; `hasMore` tells the client whether another page
 * exists. Nothing here ever writes.
 */
export async function getWalletStatementWithDb(store: TokenLedgerStore, storefrontId: number, opts: { limit?: number; offset?: number } = {}) {
  const limit = Math.min(100, Math.max(1, Math.floor(opts.limit ?? 50)));
  const offset = Math.max(0, Math.floor(opts.offset ?? 0));
  const [rows, availability] = await Promise.all([
    store.select().from(tokenLedgerEntries).where(eq(tokenLedgerEntries.storefrontId, storefrontId)).orderBy(desc(tokenLedgerEntries.id)).limit(limit + 1).offset(offset),
    getTokenAvailability(store, storefrontId),
  ]);
  const mine = rows
    .filter(row => Number(row.storefrontId) === storefrontId)
    .sort((a, b) => Number(b.id) - Number(a.id));
  const page = mine.slice(offset, offset + limit);
  return {
    balance: availability.balance,
    reserved: availability.reserved,
    available: availability.available,
    hasMore: mine.length > offset + limit,
    entries: page.map((row): WalletStatementEntry => ({
      id: Number(row.id),
      kind: row.kind as TokenLedgerKind,
      tokens: Number(row.tokens),
      balanceAfter: Number(row.balanceAfter),
      reservedAfter: Number(row.reservedAfter),
      availableAfter: Number(row.balanceAfter) - Number(row.reservedAfter),
      referenceType: row.referenceType,
      referenceId: row.referenceId,
      reason: row.reason ?? null,
      createdAt: row.createdAt as Date,
    })),
  };
}

/** Best-effort raw STK callback retention (Phase 28). The callback
 * route stores the body before parsing, so a mis-parsed callback can
 * always be re-examined. Never throws: logging must never fail the
 * callback itself. */
export function extractStkCallbackIds(rawBody: unknown): { checkoutRequestId: string | null; merchantRequestId: string | null } {
  const callback = (rawBody as { Body?: { stkCallback?: Record<string, unknown> } } | null)?.Body?.stkCallback;
  if (!callback || typeof callback !== "object") return { checkoutRequestId: null, merchantRequestId: null };
  return {
    checkoutRequestId: typeof callback.CheckoutRequestID === "string" ? callback.CheckoutRequestID : null,
    merchantRequestId: typeof callback.MerchantRequestID === "string" ? callback.MerchantRequestID : null,
  };
}

export async function recordStkCallbackRawWithDb(store: TokenLedgerStore, rawBody: unknown) {
  const ids = extractStkCallbackIds(rawBody);
  await store.insert(stkCallbacks).values({
    checkoutRequestId: ids.checkoutRequestId,
    merchantRequestId: ids.merchantRequestId,
    rawPayload: JSON.stringify(rawBody),
    receivedAt: new Date(),
  });
}
