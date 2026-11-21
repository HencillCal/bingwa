import { describe, expect, it } from "vitest";
import { renderUssdCode, validateUssdCode } from "./ussd";

describe("USSD plan codes", () => {
  it("accepts codes with the customer placeholder", () => {
    expect(validateUssdCode("*180*5*2*pn*7*1#")).toBeNull();
    expect(validateUssdCode("*544*1*pn#")).toBeNull();
  });

  it("rejects malformed codes", () => {
    expect(validateUssdCode("")).not.toBeNull();
    expect(validateUssdCode("180*5#")).not.toBeNull();
    expect(validateUssdCode("*544*1#")).not.toBeNull();
    expect(validateUssdCode("*544*1*pn#extra")).not.toBeNull();
    expect(validateUssdCode("*544*1*px*9#")).not.toBeNull();
    expect(validateUssdCode("*544a*1*pn#")).not.toBeNull();
    expect(validateUssdCode(`*${"1".repeat(70)}#`)).not.toBeNull();
  });

  it("renders the customer number into the placeholder", () => {
    expect(renderUssdCode("*180*5*2*pn*7*1#", "+254712345678")).toBe("*180*5*2*254712345678*7*1#");
    expect(renderUssdCode("*544*1*pn#", "+254798765432")).toBe("*544*1*254798765432#");
  });
});
