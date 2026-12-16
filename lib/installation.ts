// Admin-owned fields on an installation. Pure module.
import { asRecord, type Parsed } from "./input.ts";

const LIMITS = { nickname: 255, contact_number: 30, anydesk_id: 50 } as const;

/** A field left out of the body is `undefined` (keep it); an empty one is `null` (clear it). */
export type InstallationEdit = Partial<Record<keyof typeof LIMITS, string | null>>;

export function readInstallationEdit(body: unknown): Parsed<InstallationEdit> {
  const input = asRecord(body);
  const value: InstallationEdit = {};
  for (const field of Object.keys(LIMITS) as (keyof typeof LIMITS)[]) {
    const raw = input[field];
    if (raw === undefined) continue;
    const text = raw === null ? "" : typeof raw === "string" ? raw.trim() : undefined;
    if (text === undefined || text.length > LIMITS[field]) {
      return { ok: false, reason: `${field} must be text of up to ${LIMITS[field]} characters` };
    }
    value[field] = text || null;
  }
  return { ok: true, value };
}
