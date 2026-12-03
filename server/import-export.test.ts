import { describe, expect, it } from "vitest";
import defaultOffers from "./data/default-offers.json";
import defaultSignatures from "./data/default-signatures.json";
import { exportSellerOffers, exportSellerSignatures, importSellerOffers, importSellerOffersWithDb, importSellerSignatures, insertDefaultCatalog } from "./db";
import {
  exportOfferToExternal,
  parseOfferImport,
  parseSignatureImport,
  planAlternativeLinks,
  resolveActiveOffer,
} from "../shared/offers";

/**
 * Phase 11 — Import/Export Offers + Signatures.
 *
 * These tests cover the pure import/export logic and the real seed files.
 * The database-backed functions (importSellerOffersWithDb and friends) are
 * not exercised here: this environment has no DATABASE_URL, and the repo's
 * existing test fakes only model a handful of tables. They must be verified
 * against a dev database (pnpm db:push, then Insert Default Catalog in the
 * seller UI) before this phase is merged.
 */
describe("Phase 11 seed files", () => {
  it("parses the default offers file: 29 valid, ts3 rejected", () => {
    const result = parseOfferImport(defaultOffers);
    expect(result.offers).toHaveLength(29);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]?.externalKey).toBe("ts3");
    expect(result.errors[0]?.message).toContain("doubled asterisk");
    expect(result.skipped).toBe(0);
  });

  it("warns on the shared USSD code at different prices (b7/b8/b9)", () => {
    const result = parseOfferImport(defaultOffers);
    const duplicateUssd = result.warnings.filter(warning => warning.message.includes("also used by another offer"));
    expect(duplicateUssd.length).toBeGreaterThan(0);
    expect(duplicateUssd.map(warning => warning.externalKey)).toContain("b8");
    expect(duplicateUssd.map(warning => warning.externalKey)).toContain("b9");
  });

  it("parses the default signatures file: 17 valid, none rejected", () => {
    const result = parseSignatureImport(defaultSignatures);
    expect(result.signatures).toHaveLength(17);
    expect(result.errors).toEqual([]);
    expect(result.signatures.map(signature => signature.offerExternalKey)).toEqual(
      ["b1", "b2", "b3", "b4", "b5", "b6", "b7", "b8", "b9", "m1", "m2", "m3", "m4", "ts1", "ts2", "ts3", "ts4"],
    );
  });

  it("round-trips the default offers through export and re-import", () => {
    const parsed = parseOfferImport(defaultOffers);
    const exported = parsed.offers.map(offer => exportOfferToExternal({ ...offer, alternativeExternalKey: offer.alternativeExternalKey }));
    expect(exported).toHaveLength(29);
    const reparsed = parseOfferImport(exported);
    expect(reparsed.errors).toEqual([]);
    expect(reparsed.offers).toEqual(parsed.offers);
  });

  it("plans all 11 alternative links in the default offers file", () => {
    const parsed = parseOfferImport(defaultOffers);
    const keyToOfferId = new Map(parsed.offers.map((offer, index) => [offer.externalKey, index + 1]));
    const { links, warnings } = planAlternativeLinks(parsed.offers, keyToOfferId);
    const linked = links.filter(link => link.alternativeOfferId !== null);
    expect(linked).toHaveLength(11);
    const b1 = parsed.offers.find(offer => offer.externalKey === "b1")!;
    const b1Link = links.find(link => link.offerId === keyToOfferId.get("b1"));
    expect(b1Link?.alternativeOfferId).toBe(keyToOfferId.get(b1.alternativeExternalKey!));
    // b2's alternative is inactive in the file: linked at import, skipped at runtime.
    expect(warnings.some(warning => warning.message.includes("not found"))).toBe(false);
  });
});

describe("Phase 11 schedule-aware fulfilment resolution", () => {
  it("falls back to the Tunukiwa alternative outside the primary window", () => {
    const offers = [
      { id: 1, available: true, alternativeOfferId: 2, schedules: [{ startTime: "23:00", endTime: "19:00" }] },
      { id: 2, available: true, alternativeOfferId: null, schedules: [{ startTime: "19:00", endTime: "23:00" }] },
    ];
    expect(resolveActiveOffer(offers, 1, new Date(2026, 11, 3, 20, 0))?.id).toBe(2);
    expect(resolveActiveOffer(offers, 1, new Date(2026, 11, 3, 2, 0))?.id).toBe(1);
  });
});

describe("Phase 11 server exports", () => {
  it("exposes the import/export functions used by the seller catalogue router", () => {
    expect(typeof importSellerOffers).toBe("function");
    expect(typeof importSellerOffersWithDb).toBe("function");
    expect(typeof importSellerSignatures).toBe("function");
    expect(typeof exportSellerOffers).toBe("function");
    expect(typeof exportSellerSignatures).toBe("function");
    expect(typeof insertDefaultCatalog).toBe("function");
  });
});
