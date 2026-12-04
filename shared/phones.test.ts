import { describe, expect, it } from "vitest";
import { formatKenyanPhoneForDisplay, isValidKenyanPhone, matchesCustomerSearch, normalizeKenyanPhoneInput, phoneDigits } from "./phones";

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
});
