// WhatsApp number and JIDs (Baileys/Evolution). Pure module.

export type NormalizedNumber = { ok: true; digits: string } | { ok: false; reason: string };

const JID_SUFFIX = /@(?:s\.whatsapp\.net|c\.us|lid|g\.us|broadcast|newsletter)$/i;

/** True for JIDs that are never a one-to-one customer conversation. */
export function isIgnoredJid(jid: string): boolean {
  const value = jid.trim().toLowerCase();
  if (value === "") return true;
  return (
    value.endsWith("@g.us") ||
    value.endsWith("@newsletter") ||
    value.startsWith("status@broadcast") ||
    value.includes("@broadcast") ||
    value === "0@s.whatsapp.net"
  );
}

/** The phone digits of a `@s.whatsapp.net` (or legacy `@c.us`) JID, otherwise null. */
export function phoneFromJid(jid: string): string | null {
  const value = jid.trim().toLowerCase();
  if (!/@(?:s\.whatsapp\.net|c\.us)$/.test(value)) return null;
  const local = value.replace(/@(?:s\.whatsapp\.net|c\.us)$/, "").split(":")[0];
  return /^\d{8,15}$/.test(local) ? local : null;
}

/** Sri Lankan local `07XXXXXXXX` becomes `947XXXXXXXX`; other numbers keep their digits. */
export function normalizeWhatsappNumber(input: string): NormalizedNumber {
  let value = input.trim();
  if (value === "") return { ok: true, digits: "" };
  if (value.includes("@")) {
    const phone = phoneFromJid(value);
    if (phone) return { ok: true, digits: phone };
    value = value.replace(JID_SUFFIX, "");
  }
  let digits = value.replace(/[^\d]/g, "");
  if (digits.startsWith("00")) digits = digits.slice(2);
  if (!/^\d+$/.test(digits)) return { ok: false, reason: "The WhatsApp number has no digits" };
  if (digits.startsWith("0") && digits.length === 10) digits = `94${digits.slice(1)}`;
  if (digits.length < 8 || digits.length > 15) {
    return { ok: false, reason: "The WhatsApp number must have 8 to 15 digits (with country code)" };
  }
  return { ok: true, digits };
}

/** A WA JID for a digits-only phone number. */
export function jidForNumber(digits: string): string {
  return `${digits}@s.whatsapp.net`;
}

/** How a number looks in the admin panel: +94 77 123 4567 for Sri Lankan mobiles. */
export function displayNumber(input: string | null | undefined): string {
  if (!input) return "—";
  const digits = input.replace(/[^\d]/g, "");
  if (digits.length === 11 && digits.startsWith("94")) {
    return `+94 ${digits.slice(2, 4)} ${digits.slice(4, 7)} ${digits.slice(7)}`;
  }
  return `+${digits}`;
}
