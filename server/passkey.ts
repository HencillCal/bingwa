import { createHash, createPublicKey, timingSafeEqual, verify } from "node:crypto";

export function base64UrlToBuffer(value: string): Buffer {
  return Buffer.from(value, "base64url");
}

function parseClientData(clientDataJSON: string) {
  let parsed: any;
  try {
    parsed = JSON.parse(base64UrlToBuffer(clientDataJSON).toString("utf8"));
  } catch {
    throw new Error("Passkey confirmation could not be verified.");
  }
  return parsed as { type?: string; challenge?: string; origin?: string };
}

export function verifyPasskeyClientData(input: {
  clientDataJSON: string;
  expectedType: "webauthn.create" | "webauthn.get";
  expectedChallenge: string;
  expectedOrigin: string;
}) {
  const clientData = parseClientData(input.clientDataJSON);
  if (
    clientData.type !== input.expectedType ||
    clientData.challenge !== input.expectedChallenge ||
    clientData.origin !== input.expectedOrigin
  ) {
    throw new Error("Passkey confirmation could not be verified.");
  }
}

export function verifyPasskeyAssertion(input: {
  publicKey: string;
  storedSignCount: number;
  clientDataJSON: string;
  authenticatorData: string;
  signature: string;
  expectedChallenge: string;
  expectedOrigin: string;
  expectedRpId: string;
}): { signCount: number } {
  verifyPasskeyClientData({
    clientDataJSON: input.clientDataJSON,
    expectedType: "webauthn.get",
    expectedChallenge: input.expectedChallenge,
    expectedOrigin: input.expectedOrigin,
  });
  const authenticatorData = base64UrlToBuffer(input.authenticatorData);
  if (authenticatorData.length < 37) throw new Error("Passkey confirmation could not be verified.");
  const expectedRpHash = createHash("sha256").update(input.expectedRpId).digest();
  const actualRpHash = authenticatorData.subarray(0, 32);
  if (!timingSafeEqual(actualRpHash, expectedRpHash)) {
    throw new Error("Passkey confirmation could not be verified.");
  }
  const flags = authenticatorData[32];
  const userPresent = (flags & 0x01) !== 0;
  const userVerified = (flags & 0x04) !== 0;
  if (!userPresent || !userVerified) throw new Error("Use your fingerprint, face or device PIN to confirm.");
  const signCount = authenticatorData.readUInt32BE(33);
  if (signCount > 0 && input.storedSignCount > 0 && signCount <= input.storedSignCount) {
    throw new Error("Passkey confirmation could not be verified.");
  }
  const clientDataHash = createHash("sha256").update(base64UrlToBuffer(input.clientDataJSON)).digest();
  const signedData = Buffer.concat([authenticatorData, clientDataHash]);
  let valid = false;
  try {
    const key = createPublicKey({
      key: base64UrlToBuffer(input.publicKey),
      format: "der",
      type: "spki",
    });
    valid = verify("sha256", signedData, { key, dsaEncoding: "der" }, base64UrlToBuffer(input.signature));
  } catch {
    valid = false;
  }
  if (!valid) throw new Error("Passkey confirmation could not be verified.");
  return { signCount };
}

export function validatePasskeyPublicKey(publicKey: string, algorithm: number) {
  if (algorithm !== -7 && algorithm !== -257) throw new Error("This passkey type is not supported.");
  try {
    const key = createPublicKey({ key: base64UrlToBuffer(publicKey), format: "der", type: "spki" });
    if (algorithm === -7 && key.asymmetricKeyType !== "ec") throw new Error("mismatch");
    if (algorithm === -257 && key.asymmetricKeyType !== "rsa") throw new Error("mismatch");
  } catch {
    throw new Error("This passkey could not be saved.");
  }
}
