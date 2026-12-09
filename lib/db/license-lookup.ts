// Database helpers for hashed licence lookups and non-secret display/audit labels (L2).
import { sql } from "../db.ts";
import { alternateLicenseKeyHash, hashLicenseKey, maskLicenseKey, normalizeLicenseKey } from "../keygen.ts";

export type LicenseRecord = {
  id: number;
  key: string;
  key_hash: string | null;
  key_preview: string | null;
  machine_id: string | null;
  type: string;
  edition: string;
  activated_at: string | null;
  expires_at: string | null;
  is_active: boolean;
  customer_name: string | null;
  customer_phone: string | null;
  customer_email: string | null;
  notes: string | null;
  created_at: string;
  installments_paid: number;
};

/** Safe label for admin UI — never exposes a plaintext key even on unmigrated rows. */
export function displayKeyForLicense(row: {
  key: string;
  key_preview?: string | null;
}): string {
  if (row.key_preview) return row.key_preview;
  return maskLicenseKey(row.key);
}

/** Safe audit target — uses masked preview + id instead of a plaintext key. */
export function auditTargetForLicense(row: {
  id?: number;
  key: string;
  key_preview?: string | null;
}): string {
  const preview = displayKeyForLicense(row);
  return row.id !== undefined ? `${preview} (#${row.id})` : preview;
}

export async function findLicenseByBody(body: {
  id?: unknown;
  key?: unknown;
}): Promise<{ ok: true; license: LicenseRecord | null } | { ok: false; reason: string }> {
  if (body.id !== undefined) {
    const id = typeof body.id === "number" ? body.id : Number(body.id);
    if (!Number.isInteger(id) || id <= 0) {
      return { ok: false, reason: "id must be a positive integer" };
    }
    const rows = await sql<LicenseRecord>`SELECT * FROM licenses WHERE id = ${id} LIMIT 1`;
    return { ok: true, license: rows[0] ?? null };
  }

  if (typeof body.key === "string" && body.key.trim()) {
    const trimmed = body.key.trim();
    const normalized = normalizeLicenseKey(trimmed);
    const keyHash = hashLicenseKey(normalized);
    const altKeyHash = alternateLicenseKeyHash(normalized);
    const rows = await sql<LicenseRecord>`
      SELECT * FROM licenses
      WHERE key_hash = ${keyHash}
         OR key_hash = ${altKeyHash}
         OR key = ${trimmed}
         OR key = ${normalized}
      LIMIT 1
    `;
    return { ok: true, license: rows[0] ?? null };
  }

  return { ok: false, reason: "id or key is required" };
}
