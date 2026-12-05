import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { describe, expect, it } from "vitest";
import { decryptDeviceToken, encryptDeviceToken, hashVerificationCode, verificationCodeMatches } from "./deviceSecurity";
import { isExpiredRevokedDevice } from "./db";
import { buildEmailMessage, emailCodesConfigured } from "./mailer";
import { verifyPasskeyAssertion } from "./passkey";

describe("pairing-key security", () => {
  it("encrypts a pairing key for later verified reveal", () => {
    const token = "bwd_example-pairing-key";
    const encrypted = encryptDeviceToken(token);
    expect(encrypted).not.toContain(token);
    expect(decryptDeviceToken(encrypted)).toBe(token);
    expect(() => decryptDeviceToken("v1.bad.bad.bad")).toThrow();
  });

  it("hashes email codes per account", () => {
    const hash = hashVerificationCode(7, "123456");
    expect(hash).not.toContain("123456");
    expect(verificationCodeMatches(7, "123456", hash)).toBe(true);
    expect(verificationCodeMatches(8, "123456", hash)).toBe(false);
    expect(verificationCodeMatches(7, "654321", hash)).toBe(false);
  });

  it("expires revoked phones after 72 hours", () => {
    const now = new Date("2026-12-08T12:00:00Z");
    expect(isExpiredRevokedDevice({ status: "revoked", revokedAt: new Date("2026-12-05T11:59:59Z") }, now)).toBe(true);
    expect(isExpiredRevokedDevice({ status: "revoked", revokedAt: new Date("2026-12-05T12:00:01Z") }, now)).toBe(false);
    expect(isExpiredRevokedDevice({ status: "active", revokedAt: new Date("2026-12-01T00:00:00Z") }, now)).toBe(false);
  });

  it("builds a plain email-code message and reports unconfigured SMTP honestly", () => {
    const previous = process.env.SMTP_HOST;
    delete process.env.SMTP_HOST;
    try {
      expect(emailCodesConfigured()).toBe(false);
    } finally {
      if (previous === undefined) delete process.env.SMTP_HOST;
      else process.env.SMTP_HOST = previous;
    }
    const message = buildEmailMessage(
      { to: "seller@example.com", subject: "Your Bingwa security code", text: "Code 123456\n.hidden" },
      "Bingwa <info@hencill.com>",
    );
    expect(message).toContain("From: Bingwa <info@hencill.com>");
    expect(message).toContain("..hidden");
  });

  it("verifies a real passkey assertion signature, origin, RP and user verification", () => {
    const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
    const publicKeyDer = publicKey.export({ format: "der", type: "spki" }).toString("base64url");
    const challenge = "test-challenge";
    const clientDataJSON = Buffer.from(JSON.stringify({
      type: "webauthn.get",
      challenge,
      origin: "https://bingwa.jinwiiltech.co.uk",
    })).toString("base64url");
    const authenticatorData = Buffer.alloc(37);
    createHash("sha256").update("bingwa.jinwiiltech.co.uk").digest().copy(authenticatorData, 0);
    authenticatorData[32] = 0x05; // user present + user verified
    authenticatorData.writeUInt32BE(4, 33);
    const clientDataHash = createHash("sha256").update(Buffer.from(clientDataJSON, "base64url")).digest();
    const signature = sign("sha256", Buffer.concat([authenticatorData, clientDataHash]), {
      key: privateKey,
      dsaEncoding: "der",
    }).toString("base64url");

    expect(verifyPasskeyAssertion({
      publicKey: publicKeyDer,
      storedSignCount: 3,
      clientDataJSON,
      authenticatorData: authenticatorData.toString("base64url"),
      signature,
      expectedChallenge: challenge,
      expectedOrigin: "https://bingwa.jinwiiltech.co.uk",
      expectedRpId: "bingwa.jinwiiltech.co.uk",
    })).toEqual({ signCount: 4 });

    expect(() => verifyPasskeyAssertion({
      publicKey: publicKeyDer,
      storedSignCount: 3,
      clientDataJSON,
      authenticatorData: authenticatorData.toString("base64url"),
      signature,
      expectedChallenge: "wrong",
      expectedOrigin: "https://bingwa.jinwiiltech.co.uk",
      expectedRpId: "bingwa.jinwiiltech.co.uk",
    })).toThrow();
  });
});
