// Pure licence token and offline unlock claim builder/signer (L5; D14, D15, D29).
import { randomUUID } from "node:crypto";
import { hashLicenseKey, storedKeyRef } from "../keygen.ts";
import { featuresForEdition, normalizeEdition, normalizePlan } from "./entitlements.ts";
import { scheduleStateAt, type ScheduleEvaluation, type ScheduledCharge } from "./schedule.ts";
import { DEFAULT_LOCKED_CAPABILITIES, signLicenceToken, type LicenceTokenClaims } from "./token.ts";

export const DEFAULT_SIGNING_KID = "kn-2026-01";
export const LICENCE_TOKEN_TTL_SECONDS = 7 * 24 * 60 * 60;
export const OFFLINE_UNLOCK_DEFAULT_DAYS = 7;

export type SigningConfig =
  | { ok: true; kid: string; privateKey: string }
  | { ok: false; reason: string };

export function readSigningConfig(env: Readonly<Record<string, string | undefined>>): SigningConfig {
  const privateKey = env.LICENSE_SIGNING_PRIVATE_KEY?.trim() ?? "";
  if (!privateKey) {
    return { ok: false, reason: "Signing key is not configured (LICENSE_SIGNING_PRIVATE_KEY)" };
  }
  const kid = env.LICENSE_SIGNING_KEY_ID?.trim() || DEFAULT_SIGNING_KID;
  return { ok: true, kid, privateKey };
}

export interface LicencePayloadSummary {
  edition: LicenceTokenClaims["edition"];
  features: string[];
  lockedCapabilities: readonly string[];
  schedule: {
    status: ScheduleEvaluation["status"];
    warning_at: string | null;
    lock_at: string | null;
    grace_days_remaining: number | null;
  };
  effectiveLocked: boolean;
  effectiveLockReason: string | null;
  token: string | null;
}

export function buildLicenceSummary(params: {
  license: {
    id?: number;
    key: string;
    key_hash?: string | null;
    type: unknown;
    edition?: unknown;
  };
  machineId: string;
  plainKey?: string;
  charges: readonly ScheduledCharge[];
  installLocked: boolean;
  installLockReason: string | null;
  now: Date;
  env: Readonly<Record<string, string | undefined>>;
  ttlSeconds?: number;
}): LicencePayloadSummary {
  const { license, machineId, plainKey, charges, installLocked, installLockReason, now, env } = params;
  const edition = normalizeEdition(license.edition);
  const plan = normalizePlan(license.type);
  const features = featuresForEdition(edition);
  const scheduleEval = scheduleStateAt(charges, now);

  const effectiveLocked = installLocked || scheduleEval.status === "locked";
  const effectiveLockReason =
    installLockReason ??
    (scheduleEval.status === "locked" ? "Unpaid charge past 7-day grace period" : null);

  const sub =
    license.key_hash
      ? storedKeyRef(license.key_hash)
      : license.id !== undefined
        ? `lic#${license.id}`
        : plainKey
          ? storedKeyRef(hashLicenseKey(plainKey))
          : license.key;

  const iat = Math.floor(now.getTime() / 1000);
  const ttl = params.ttlSeconds ?? LICENCE_TOKEN_TTL_SECONDS;
  const claims: LicenceTokenClaims = {
    kind: "licence",
    sub,
    machineId,
    edition,
    plan,
    features,
    locked: effectiveLocked,
    lockedCapabilities: [...DEFAULT_LOCKED_CAPABILITIES],
    iat,
    exp: iat + ttl,
    warningAt: scheduleEval.warningAt ? Math.floor(scheduleEval.warningAt.getTime() / 1000) : null,
    lockAt: scheduleEval.lockAt ? Math.floor(scheduleEval.lockAt.getTime() / 1000) : null,
  };

  let token: string | null = null;
  const cfg = readSigningConfig(env);
  if (cfg.ok) {
    const signed = signLicenceToken(claims, { kid: cfg.kid, privateKey: cfg.privateKey });
    if (signed.ok) token = signed.token;
  }

  return {
    edition,
    features,
    lockedCapabilities: [...DEFAULT_LOCKED_CAPABILITIES],
    schedule: {
      status: scheduleEval.status,
      warning_at: scheduleEval.warningAt ? scheduleEval.warningAt.toISOString() : null,
      lock_at: scheduleEval.lockAt ? scheduleEval.lockAt.toISOString() : null,
      grace_days_remaining: scheduleEval.graceDaysRemaining,
    },
    effectiveLocked,
    effectiveLockReason,
    token,
  };
}

export type OfflineUnlockResult =
  | { ok: true; token: string; kid: string; jti: string; expiresAt: string; machineId: string }
  | { ok: false; status: 400 | 503; reason: string };

export function issueOfflineUnlockToken(params: {
  license: { id: number; key: string; key_hash?: string | null; type: unknown; edition?: unknown };
  machineId: string;
  validDays: unknown;
  now: Date;
  env: Readonly<Record<string, string | undefined>>;
}): OfflineUnlockResult {
  const daysRaw = params.validDays === undefined ? OFFLINE_UNLOCK_DEFAULT_DAYS : params.validDays;
  const validDays = typeof daysRaw === "number" ? daysRaw : Number(daysRaw);
  if (!Number.isInteger(validDays) || validDays < 1 || validDays > 30) {
    return { ok: false, status: 400, reason: "validDays must be a whole number from 1 to 30" };
  }

  const cfg = readSigningConfig(params.env);
  if (!cfg.ok) {
    return { ok: false, status: 503, reason: cfg.reason };
  }

  const edition = normalizeEdition(params.license.edition);
  const plan = normalizePlan(params.license.type);
  const iat = Math.floor(params.now.getTime() / 1000);
  const exp = iat + validDays * 24 * 60 * 60;
  const jti = randomUUID();
  const sub = params.license.key_hash ? storedKeyRef(params.license.key_hash) : `lic#${params.license.id}`;

  const signed = signLicenceToken(
    {
      kind: "offline_unlock",
      sub,
      machineId: params.machineId,
      edition,
      plan,
      features: featuresForEdition(edition),
      locked: false,
      lockedCapabilities: [...DEFAULT_LOCKED_CAPABILITIES],
      iat,
      exp,
      jti,
    },
    { kid: cfg.kid, privateKey: cfg.privateKey },
  );

  if (!signed.ok) {
    return { ok: false, status: 503, reason: signed.reason };
  }

  return {
    ok: true,
    token: signed.token,
    kid: cfg.kid,
    jti,
    expiresAt: new Date(exp * 1000).toISOString(),
    machineId: params.machineId,
  };
}
