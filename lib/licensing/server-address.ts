// PURE: the address Kodernet One tells POS installations to use from now on (D33).
//
// Desktop builds ship with a compiled-in address. Rather than needing a new
// build when Kodernet One moves to one.kodernet.com, the server hands its own
// address back on /api/validate and /api/heartbeat and the POS stores it.
//
// Every POS in the fleet follows this value, so it is checked hard: HTTPS only,
// no credentials, no path, and it is only sent when POS_SERVER_URL is set.
export type ServerAddress = { ok: true; url: string } | { ok: false; reason: string };

export function parseServerAddress(value: unknown): ServerAddress {
  if (typeof value !== "string" || value.trim() === "") {
    return { ok: false, reason: "No address is set" };
  }
  const trimmed = value.trim();

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, reason: "Not a URL" };
  }

  if (parsed.protocol !== "https:") {
    return { ok: false, reason: "Must be https, so a POS cannot be moved onto a plain-text host" };
  }
  if (parsed.username !== "" || parsed.password !== "") {
    return { ok: false, reason: "Must not carry a username or password" };
  }
  if (parsed.pathname !== "/" && parsed.pathname !== "") {
    return { ok: false, reason: "Must be an origin with no path, for example https://one.kodernet.com" };
  }
  if (parsed.search !== "" || parsed.hash !== "") {
    return { ok: false, reason: "Must not carry a query or a fragment" };
  }

  return { ok: true, url: parsed.origin };
}

/**
 * The `server_url` field to merge into a POS response, or nothing at all.
 *
 * Leaving `POS_SERVER_URL` unset means the field is absent, which is what keeps
 * the frozen POS responses byte-for-byte as they were (5.3, L1).
 */
export function serverAddressField(
  env: Readonly<Record<string, string | undefined>>
): { server_url: string } | Record<string, never> {
  const parsed = parseServerAddress(env.POS_SERVER_URL);
  return parsed.ok ? { server_url: parsed.url } : {};
}
