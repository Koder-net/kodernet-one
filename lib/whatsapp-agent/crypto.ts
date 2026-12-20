// AES-256-GCM for stored AI provider API keys. Pure module using node:crypto.
// The key comes from WHATSAPP_AGENT_SECRET (at least 32 characters), shared
// only by Kodernet One and the WhatsApp worker — never Aluthjob's secrets.
import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from "node:crypto";

const MIN_SECRET_LENGTH = 32;
const VERSION = "v1";
const SALT = "kodernet-whatsapp-agent-v1";

let cached: { secret: string; key: Buffer } | undefined;

function secretValue(): string {
  const secret = process.env.WHATSAPP_AGENT_SECRET?.trim() ?? "";
  if (secret.length < MIN_SECRET_LENGTH) {
    throw new Error(
      `WHATSAPP_AGENT_SECRET must be set to at least ${MIN_SECRET_LENGTH} characters (for example: openssl rand -hex 32)`,
    );
  }
  return secret;
}

/** Whether the encryption secret is configured (for showing setup hints, never the value). */
export function agentSecretConfigured(): boolean {
  return (process.env.WHATSAPP_AGENT_SECRET?.trim().length ?? 0) >= MIN_SECRET_LENGTH;
}

function key(): Buffer {
  const secret = secretValue();
  if (cached?.secret !== secret) cached = { secret, key: scryptSync(secret, SALT, 32) };
  return cached.key;
}

/** For tests: forget the derived key. */
export function resetWhatsappAgentKeyCache(): void {
  cached = undefined;
}

/** AES-256-GCM; the result is `v1:iv:authTag:ciphertext` in base64 parts. */
export function encryptAgentSecret(plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(), iv);
  const encrypted = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return [VERSION, iv.toString("base64"), cipher.getAuthTag().toString("base64"), encrypted.toString("base64")].join(":");
}

export function decryptAgentSecret(stored: string): string {
  const parts = stored.split(":");
  if (parts.length !== 4 || parts[0] !== VERSION) throw new Error("Stored agent secret has an unknown format");
  const [, iv, tag, encrypted] = parts;
  if (!iv || !tag || !encrypted) throw new Error("Stored agent secret has an unknown format");
  const decipher = createDecipheriv("aes-256-gcm", key(), Buffer.from(iv, "base64"));
  decipher.setAuthTag(Buffer.from(tag, "base64"));
  try {
    return Buffer.concat([decipher.update(Buffer.from(encrypted, "base64")), decipher.final()]).toString("utf8");
  } catch {
    throw new Error("Could not decrypt the stored API key; check WHATSAPP_AGENT_SECRET");
  }
}

/** Last four characters only, for showing which key is stored. Never the whole key. */
export function keyHint(plain: string): string {
  const value = plain.trim();
  if (value.length <= 4) return "…";
  return `…${value.slice(-4)}`;
}
