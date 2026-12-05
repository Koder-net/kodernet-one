// Rules for staff accounts. Pure module.

/** Roles from D22 (proposed). */
export const ROLES = ["owner", "admin", "staff"] as const;
export type Role = (typeof ROLES)[number];

/** Who is acting: a staff member, or the holder of ADMIN_SECRET. */
export type Actor = { id: string; role: Role | "break-glass" };

export type NewStaff = { username: string; name: string; role: Role; password: string };

export const MIN_PASSWORD = 12;

export function normalizeUsername(value: unknown): string {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

export function passwordProblem(password: string): string | null {
  if (password.length < MIN_PASSWORD) return `The password needs at least ${MIN_PASSWORD} characters`;
  if (password.length > 200) return "The password is longer than 200 characters";
  return null;
}

export function parseNewStaff(body: unknown): { ok: true; staff: NewStaff } | { ok: false; reason: string } {
  const input = (typeof body === "object" && body !== null ? body : {}) as Record<string, unknown>;
  const username = normalizeUsername(input.username);
  if (!/^[a-z0-9._-]{3,40}$/.test(username)) {
    return { ok: false, reason: "The username needs 3 to 40 letters, digits, dots, hyphens or underscores" };
  }
  const name = typeof input.name === "string" ? input.name.trim() : "";
  if (name === "" || name.length > 100) return { ok: false, reason: "The name needs 1 to 100 characters" };
  const role = ROLES.find((candidate) => candidate === input.role);
  if (!role) return { ok: false, reason: `The role must be one of: ${ROLES.join(", ")}` };
  const password = typeof input.password === "string" ? input.password : "";
  const problem = passwordProblem(password);
  if (problem) return { ok: false, reason: problem };
  return { ok: true, staff: { username, name, role, password } };
}

/**
 * Whether `actor` may create or change an account with the role `target`.
 * Owners and admins manage accounts; only an owner may touch an owner account.
 * Break-glass may do everything. What else each role may do is not decided.
 */
export function mayManage(actor: Actor, target: Role): boolean {
  if (actor.role === "break-glass" || actor.role === "owner") return true;
  return actor.role === "admin" && target !== "owner";
}
