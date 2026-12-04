import { describe, expect, it } from "vitest";
import { formatKenyanPhoneForDisplay, isValidKenyanPhone, matchesCustomerSearch, normalizeKenyanPhoneInput, parseMaskedPhone, phoneDigits, resolveMaskedPhone } from "./phones";

describe("Kenyan phone normalisation (Phase 13)", () => {
  it("normalises 07xx, 2547xx and +2547xx to the canonical +254… form", () => {
    expect(normalizeKenyanPhoneInput("0712345678")).toBe("+254712345678");
    expect(normalizeKenyanPhoneInput("254712345678")).toBe("+254712345678");
    expect(normalizeKenyanPhoneInput("+254712345678")).toBe("+254712345678");
    expect(normalizeKenyanPhoneInput("0712 345 678")).toBe("+254712345678");
    expect(normalizeKenyanPhoneInput("+254 (712) 345-678")).toBe("+254712345678");
    expect(normalizeKenyanPhoneInput("0112345678")).toBe("+254112345678");
  });

  it("rejects non-Kenyan and malformed numbers instead of throwing", () => {
    expect(normalizeKenyanPhoneInput("")).toBeNull();
    expect(normalizeKenyanPhoneInput("0201234567")).toBeNull();
    expect(normalizeKenyanPhoneInput("071234567")).toBeNull();
    expect(normalizeKenyanPhoneInput("07123456789")).toBeNull();
    expect(normalizeKenyanPhoneInput("0712abc678")).toBeNull();
    expect(normalizeKenyanPhoneInput("+447123456789")).toBeNull();
    expect(normalizeKenyanPhoneInput(null)).toBeNull();
    expect(normalizeKenyanPhoneInput(254712345678)).toBeNull();
    expect(isValidKenyanPhone("0712345678")).toBe(true);
    expect(isValidKenyanPhone("0201234567")).toBe(false);
  });

  it("formats the canonical form for display", () => {
    expect(formatKenyanPhoneForDisplay("+254712345678")).toBe("0712 345 678");
    expect(formatKenyanPhoneForDisplay("0712345678")).toBe("0712 345 678");
    expect(formatKenyanPhoneForDisplay("not-a-number")).toBe("not-a-number");
  });

  it("extracts digits for substring matching", () => {
    expect(phoneDigits("+254712345678")).toBe("254712345678");
    expect(phoneDigits("0712 345 678")).toBe("0712345678");
  });
});

describe("customer search matching (Phase 13)", () => {
  const customer = { name: "Wanjiru Kamau", phone: "+254712345678" };

  it("matches by name, case-insensitively", () => {
    expect(matchesCustomerSearch(customer, "wanjiru")).toBe(true);
    expect(matchesCustomerSearch(customer, "KAMAU")).toBe(true);
    expect(matchesCustomerSearch(customer, "otieno")).toBe(false);
  });

  it("matches by any phone fragment, in any input form", () => {
    expect(matchesCustomerSearch(customer, "0712")).toBe(true);
    expect(matchesCustomerSearch(customer, "712345")).toBe(true);
    expect(matchesCustomerSearch(customer, "254712")).toBe(true);
    expect(matchesCustomerSearch(customer, "9999")).toBe(false);
  });

  it("matches a name-less customer by phone only", () => {
    expect(matchesCustomerSearch({ name: null, phone: "+254798765432" }, "987654")).toBe(true);
    expect(matchesCustomerSearch({ name: null, phone: "+254798765432" }, "kamau")).toBe(false);
  });

  it("an empty query matches everything", () => {
    expect(matchesCustomerSearch(customer, "   ")).toBe(true);
  });

  it("a masked query matches nothing when resolution is off", () => {
    expect(matchesCustomerSearch(customer, "07123***456")).toBe(false);
    expect(matchesCustomerSearch(customer, "07123***456", false)).toBe(false);
  });

  it("a masked query matches by visible prefix AND suffix when resolution is on", () => {
    expect(matchesCustomerSearch(customer, "07123***678", true)).toBe(true);
    // Same prefix, wrong suffix: the hidden digits are unknown, so this
    // must not match — a substring match would wrongly say yes.
    expect(matchesCustomerSearch(customer, "07123***999", true)).toBe(false);
    // Wrong prefix, right suffix: also no match.
    expect(matchesCustomerSearch(customer, "07999***456", true)).toBe(false);
    // Country-code form of the same mask also resolves.
    expect(matchesCustomerSearch(customer, "2547***678", true)).toBe(true);
  });
});

describe("masked number parsing and resolution (Phase 18)", () => {
  it("parses the APK's masked forms into visible prefix and suffix", () => {
    expect(parseMaskedPhone("07123***456")).toEqual({ prefixDigits: "2547123", suffixDigits: "456" });
    expect(parseMaskedPhone("2547******123")).toEqual({ prefixDigits: "2547", suffixDigits: "123" });
    expect(parseMaskedPhone("+254712***456")).toEqual({ prefixDigits: "254712", suffixDigits: "456" });
  });

  it("rejects things that are not masked numbers", () => {
    expect(parseMaskedPhone("0712345678")).toBeNull();
    expect(parseMaskedPhone("0712***")).toBeNull();
    expect(parseMaskedPhone("***456")).toBeNull();
    expect(parseMaskedPhone("0712*4")).toBeNull();
    expect(parseMaskedPhone("hello")).toBeNull();
  });

  it("resolves to the single matching customer, never an ambiguous one", () => {
    const candidates = [
      { phone: "+254712345678" },
      { phone: "+254712345999" },
      { phone: "+254798765432" },
      { phone: "+254799995678" },
    ];
    expect(resolveMaskedPhone("07123***678", candidates)).toEqual({ phone: "+254712345678" });
    expect(resolveMaskedPhone("07123***999", candidates)).toEqual({ phone: "+254712345999" });
    expect(resolveMaskedPhone("07987***432", candidates)).toEqual({ phone: "+254798765432" });
    // Both 0712345678 and 0799995678 start with 07 and end with 678, so
    // this mask fits two customers and must stay unresolved.
    expect(resolveMaskedPhone("07***678", candidates)).toBeNull();
    expect(resolveMaskedPhone("07999***111", candidates)).toBeNull();
  });
});
