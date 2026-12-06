// PURE mapping from the old pos-license-server schema to Kodernet One (L7).
//
// The old server stored licence keys in plaintext. Kodernet One stores only a
// SHA-256 hash, a non-secret `sha256:` reference and a masked preview (L2, 5.4),
// so every licence row is rewritten on the way in. Nothing here touches the
// database or the network, so `npm test` runs it with no environment.
import {
  DEFAULT_LICENSE_EDITION,
  hashLicenseKey,
  maskLicenseKey,
  normalizeLicenseKey,
  parseLicenseEdition,
  storedKeyRef,
  type LicenseEdition,
} from "../keygen.ts";

/** Timestamps are copied through untouched: the driver gives Date, fixtures give text. */
export type Timestamp = Date | string | null;

/** `6month` is retired for new sales but still readable on legacy keys (D7, D24). */
export const LEGACY_PLANS = ["lifetime", "1year", "6month"] as const;
export type LegacyPlan = (typeof LEGACY_PLANS)[number];

export const DEFAULT_LEGACY_PLAN: LegacyPlan = "lifetime";

export interface ImportIssue {
  table: string;
  ref: string;
  problem: string;
}

export interface LegacyLicenseRow {
  id: number;
  key: string | null;
  machine_id: string | null;
  type: string | null;
  activated_at: Timestamp;
  expires_at: Timestamp;
  is_active: boolean | null;
  customer_name: string | null;
  notes: string | null;
  created_at: Timestamp;
  installments_paid: number | null;
}

export interface MappedLicense {
  id: number;
  key: string;
  key_hash: string | null;
  key_preview: string;
  machine_id: string | null;
  type: LegacyPlan;
  edition: LicenseEdition;
  activated_at: Timestamp;
  expires_at: Timestamp;
  is_active: boolean;
  customer_name: string | null;
  notes: string | null;
  created_at: Timestamp;
  installments_paid: number;
}

export interface LegacyInstallationRow {
  id: number;
  machine_id: string | null;
  license_key: string | null;
}

export interface MappedInstallationKey {
  license_key: string | null;
  license_key_hash: string | null;
}

/** True for a value already rewritten by L2 or an earlier run of this import. */
export function isStoredKeyRef(key: string): boolean {
  return key.trim().toLowerCase().startsWith("sha256:");
}

/**
 * Reads the payment plan the old server recorded. Anything unrecognised falls
 * back to `lifetime`, which was that server's own column default.
 */
export function normalizeLegacyPlan(type: unknown): { plan: LegacyPlan; recognised: boolean } {
  if (typeof type !== "string") return { plan: DEFAULT_LEGACY_PLAN, recognised: false };
  const cleaned = type.trim().toLowerCase().replace(/[\s_-]+/g, "");
  if (cleaned === "lifetime" || cleaned === "onetime") return { plan: "lifetime", recognised: true };
  if (cleaned === "1year" || cleaned === "oneyear" || cleaned === "annual" || cleaned === "yearly") {
    return { plan: "1year", recognised: true };
  }
  if (cleaned === "6month" || cleaned === "6months" || cleaned === "sixmonth") {
    return { plan: "6month", recognised: true };
  }
  return { plan: DEFAULT_LEGACY_PLAN, recognised: false };
}

/**
 * Finds an edition tag in a licence's notes, for example `edition: pro_max` or
 * `[pro_online]`. Untagged keys default to `pro_offline` (D24).
 */
export function parseEditionTag(notes: unknown): LicenseEdition | null {
  if (typeof notes !== "string" || notes.trim() === "") return null;
  const lower = notes.toLowerCase();
  const labelled = lower.match(/edition\s*[:=]\s*([a-z_]+)/);
  if (labelled) {
    const parsed = parseLicenseEdition(labelled[1]);
    if (parsed) return parsed;
  }
  const bracketed = lower.match(/\[([a-z_]+)\]/);
  if (bracketed) {
    const parsed = parseLicenseEdition(bracketed[1]);
    if (parsed) return parsed;
  }
  return null;
}

export type MapLicenseResult =
  | { ok: true; license: MappedLicense; issues: ImportIssue[] }
  | { ok: false; issues: ImportIssue[] };

/** Rewrites one legacy licence row for Kodernet One, hashing its key (L2). */
export function mapLegacyLicense(row: LegacyLicenseRow): MapLicenseResult {
  const issues: ImportIssue[] = [];
  const ref = `#${row.id}`;
  const rawKey = typeof row.key === "string" ? row.key.trim() : "";

  if (rawKey === "") {
    issues.push({ table: "licenses", ref, problem: "The row has no licence key, so it was skipped." });
    return { ok: false, issues };
  }

  const { plan, recognised } = normalizeLegacyPlan(row.type);
  if (!recognised) {
    issues.push({
      table: "licenses",
      ref,
      problem: `Payment plan ${JSON.stringify(row.type)} is not one of lifetime, 1year or 6month. Stored as ${DEFAULT_LEGACY_PLAN}.`,
    });
  }

  const tagged = parseEditionTag(row.notes);
  const edition = tagged ?? DEFAULT_LICENSE_EDITION;
  if (!tagged) {
    issues.push({
      table: "licenses",
      ref,
      problem: `No edition tag in the notes, so the edition is ${DEFAULT_LICENSE_EDITION} (D24). Change it on the licences page if that is wrong.`,
    });
  }

  // Already rewritten: the stored reference keeps only the first 32 hex
  // characters, so the full hash cannot be rebuilt from it.
  if (isStoredKeyRef(rawKey)) {
    issues.push({
      table: "licenses",
      ref,
      problem:
        "The key was already replaced by a sha256: reference, so its hash cannot be rebuilt. The row was copied, but this licence will not validate until the key is re-issued.",
    });
    return {
      ok: true,
      issues,
      license: {
        id: row.id,
        key: rawKey,
        key_hash: null,
        key_preview: maskLicenseKey(rawKey),
        machine_id: row.machine_id,
        type: plan,
        edition,
        activated_at: row.activated_at,
        expires_at: row.expires_at,
        is_active: row.is_active !== false,
        customer_name: row.customer_name,
        notes: row.notes,
        created_at: row.created_at,
        installments_paid: row.installments_paid ?? 0,
      },
    };
  }

  const normalized = normalizeLicenseKey(rawKey);
  const keyHash = hashLicenseKey(normalized);

  return {
    ok: true,
    issues,
    license: {
      id: row.id,
      key: storedKeyRef(keyHash),
      key_hash: keyHash,
      key_preview: maskLicenseKey(normalized),
      machine_id: row.machine_id,
      type: plan,
      edition,
      activated_at: row.activated_at,
      expires_at: row.expires_at,
      is_active: row.is_active !== false,
      customer_name: row.customer_name,
      notes: row.notes,
      created_at: row.created_at,
      installments_paid: row.installments_paid ?? 0,
    },
  };
}

/** Rewrites the plaintext `installations.license_key` the same way (L2). */
export function mapLegacyInstallationKey(licenseKey: string | null): MappedInstallationKey {
  const raw = typeof licenseKey === "string" ? licenseKey.trim() : "";
  if (raw === "") return { license_key: null, license_key_hash: null };
  if (isStoredKeyRef(raw)) return { license_key: raw, license_key_hash: null };
  const normalized = normalizeLicenseKey(raw);
  const keyHash = hashLicenseKey(normalized);
  return { license_key: storedKeyRef(keyHash), license_key_hash: keyHash };
}

const KEY_FIELD = /^(key|keys|license_key|licence_key|license_keys)$/i;

/**
 * Masks plaintext licence keys inside an old `admin_audit.detail` value.
 * Rows written before F12 recorded whole keys; they must not arrive in a
 * database Kodernet One keeps (5.4, F12).
 */
export function scrubAuditDetail(detail: unknown): { detail: unknown; masked: number } {
  let masked = 0;

  const walk = (value: unknown, maskStrings: boolean): unknown => {
    if (typeof value === "string") {
      if (maskStrings && value.trim() !== "" && !isStoredKeyRef(value)) {
        masked += 1;
        return maskLicenseKey(value);
      }
      return value;
    }
    if (Array.isArray(value)) return value.map((item) => walk(item, maskStrings));
    if (value !== null && typeof value === "object") {
      const out: Record<string, unknown> = {};
      for (const [name, child] of Object.entries(value as Record<string, unknown>)) {
        out[name] = walk(child, maskStrings || KEY_FIELD.test(name));
      }
      return out;
    }
    return value;
  };

  return { detail: walk(detail, false), masked };
}

/** Masks an `admin_audit.target` that holds a plaintext key rather than an id. */
export function scrubAuditTarget(target: string | null): { target: string | null; masked: boolean } {
  if (target === null) return { target: null, masked: false };
  const trimmed = target.trim();
  if (trimmed === "" || isStoredKeyRef(trimmed)) return { target, masked: false };
  // A key is the only kind of target made of grouped blocks of letters and
  // digits, such as BAKE-9TMX-4KQP-7WRJ-2HFD.
  if (/^[A-Za-z0-9]{2,8}(-[A-Za-z0-9]{3,8}){2,}$/.test(trimmed)) {
    return { target: maskLicenseKey(trimmed), masked: true };
  }
  return { target, masked: false };
}

export interface LicensePlan {
  licenses: MappedLicense[];
  issues: ImportIssue[];
  skipped: number;
}

/** Maps every legacy licence row, collecting issues instead of throwing (5.5). */
export function planLicenseImport(rows: readonly LegacyLicenseRow[]): LicensePlan {
  const licenses: MappedLicense[] = [];
  const issues: ImportIssue[] = [];
  let skipped = 0;

  for (const row of rows) {
    const mapped = mapLegacyLicense(row);
    issues.push(...mapped.issues);
    if (mapped.ok) licenses.push(mapped.license);
    else skipped += 1;
  }

  const seen = new Map<string, number>();
  for (const license of licenses) {
    if (license.key_hash === null) continue;
    const first = seen.get(license.key_hash);
    if (first !== undefined) {
      issues.push({
        table: "licenses",
        ref: `#${license.id}`,
        problem: `Its key is the same as licence #${first}. Only one of the two can be stored.`,
      });
    } else {
      seen.set(license.key_hash, license.id);
    }
  }

  return { licenses, issues, skipped };
}
