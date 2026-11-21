import "dotenv/config";
import { eq, inArray, like } from "drizzle-orm";
import { dispatchFulfillmentWithDb, getDb } from "../server/db";
import { MockFulfillmentProvider } from "../server/fulfillment";
import { createBillingStore } from "../server/billingStore";
import { BillingService, tokenCreditAccount } from "../server/billing";
import { auditEvents, fulfillmentAttempts, ledgerEntries, ledgerPostings, orderItems, orders, paymentTransactions, sellerBillingAccounts, settlementLines, settlements, storefronts } from "../drizzle/schema";

const marker = `verify-${Date.now()}`;
const db = await getDb();
if (!db) throw new Error("DATABASE_URL missing");

const createdStorefronts: number[] = [];
let failure: string | null = null;
const check = (label: string, condition: boolean, detail: unknown) => {
  console.log(`${condition ? "PASS" : "FAIL"} ${label}: ${JSON.stringify(detail)}`);
  if (!condition) throw new Error(`check failed: ${label}`);
};
const newStorefront = async (label: string) => {
  const inserted = await db.insert(storefronts).values({ slug: `${marker}-${label}`, name: `Billing verify ${label}`, status: "open" });
  const id = Number(inserted[0].insertId);
  createdStorefronts.push(id);
  return id;
};

try {
  // Scenario A: 5% revenue share.
  const shareId = await newStorefront("share");
  const share = new BillingService(createBillingStore(db));
  const shareAccount = await share.getAccount(shareId);
  check("revenue-share default", shareAccount.mode === "REVENUE_SHARE" && shareAccount.creditBalanceKes === 0, shareAccount);

  const shareOrders = [`BG-${marker}-S1`, `BG-${marker}-S2`];
  for (const orderPublicId of shareOrders) {
    const charge = await share.accrueOrderCharge({ orderPublicId, storefrontId: shareId, sellingPriceKes: 110 });
    check(`commission posted for ${orderPublicId}`, charge.charged && charge.kind === "COMMISSION" && charge.amountKes === 5, charge);
  }
  const shareReplay = await share.accrueOrderCharge({ orderPublicId: shareOrders[0], storefrontId: shareId, sellingPriceKes: 110 });
  check("commission replays", shareReplay.replayed === true, shareReplay);

  const shareSummary = await share.summary(shareId);
  check("summary shows both open charges", shareOrders.every(id => shareSummary.openCharges.some(charge => charge.orderPublicId === id)), shareSummary.weekTotals);

  const shareClosed = await share.closeWeek({ storefrontId: shareId });
  check("commission statement due 10", shareClosed.replayed === false && shareClosed.settlement.amountDueKes === 10 && shareClosed.settlement.commissionKes === 10, shareClosed.settlement);
  const shareReopen = await share.closeWeek({ storefrontId: shareId });
  check("statement replay is idempotent", shareReopen.replayed === true && shareReopen.settlement.publicId === shareClosed.settlement.publicId, shareReopen.replayed);

  const blocked = await share.reverseOrderCharge({ orderPublicId: shareOrders[0], actorUserId: 1, reason: "blocked" }).then(() => "posted").catch((error: Error) => error.message);
  check("billed commission cannot be reversed", blocked === "ORDER_CHARGE_ALREADY_SETTLED", blocked);

  const paid = await share.markSettlementPaid({ settlementPublicId: shareClosed.settlement.publicId, paidByUserId: 1 });
  check("statement marked paid", paid.settlement.status === "PAID" && paid.settlement.paidAt instanceof Date, paid.settlement);
  const paidAgain = await share.markSettlementPaid({ settlementPublicId: shareClosed.settlement.publicId, paidByUserId: 1 });
  check("payment replays", paidAgain.replayed === true, paidAgain.replayed);

  const shareStore = createBillingStore(db);
  check("seller receivable cleared after payment", (await shareStore.ledgerBalance(`AR.SELLER.${shareId}`)) === 0, await shareStore.ledgerBalance(`AR.SELLER.${shareId}`));

  // Scenario B: prepaid tokens that go negative and are billed at week close.
  const tokenId = await newStorefront("tokens");
  const tokens = new BillingService(createBillingStore(db));
  await tokens.setMode(tokenId, "TOKENS");
  const topUp = await tokens.recordTokenTopUp({ storefrontId: tokenId, amountKes: 5, reference: `${marker}-TOPUP` });
  check("token top-up posted", topUp.replayed === false, topUp);
  check("top-up replay", (await tokens.recordTokenTopUp({ storefrontId: tokenId, amountKes: 5, reference: `${marker}-TOPUP` })).replayed === true, "replayed");

  const tokenOrders = [`BG-${marker}-T1`, `BG-${marker}-T2`];
  for (const orderPublicId of tokenOrders) {
    await tokens.accrueOrderCharge({ orderPublicId, storefrontId: tokenId, sellingPriceKes: 110 });
  }
  const negative = await tokens.getAccount(tokenId);
  check("token balance can go negative", negative.creditBalanceKes === -5, negative);

  const tokenClosed = await tokens.closeWeek({ storefrontId: tokenId });
  check("negative balance billed on the statement", tokenClosed.settlement.tokenUsageKes === 10 && tokenClosed.settlement.tokenCreditKes === 5 && tokenClosed.settlement.amountDueKes === 5, tokenClosed.settlement);
  check("balance cleared on issue", (await tokens.getAccount(tokenId)).creditBalanceKes === 0, await tokens.getAccount(tokenId));

  const tokenStore = createBillingStore(db);
  const issue = await tokenStore.findPosting("settlement-issue", tokenClosed.settlement.publicId);
  check("settlement-issue posting balances", issue !== null && issue.entries.length === 2, issue?.entries);

  const tokenPaid = await tokens.markSettlementPaid({ settlementPublicId: tokenClosed.settlement.publicId, paidByUserId: 1 });
  check("token statement paid", tokenPaid.settlement.status === "PAID", tokenPaid.settlement.status);
  check("token ledger nets to zero", (await tokenStore.ledgerBalance(tokenCreditAccount(tokenId))) === 0, await tokenStore.ledgerBalance(tokenCreditAccount(tokenId)));

  const statements = await db.select().from(settlements).where(eq(settlements.storefrontId, tokenId));
  const lines = statements.length ? await db.select().from(settlementLines).where(eq(settlementLines.settlementId, statements[0].id)) : [];
  const kinds = lines.map(line => line.kind).sort();
  check("statement stores three lines", statements.length === 1 && kinds.join(",") === "TOKEN_TOPUP,TOKEN_USAGE,TOKEN_USAGE", kinds);

  const audits = await db.select().from(auditEvents).where(eq(auditEvents.targetReference, tokenClosed.settlement.publicId));
  check("payment audit recorded", audits.some(event => event.action === "settlement.paid"), audits.length);

  const mismatches = await tokens.reconcile();
  const own = mismatches.filter(mismatch => createdStorefronts.some(id => mismatch.reference === `storefront:${id}` || mismatch.reference === `AR.SELLER.${id}`) || mismatch.reference === shareClosed.settlement.publicId || mismatch.reference === tokenClosed.settlement.publicId || tokenOrders.concat(shareOrders).some(id => mismatch.reference === id));
  check("reconciliation clean for test tenants", own.length === 0, own);

  // Scenario C: a delivered order accrues commission through the fulfilment hook.
  const dispatchId = await newStorefront("dispatch");
  const dispatch = new BillingService(createBillingStore(db));
  const orderPublicId = `BG-${marker}-D1`;
  const orderRow = await db.insert(orders).values({
    publicId: orderPublicId,
    storefrontId: dispatchId,
    payingPhone: "254712345678",
    receivingPhone: "254798765432",
    totalKes: 110,
    status: "PAID",
    fulfillmentStatus: "NOT_STARTED",
  });
  const orderId = Number(orderRow[0].insertId);
  await db.insert(orderItems).values({
    orderId,
    productNameSnapshot: "Daily 1 GB",
    categorySnapshot: "Data",
    valueSnapshot: "1GB",
    validitySnapshot: "24 hours",
    unitPriceKes: 110,
  });
  await db.insert(paymentTransactions).values({ orderId, state: "SUCCESS", amountKes: 110, providerReference: `VERIFY-${marker}` });

  const dispatched = await dispatchFulfillmentWithDb(db, orderPublicId, `${marker}-attempt-1`, new MockFulfillmentProvider());
  check("dispatch delivered", dispatched.attempt?.status === "DELIVERED", dispatched.attempt?.status);
  await new Promise(resolve => setTimeout(resolve, 200));

  const accrued = await dispatch.summary(dispatchId);
  check("delivery accrued a commission charge", accrued.openCharges.some(charge => charge.orderPublicId === orderPublicId && charge.amountKes === 5), accrued.weekTotals);

  const reused = await dispatchFulfillmentWithDb(db, orderPublicId, `${marker}-attempt-1`, new MockFulfillmentProvider());
  check("dispatch replays without a second charge", reused.reused === true && (await dispatch.summary(dispatchId)).openCharges.length === 1, reused.reused);

  const orderStates = await db.select().from(orders).where(eq(orders.id, orderId));
  check("order marked fulfilled", orderStates[0]?.status !== "PAID", orderStates[0]?.status);

  console.log("all billing checks passed");
} catch (error) {
  failure = error instanceof Error ? error.message : String(error);
  console.error("VERIFY FAILED:", failure, error);
} finally {
  for (const storefrontId of createdStorefronts) {
    const testOrders = await db.select().from(orders).where(eq(orders.storefrontId, storefrontId));
    const orderIds = testOrders.map(order => order.id);
    const postings = await db.select().from(ledgerPostings).where(eq(ledgerPostings.storefrontId, storefrontId));
    const postingIds = postings.map(posting => posting.id);
    const statements = await db.select().from(settlements).where(eq(settlements.storefrontId, storefrontId));
    const statementIds = statements.map(statement => statement.id);
    if (statementIds.length) await db.delete(settlementLines).where(inArray(settlementLines.settlementId, statementIds));
    if (statementIds.length) await db.delete(settlements).where(inArray(settlements.id, statementIds));
    if (postingIds.length) await db.delete(ledgerEntries).where(inArray(ledgerEntries.postingId, postingIds));
    if (postingIds.length) await db.delete(ledgerPostings).where(inArray(ledgerPostings.id, postingIds));
    if (orderIds.length) await db.delete(fulfillmentAttempts).where(inArray(fulfillmentAttempts.orderId, orderIds));
    if (orderIds.length) await db.delete(orderItems).where(inArray(orderItems.orderId, orderIds));
    if (orderIds.length) await db.delete(paymentTransactions).where(inArray(paymentTransactions.orderId, orderIds));
    if (orderIds.length) await db.delete(orders).where(inArray(orders.id, orderIds));
    await db.delete(auditEvents).where(eq(auditEvents.storefrontId, storefrontId));
    await db.delete(sellerBillingAccounts).where(eq(sellerBillingAccounts.storefrontId, storefrontId));
    await db.delete(storefronts).where(eq(storefronts.id, storefrontId));
  }
  const leftovers = await db.select().from(storefronts).where(like(storefronts.slug, `${marker}%`));
  console.log(`cleanup complete: ${leftovers.length === 0 ? "test storefronts removed" : "leftover storefronts remain"}`);
  process.exit(failure ? 1 : 0);
}
