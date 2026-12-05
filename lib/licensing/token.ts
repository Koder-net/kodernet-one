// Pure Ed25519 licence and offline unlock token signing/verification (L4; D14, D15, D29).
// Uses only node:crypto so npm test runs with zero framework or database dependencies.
import {
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  sign as cryptoSign,
  verify as cryptoVerify,
  type KeyObject,
} from "node:crypto";

export const TOKEN_VERSION = "kn1";

export type TokenKind = "licence" | "offline_unlock";
export type LockedCapability = "export_backup" | "activate" | "offline_unlock" | "recheck";

export const DEFAULT_LOCKED_CAPABILITIES: readonly LockedCapability[] = [
  "export_backup",
  "activate",
  "offline_unlock",
  "recheck",
];

export interface LicenceTokenClaims {
  kind: TokenKind;
  sub: string;
  machineId: string;
  edition: "basic" | "pro_offline" | "pro_online" | "pro_max";
  plan: "lifetime" | "1year" | "6month";
  features: string[];
  locked: boolean;
  lockedCapabilities: LockedCapability[];
  iat: number;
  exp: number;
  warningAt?: number | null;
  lockAt?: number | null;
  jti?: string;
}

export type VerifyFailureReason =
  | "malformed"
  | "unknown_kid"
  | "invalid_signature"
  | "expired"
  | "wrong_machine"
  | "invalid_claims";

export type VerifyTokenResult =
  | { ok: true; kid: string; claims: LicenceTokenClaims }
  | { ok: false; reason: VerifyFailureReason; message: string };

export type SignTokenResult =
  | { ok: true; token: string; signingInput: string; signatureB64Url: string }
  | { ok: false; reason: string };

// RFC 8410 DER prefixes for Ed25519 PKCS#8 private seed (32 bytes) and SPKI public key (32 bytes).
const PKCS8_PREFIX = Buffer.from("302e020100300506032b657004220420", "hex");
const SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex");

const VALID_EDITIONS = new Set(["basic", "pro_offline", "pro_online", "pro_max"]);
const VALID_PLANS = new Set(["lifetime", "1year", "6month"]);
const VALID_CAPS = new Set(["export_backup", "activate", "offline_unlock", "recheck"]);
const B64URL_RE = /^[A-Za-z0-9_-]+$/;

function normalizePem(raw: string): string {
  return raw.replace(/\\n/g, "\n").trim();
}

function decodeKeyBytes(raw: string): Buffer | null {
  const trimmed = raw.trim();
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) return Buffer.from(trimmed, "hex");
  if (B64URL_RE.test(trimmed) || /^[A-Za-z0-9+/]+={0,2}$/.test(trimmed)) {
    const normalized = trimmed.replace(/-/g, "+").replace(/_/g, "/");
    const pad = normalized.length % 4 === 0 ? "" : "=".repeat(4 - (normalized.length % 4));
    const buf = Buffer.from(normalized + pad, "base64");
    if (buf.length === 32) return buf;
  }
  return null;
}

export function parseEd25519PrivateKey(input: string): KeyObject | null {
  const text = normalizePem(input);
  if (!text) return null;
  try {
    if (text.includes("BEGIN PRIVATE KEY")) {
      const key = createPrivateKey({ key: text, format: "pem" });
      return key.asymmetricKeyType === "ed25519" ? key : null;
    }
    const raw = decodeKeyBytes(text);
    if (!raw) return null;
    return createPrivateKey({ key: Buffer.concat([PKCS8_PREFIX, raw]), format: "der", type: "pkcs8" });
  } catch {
    return null;
  }
}

export function parseEd25519PublicKey(input: string): KeyObject | null {
  const text = normalizePem(input);
  if (!text) return null;
  try {
    if (text.includes("BEGIN PUBLIC KEY")) {
      const key = createPublicKey({ key: text, format: "pem" });
      return key.asymmetricKeyType === "ed25519" ? key : null;
    }
    const raw = decodeKeyBytes(text);
    if (!raw) return null;
    return createPublicKey({ key: Buffer.concat([SPKI_PREFIX, raw]), format: "der", type: "spki" });
  } catch {
    return null;
  }
}

export function publicKeyToRawHex(publicKey: KeyObject): string {
  const der = publicKey.export({ format: "der", type: "spki" }) as Buffer;
  return der.subarray(SPKI_PREFIX.length).toString("hex");
}

export function generateEd25519Keypair(): {
  privateKeyPem: string;
  publicKeyPem: string;
  publicKeyRawHex: string;
} {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  return {
    privateKeyPem: String(privateKey.export({ format: "pem", type: "pkcs8" })),
    publicKeyPem: String(publicKey.export({ format: "pem", type: "spki" })),
    publicKeyRawHex: publicKeyToRawHex(publicKey),
  };
}

function encodeBase64Url(bytes: Buffer): string {
  return bytes.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function decodeBase64Url(segment: string): Buffer | null {
  if (!segment || !B64URL_RE.test(segment)) return null;
  const standard = segment.replace(/-/g, "+").replace(/_/g, "/");
  const pad = standard.length % 4 === 0 ? "" : "=".repeat(4 - (standard.length % 4));
  const buf = Buffer.from(standard + pad, "base64");
  return encodeBase64Url(buf) === segment ? buf : null;
}

function validateClaims(raw: unknown): LicenceTokenClaims | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  if (obj.kind !== "licence" && obj.kind !== "offline_unlock") return null;
  if (typeof obj.sub !== "string" || !obj.sub) return null;
  if (typeof obj.machineId !== "string" || !obj.machineId) return null;
  if (typeof obj.edition !== "string" || !VALID_EDITIONS.has(obj.edition)) return null;
  if (typeof obj.plan !== "string" || !VALID_PLANS.has(obj.plan)) return null;
  if (!Array.isArray(obj.features) || !obj.features.every((f) => typeof f === "string")) return null;
  if (typeof obj.locked !== "boolean") return null;
  if (
    !Array.isArray(obj.lockedCapabilities) ||
    !obj.lockedCapabilities.every((c) => typeof c === "string" && VALID_CAPS.has(c))
  ) {
    return null;
  }
  if (!Number.isInteger(obj.iat) || !Number.isInteger(obj.exp)) return null;
  if ((obj.exp as number) <= (obj.iat as number)) return null;
  if (obj.warningAt !== undefined && obj.warningAt !== null && !Number.isInteger(obj.warningAt)) return null;
  if (obj.lockAt !== undefined && obj.lockAt !== null && !Number.isInteger(obj.lockAt)) return null;
  if (obj.jti !== undefined && typeof obj.jti !== "string") return null;

  return {
    kind: obj.kind,
    sub: obj.sub,
    machineId: obj.machineId,
    edition: obj.edition as LicenceTokenClaims["edition"],
    plan: obj.plan as LicenceTokenClaims["plan"],
    features: obj.features as string[],
    locked: obj.locked,
    lockedCapabilities: obj.lockedCapabilities as LockedCapability[],
    iat: obj.iat as number,
    exp: obj.exp as number,
    ...(obj.warningAt !== undefined ? { warningAt: obj.warningAt as number | null } : {}),
    ...(obj.lockAt !== undefined ? { lockAt: obj.lockAt as number | null } : {}),
    ...(obj.jti !== undefined ? { jti: obj.jti } : {}),
  };
}

/**
 * Sign claims into `kn1.<kid>.<payloadB64Url>.<sigB64Url>`.
 * The Ed25519 signature covers the exact UTF-8 bytes of `kn1.<kid>.<payloadB64Url>`.
 */
export function signLicenceToken(
  claims: LicenceTokenClaims,
  options: { kid: string; privateKey: string },
): SignTokenResult {
  const kid = options.kid.trim();
  if (!kid || !/^[A-Za-z0-9_-]{1,32}$/.test(kid)) {
    return { ok: false, reason: "Key id (kid) must be 1-32 URL-safe characters" };
  }
  const checked = validateClaims(claims);
  if (!checked) {
    return { ok: false, reason: "Invalid token claims" };
  }
  const keyObj = parseEd25519PrivateKey(options.privateKey);
  if (!keyObj) {
    return { ok: false, reason: "Invalid Ed25519 private signing key" };
  }

  const payloadB64Url = encodeBase64Url(Buffer.from(JSON.stringify(checked), "utf8"));
  const signingInput = `${TOKEN_VERSION}.${kid}.${payloadB64Url}`;
  const sig = cryptoSign(null, Buffer.from(signingInput, "utf8"), keyObj);
  const signatureB64Url = encodeBase64Url(sig);
  return {
    ok: true,
    token: `${signingInput}.${signatureB64Url}`,
    signingInput,
    signatureB64Url,
  };
}

export function verifyLicenceToken(
  token: string,
  options: {
    publicKeys: Record<string, string>;
    now: Date;
    expectedMachineId?: string;
  },
): VerifyTokenResult {
  if (typeof token !== "string" || !token.trim()) {
    return { ok: false, reason: "malformed", message: "Token is empty" };
  }
  const parts = token.trim().split(".");
  if (parts.length !== 4) {
    return { ok: false, reason: "malformed", message: "Token must have four dot-separated parts" };
  }
  const [version, kid, payloadB64Url, sigB64Url] = parts;
  if (version !== TOKEN_VERSION || !kid) {
    return { ok: false, reason: "malformed", message: "Unsupported token format or version" };
  }

  const rawPub = options.publicKeys[kid];
  if (!rawPub) {
    return { ok: false, reason: "unknown_kid", message: `Unknown signing key id: ${kid}` };
  }
  const pubKey = parseEd25519PublicKey(rawPub);
  if (!pubKey) {
    return { ok: false, reason: "unknown_kid", message: `Invalid public key configured for ${kid}` };
  }

  const payloadBytes = decodeBase64Url(payloadB64Url);
  const sigBytes = decodeBase64Url(sigB64Url);
  if (!payloadBytes || !sigBytes || sigBytes.length !== 64) {
    return { ok: false, reason: "malformed", message: "Invalid base64url payload or signature length" };
  }

  const signingInput = `${version}.${kid}.${payloadB64Url}`;
  const validSig = cryptoVerify(null, Buffer.from(signingInput, "utf8"), pubKey, sigBytes);
  if (!validSig) {
    return { ok: false, reason: "invalid_signature", message: "Token signature verification failed" };
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(payloadBytes.toString("utf8"));
  } catch {
    return { ok: false, reason: "invalid_claims", message: "Payload is not valid JSON" };
  }
  const claims = validateClaims(parsedJson);
  if (!claims) {
    return { ok: false, reason: "invalid_claims", message: "Payload claims failed validation" };
  }

  if (options.expectedMachineId !== undefined && claims.machineId !== options.expectedMachineId) {
    return { ok: false, reason: "wrong_machine", message: "Token is bound to a different machine" };
  }

  const nowSeconds = Math.floor(options.now.getTime() / 1000);
  if (nowSeconds >= claims.exp) {
    return { ok: false, reason: "expired", message: "Token has expired" };
  }

  return { ok: true, kid, claims };
}
