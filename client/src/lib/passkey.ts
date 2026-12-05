function base64UrlToBuffer(value: string): ArrayBuffer {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "=");
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}

function bufferToBase64Url(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export function passkeysSupported() {
  return typeof window !== "undefined" && "PublicKeyCredential" in window && Boolean(navigator.credentials);
}

export async function createPasskey(options: {
  challenge: string;
  rpId: string;
  userId: string;
  userName: string;
  displayName: string;
  excludeCredentialIds: string[];
}) {
  if (!passkeysSupported()) throw new Error("Passkeys are not supported on this device or browser.");
  const credential = await navigator.credentials.create({
    publicKey: {
      challenge: base64UrlToBuffer(options.challenge),
      rp: { id: options.rpId, name: "Bingwa" },
      user: {
        id: new TextEncoder().encode(options.userId),
        name: options.userName,
        displayName: options.displayName,
      },
      pubKeyCredParams: [
        { type: "public-key", alg: -7 },
        { type: "public-key", alg: -257 },
      ],
      authenticatorSelection: {
        residentKey: "preferred",
        userVerification: "required",
      },
      attestation: "none",
      excludeCredentials: options.excludeCredentialIds.map(id => ({
        type: "public-key" as const,
        id: base64UrlToBuffer(id),
      })),
      timeout: 120_000,
    },
  }) as PublicKeyCredential | null;
  if (!credential) throw new Error("Passkey setup was cancelled.");
  const response = credential.response as AuthenticatorAttestationResponse;
  const publicKey = response.getPublicKey?.();
  const algorithm = response.getPublicKeyAlgorithm?.();
  if (!publicKey || algorithm === undefined) {
    throw new Error("This browser could not provide the passkey public key. Try another browser or device.");
  }
  return {
    credentialId: bufferToBase64Url(credential.rawId),
    publicKey: bufferToBase64Url(publicKey),
    algorithm,
    transports: response.getTransports?.() ?? [],
    challenge: options.challenge,
    clientDataJSON: bufferToBase64Url(response.clientDataJSON),
  };
}

export async function confirmWithPasskey(options: {
  challenge: string;
  rpId: string;
  allowCredentials: Array<{ credentialId: string; transports: string[] }>;
}) {
  if (!passkeysSupported()) throw new Error("Passkeys are not supported on this device or browser.");
  const credential = await navigator.credentials.get({
    publicKey: {
      challenge: base64UrlToBuffer(options.challenge),
      rpId: options.rpId,
      allowCredentials: options.allowCredentials.map(item => ({
        type: "public-key" as const,
        id: base64UrlToBuffer(item.credentialId),
        transports: item.transports as AuthenticatorTransport[],
      })),
      userVerification: "required",
      timeout: 120_000,
    },
  }) as PublicKeyCredential | null;
  if (!credential) throw new Error("Passkey confirmation was cancelled.");
  const response = credential.response as AuthenticatorAssertionResponse;
  return {
    credentialId: bufferToBase64Url(credential.rawId),
    challenge: options.challenge,
    clientDataJSON: bufferToBase64Url(response.clientDataJSON),
    authenticatorData: bufferToBase64Url(response.authenticatorData),
    signature: bufferToBase64Url(response.signature),
  };
}
