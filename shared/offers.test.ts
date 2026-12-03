import { describe, expect, it } from "vitest";
import {
  convertApkUssdToRepo,
  convertRepoUssdToApk,
  exportOfferToExternal,
  isScheduleActiveNow,
  parseOfferImport,
  parseSignatureImport,
  parseValueValidity,
  planAlternativeLinks,
  resolveActiveOffer,
  type ExternalOffer,
  type SchedulableOffer,
} from "./offers";

const b1: ExternalOffer = {
  id: "b1",
  name: "1GB - 1Hr",
  type: "data",
  priceKes: 19,
  safPriceKes: 20,
  ussdCode: "*180*5*2*pppp*1*1#",
  isTunukiwa: true,
  alternativeOfferId: "b3",
  schedules: [{ startTime: "23:00", endTime: "19:00" }],
};

const b3: ExternalOffer = {
  id: "b3",
  name: "1GB - 1Hr Tunukiwa",
  type: "data",
  priceKes: 22,
  safPriceKes: 20,
  ussdCode: "*544*12*1*pppp*1*1#",
  isTunukiwa: true,
  schedules: [{ startTime: "23:00", endTime: "19:00" }],
};

const ts3: ExternalOffer = {
  id: "ts3",
  name: "1000SMS - 7Days",
  type: "sms",
  priceKes: 30,
  ussdCode: "**188*8*2*2*pppp*1*2#",
  isTunukiwa: true,
};

describe("USSD placeholder conversion", () => {
  it("converts pppp to pn without doubling asterisks", () => {
    expect(convertApkUssdToRepo("*180*5*2*pppp*1*1#")).toBe("*180*5*2*pn*1*1#");
    expect(convertApkUssdToRepo("*444*11*8*1*1*pppp*00*#*7*1*1#")).toBe("*444*11*8*1*1*pn*00*#*7*1*1#");
    expect(convertApkUssdToRepo("*544*6*8*pppp*00*1*0*1*1#")).toBe("*544*6*8*pn*00*1*0*1*1#");
  });

  it("round-trips pn back to pppp", () => {
    expect(convertRepoUssdToApk("*180*5*2*pn*1*1#")).toBe("*180*5*2*pppp*1*1#");
    expect(convertRepoUssdToApk(convertApkUssdToRepo("*180*5*2*pppp*1*1#"))).toBe("*180*5*2*pppp*1*1#");
  });

  it("derives value and validity from the name", () => {
    expect(parseValueValidity("1GB - 1Hr")).toEqual({ value: "1GB", validity: "1Hr" });
    expect(parseValueValidity("20SMS - 24Hrs")).toEqual({ value: "20SMS", validity: "24Hrs" });
    expect(parseValueValidity("NoSeparator")).toBeNull();
  });
});

describe("parseOfferImport", () => {
  it("parses a valid offer and maps fields to the repo format", () => {
    const result = parseOfferImport([b1, b3]);
    expect(result.errors).toEqual([]);
    expect(result.offers).toHaveLength(2);
    expect(result.offers[0]).toMatchObject({
      externalKey: "b1",
      name: "1GB - 1Hr",
      category: "Data",
      value: "1GB",
      validity: "1Hr",
      priceKes: 19,
      referencePriceKes: 20,
      ussdCode: "*180*5*2*pn*1*1#",
      isTunukiwa: true,
      alternativeExternalKey: "b3",
      available: true,
    });
    expect(result.offers[0]?.schedules).toEqual([{ startTime: "23:00", endTime: "19:00" }]);
  });

  it("rejects ts3 for its doubled leading asterisk", () => {
    const result = parseOfferImport([ts3]);
    expect(result.offers).toHaveLength(0);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]?.message).toContain("doubled asterisk");
    expect(result.errors[0]?.externalKey).toBe("ts3");
  });

  it("rejects prices outside 1-100000 and unknown types", () => {
    const badPrice = parseOfferImport([{ ...b1, id: "x1", priceKes: 0 }]);
    expect(badPrice.offers).toHaveLength(0);
    expect(badPrice.errors[0]?.message).toContain("priceKes");
    const badType = parseOfferImport([{ ...b1, id: "x2", type: "airtime" }]);
    expect(badType.offers).toHaveLength(0);
    expect(badType.errors[0]?.message).toContain("type");
  });

  it("rejects a bad schedule time and a missing value/validity separator", () => {
    const badSchedule = parseOfferImport([{ ...b1, id: "x3", schedules: [{ startTime: "25:00", endTime: "19:00" }] }]);
    expect(badSchedule.offers).toHaveLength(0);
    const badName = parseOfferImport([{ ...b1, id: "x4", name: "JustAName" }]);
    expect(badName.offers).toHaveLength(0);
    expect(badName.errors[0]?.message).toContain("validity");
  });

  it("maps active: false to available: false and missing active to true", () => {
    const result = parseOfferImport([
      { ...b1, id: "a1", active: false },
      { ...b1, id: "a2", name: "1GB - 2Hr", priceKes: 25 },
    ]);
    expect(result.offers[0]?.available).toBe(false);
    expect(result.offers[1]?.available).toBe(true);
  });

  it("skips within-file duplicates and warns on the same USSD at a different price", () => {
    const result = parseOfferImport([
      b1,
      { ...b1, id: "b1-copy" },
      { ...b1, id: "b7", name: "1GB - Till Midnight", priceKes: 55 },
    ]);
    expect(result.offers).toHaveLength(2);
    expect(result.skipped).toBe(1);
    expect(result.warnings.some(w => w.message.includes("Duplicate of an earlier offer"))).toBe(true);
    expect(result.warnings.some(w => w.message.includes("also used by another offer at KES 19"))).toBe(true);
  });

  it("warns when an alternative points at an inactive offer and when the chain is cyclic", () => {
    const inactiveTarget = parseOfferImport([
      { ...b1, alternativeOfferId: "off1" },
      { ...b3, id: "off1", active: false },
    ]);
    expect(inactiveTarget.warnings.some(w => w.message.includes("is inactive"))).toBe(true);

    const cyclic = parseOfferImport([
      { ...b1, alternativeOfferId: "b3" },
      { ...b3, alternativeOfferId: "b1" },
    ]);
    expect(cyclic.warnings.some(w => w.message.includes("cyclic"))).toBe(true);
  });

  it("rejects a non-array file and duplicate ids", () => {
    expect(parseOfferImport({})).toMatchObject({ offers: [], errors: [{ message: "Import file must be a JSON array of offers." }] });
    const dup = parseOfferImport([b1, { ...b1, name: "1GB - 2Hr" }]);
    expect(dup.offers).toHaveLength(1);
    expect(dup.errors[0]?.message).toContain("Duplicate offer id");
  });
});

describe("schedule windows", () => {
  const overnight = [{ startTime: "23:00", endTime: "19:00" }];
  const evening = [{ startTime: "19:00", endTime: "23:00" }];

  it("treats 23:00-19:00 as overnight", () => {
    expect(isScheduleActiveNow(overnight, new Date(2026, 11, 3, 0, 30))).toBe(true);
    expect(isScheduleActiveNow(overnight, new Date(2026, 11, 3, 18, 0))).toBe(true);
    expect(isScheduleActiveNow(overnight, new Date(2026, 11, 3, 20, 0))).toBe(false);
    expect(isScheduleActiveNow(overnight, new Date(2026, 11, 3, 23, 0))).toBe(true);
  });

  it("treats 19:00-23:00 as same-day", () => {
    expect(isScheduleActiveNow(evening, new Date(2026, 11, 3, 20, 0))).toBe(true);
    expect(isScheduleActiveNow(evening, new Date(2026, 11, 3, 12, 0))).toBe(false);
    expect(isScheduleActiveNow(evening, new Date(2026, 11, 3, 23, 0))).toBe(false);
  });

  it("is always active with no schedules", () => {
    expect(isScheduleActiveNow([], new Date(2026, 11, 3, 12, 0))).toBe(true);
  });
});

describe("resolveActiveOffer", () => {
  const offers: SchedulableOffer[] = [
    { id: 1, available: true, alternativeOfferId: 2, schedules: [{ startTime: "23:00", endTime: "19:00" }] },
    { id: 2, available: true, alternativeOfferId: null, schedules: [{ startTime: "19:00", endTime: "23:00" }] },
    { id: 3, available: false, alternativeOfferId: null, schedules: [] },
  ];

  it("returns the offer itself inside its window", () => {
    expect(resolveActiveOffer(offers, 1, new Date(2026, 11, 3, 1, 0))?.id).toBe(1);
  });

  it("falls back to the alternative outside the window", () => {
    expect(resolveActiveOffer(offers, 1, new Date(2026, 11, 3, 20, 0))?.id).toBe(2);
  });

  it("skips inactive alternatives and returns null when the chain is exhausted", () => {
    const withInactiveAlt: SchedulableOffer[] = [
      { id: 1, available: true, alternativeOfferId: 3, schedules: [{ startTime: "23:00", endTime: "19:00" }] },
      ...offers.slice(2),
    ];
    expect(resolveActiveOffer(withInactiveAlt, 1, new Date(2026, 11, 3, 20, 0))).toBeNull();
    expect(resolveActiveOffer(offers, 2, new Date(2026, 11, 3, 12, 0))).toBeNull();
  });

  it("does not loop on a cyclic chain", () => {
    const cyclic: SchedulableOffer[] = [
      { id: 1, available: true, alternativeOfferId: 2, schedules: [{ startTime: "23:00", endTime: "19:00" }] },
      { id: 2, available: true, alternativeOfferId: 1, schedules: [{ startTime: "23:00", endTime: "19:00" }] },
    ];
    expect(resolveActiveOffer(cyclic, 1, new Date(2026, 11, 3, 20, 0))).toBeNull();
  });
});

describe("planAlternativeLinks (import second pass)", () => {
  it("links alternatives by external key and warns on unknown targets", () => {
    const parsed = parseOfferImport([
      b1,
      b3,
      { id: "orphan", name: "2GB - 24Hr Tunukiwa", type: "data", priceKes: 105, ussdCode: "*180*5*2*pppp*5*1#", isTunukiwa: true, alternativeOfferId: "missing" },
    ]);
    const keyToId = new Map([["b1", 10], ["b3", 11], ["orphan", 12]]);
    const { links, warnings } = planAlternativeLinks(parsed.offers, keyToId);
    expect(links.find(l => l.offerId === 10)?.alternativeOfferId).toBe(11);
    expect(links.find(l => l.offerId === 11)?.alternativeOfferId).toBeNull();
    expect(links.find(l => l.offerId === 12)?.alternativeOfferId).toBeNull();
    expect(warnings.some(w => w.message.includes('"missing"'))).toBe(true);
  });

  it("drops links that close a cycle", () => {
    const parsed = parseOfferImport([
      { ...b1, alternativeOfferId: "b3" },
      { ...b3, alternativeOfferId: "b1" },
    ]);
    const keyToId = new Map([["b1", 10], ["b3", 11]]);
    const { links, warnings } = planAlternativeLinks(parsed.offers, keyToId);
    expect(links.every(l => l.alternativeOfferId === null)).toBe(true);
    expect(warnings.some(w => w.message.includes("cyclic"))).toBe(true);
  });
});

describe("export round-trip", () => {
  it("exports back to APK format and re-imports to the same canonical offer", () => {
    const parsed = parseOfferImport([b1, b3]);
    expect(parsed.errors).toEqual([]);
    const exported = parsed.offers.map(offer =>
      exportOfferToExternal({
        ...offer,
        alternativeExternalKey: offer.alternativeExternalKey,
      }),
    );
    expect(exported[0]).toMatchObject({
      id: "b1",
      type: "data",
      priceKes: 19,
      safPriceKes: 20,
      ussdCode: "*180*5*2*pppp*1*1#",
      isTunukiwa: true,
      alternativeOfferId: "b3",
    });
    const reparsed = parseOfferImport(exported);
    expect(reparsed.errors).toEqual([]);
    expect(reparsed.offers).toEqual(parsed.offers);
  });

  it("omits empty optional fields and restores the confirmation SMS slot as a number", () => {
    const parsed = parseOfferImport([
      {
        id: "m1",
        name: "45Mins - 3Hrs",
        type: "minutes",
        priceKes: 21,
        safPriceKes: 20,
        ussdCode: "*444*11*8*1*1*pppp*00*#*7*1*1#",
        isTunukiwa: true,
        confirmationSmsEnabled: true,
        confirmationSmsTemplate: "Confirmed! You have received {bundle}. Thank you for choosing us. ",
        confirmationSmsSimSlot: 2,
      },
    ]);
    const exported = exportOfferToExternal({ ...parsed.offers[0]!, alternativeExternalKey: null });
    expect(exported.confirmationSmsSimSlot).toBe(2);
    expect(exported).not.toHaveProperty("active");
    expect(exported).not.toHaveProperty("alternativeOfferId");
    expect(exported).not.toHaveProperty("schedules");
  });
});

describe("parseSignatureImport", () => {
  const signature = {
    offerId: "b1",
    ussd: "",
    sim: 1,
    approved: true,
    verificationEnabled: true,
    steps: [
      { stepIndex: 0, selectedOption: "5", expectedLabel: "Bingwa Sokoni", fullScreenText: "Welcome\n5:Bingwa Sokoni" },
      { stepIndex: 1, selectedOption: "2", expectedLabel: "Sell Data Bundles", fullScreenText: "2:Sell Data Bundles" },
    ],
  };

  it("parses a valid signature", () => {
    const result = parseSignatureImport([signature]);
    expect(result.errors).toEqual([]);
    expect(result.signatures).toHaveLength(1);
    expect(result.signatures[0]).toMatchObject({ offerExternalKey: "b1", sim: 1, approved: true });
  });

  it("rejects non-sequential step indexes and duplicate signatures for one offer", () => {
    const badSteps = parseSignatureImport([{ ...signature, steps: [{ ...signature.steps[0]!, stepIndex: 1 }] }]);
    expect(badSteps.signatures).toHaveLength(0);
    expect(badSteps.errors[0]?.message).toContain("step 0");
    const dup = parseSignatureImport([signature, signature]);
    expect(dup.signatures).toHaveLength(1);
    expect(dup.skipped).toBe(1);
  });
});
