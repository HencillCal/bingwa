import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

function secretMaterial() {
  const secret = process.env.DEVICE_TOKEN_ENCRYPTION_KEY || process.env.MANUS_JWT_SECRET;
  if (secret) return secret;
  if (process.env.NODE_ENV === "production") {
    throw new Error("Device security is not configured on the server.");
  }
  return "bingwa-local-development-device-security";
}

function encryptionKey() {
  return createHash("sha256").update(`bingwa-device-token:${secretMaterial()}`).digest();
}

/** Encrypt a pairing key so it can be shown again only after re-verification. */
export function encryptDeviceToken(token: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(token, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return ["v1", iv.toString("base64url"), tag.toString("base64url"), ciphertext.toString("base64url")].join(".");
}

export function decryptDeviceToken(payload: string): string {
  const [version, ivText, tagText, ciphertextText] = payload.split(".");
  if (version !== "v1" || !ivText || !tagText || !ciphertextText) {
    throw new Error("This pairing key cannot be shown. Generate a new key.");
  }
  try {
    const decipher = createDecipheriv("aes-256-gcm", encryptionKey(), Buffer.from(ivText, "base64url"));
    decipher.setAuthTag(Buffer.from(tagText, "base64url"));
    return Buffer.concat([
      decipher.update(Buffer.from(ciphertextText, "base64url")),
      decipher.final(),
    ]).toString("utf8");
  } catch {
    throw new Error("This pairing key cannot be shown. Generate a new key.");
  }
}

export function hashVerificationCode(userId: number, code: string): string {
  return createHmac("sha256", secretMaterial())
    .update(`bingwa-device-security:${userId}:${code}`)
    .digest("hex");
}

export function verificationCodeMatches(userId: number, code: string, expectedHash: string): boolean {
  const actual = Buffer.from(hashVerificationCode(userId, code), "hex");
  const expected = Buffer.from(expectedHash, "hex");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export function hashPasskeyChallenge(challenge: string): string {
  return createHash("sha256").update(challenge).digest("base64url");
}
