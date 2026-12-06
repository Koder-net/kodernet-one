import assert from "node:assert/strict";
import { test } from "node:test";

import { hashLicenseKey } from "../lib/keygen.ts";
import {
  mapLegacyInstallationKey,
  mapLegacyLicense,
  normalizeLegacyPlan,
  parseEditionTag,
  planLicenseImport,
  scrubAuditDetail,
  scrubAuditTarget,
  type LegacyLicenseRow,
} from "../lib/licensing/legacy-import.ts";

const PLAIN_KEY = "BAKE-9TMX-4KQP-7WRJ-2HFD";

function legacyRow(over: Partial<LegacyLicenseRow> = {}): LegacyLicenseRow {
  return {
    id: 3,
    key: PLAIN_KEY,
    machine_id: "a".repeat(64),
    type: "lifetime",
    activated_at: "2026-07-17T11:00:00.000Z",
    expires_at: null,
    is_active: true,
    customer_name: "Sample Shop",
    notes: null,
    created_at: "2026-07-01T09:00:00.000Z",
    installments_paid: 0,
    ...over,
  };
}

test("a legacy licence keeps its identity but stores only a hash of its key", () => {
  const result = mapLegacyLicense(legacyRow());
  assert.equal(result.ok, true);
  if (!result.ok) return;
  const { license } = result;

  assert.equal(license.id, 3);
  assert.equal(license.key_hash, hashLicenseKey(PLAIN_KEY));
  assert.equal(license.key, `sha256:${hashLicenseKey(PLAIN_KEY).slice(0, 32)}`);
  assert.equal(license.key_preview, "BAKE-****-****-****-2HFD");
  assert.equal(license.machine_id, "a".repeat(64));
  assert.equal(license.customer_name, "Sample Shop");
  assert.equal(license.type, "lifetime");

  // The plaintext key must not survive anywhere on the row (5.4).
  assert.equal(JSON.stringify(license).includes(PLAIN_KEY), false);
});

test("a lowercase or padded key hashes to the same value as the key the POS sends", () => {
  const result = mapLegacyLicense(legacyRow({ key: `  ${PLAIN_KEY.toLowerCase()} ` }));
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.license.key_hash, hashLicenseKey(PLAIN_KEY));
});

test("payment plans are read as lifetime, 1year or 6month, and anything else falls back", () => {
  assert.deepEqual(normalizeLegacyPlan("lifetime"), { plan: "lifetime", recognised: true });
  assert.deepEqual(normalizeLegacyPlan("1year"), { plan: "1year", recognised: true });
  assert.deepEqual(normalizeLegacyPlan("1 Year"), { plan: "1year", recognised: true });
  assert.deepEqual(normalizeLegacyPlan("6month"), { plan: "6month", recognised: true });
  assert.deepEqual(normalizeLegacyPlan("monthly"), { plan: "lifetime", recognised: false });
  assert.deepEqual(normalizeLegacyPlan(null), { plan: "lifetime", recognised: false });

  const odd = mapLegacyLicense(legacyRow({ type: "monthly" }));
  assert.equal(odd.ok, true);
  assert.equal(
    odd.issues.some((i) => i.problem.includes("not one of lifetime")),
    true
  );
});

test("an untagged licence becomes pro_offline and says so, and a tag is honoured", () => {
  const untagged = mapLegacyLicense(legacyRow());
  assert.equal(untagged.ok, true);
  if (!untagged.ok) return;
  assert.equal(untagged.license.edition, "pro_offline");
  assert.equal(
    untagged.issues.some((i) => i.problem.includes("No edition tag")),
    true
  );

  assert.equal(parseEditionTag("edition: pro_max"), "pro_max");
  assert.equal(parseEditionTag("Sold 2026 [pro_online]"), "pro_online");
  assert.equal(parseEditionTag("edition=basic, paid cash"), "basic");
  assert.equal(parseEditionTag("nothing useful here"), null);
  assert.equal(parseEditionTag(null), null);

  const tagged = mapLegacyLicense(legacyRow({ notes: "edition: pro_max" }));
  assert.equal(tagged.ok, true);
  if (!tagged.ok) return;
  assert.equal(tagged.license.edition, "pro_max");
  assert.equal(
    tagged.issues.some((i) => i.problem.includes("No edition tag")),
    false
  );
});

test("missing flags take the old server's defaults", () => {
  const result = mapLegacyLicense(legacyRow({ is_active: null, installments_paid: null }));
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.license.is_active, true);
  assert.equal(result.license.installments_paid, 0);

  const off = mapLegacyLicense(legacyRow({ is_active: false }));
  assert.equal(off.ok, true);
  if (!off.ok) return;
  assert.equal(off.license.is_active, false);
});

test("a row with no key is skipped rather than copied as a licence nobody holds", () => {
  const result = mapLegacyLicense(legacyRow({ key: "   " }));
  assert.equal(result.ok, false);
  assert.equal(result.issues.length, 1);
  assert.equal(result.issues[0].problem.includes("no licence key"), true);
});

test("an already hashed key is copied but flagged, because its hash cannot be rebuilt", () => {
  const ref = `sha256:${hashLicenseKey(PLAIN_KEY).slice(0, 32)}`;
  const result = mapLegacyLicense(legacyRow({ key: ref }));
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.license.key, ref);
  assert.equal(result.license.key_hash, null);
  assert.equal(
    result.issues.some((i) => i.problem.includes("will not validate")),
    true
  );
});

test("two licences sharing one key are reported, since only one can be stored", () => {
  const plan = planLicenseImport([
    legacyRow({ id: 1 }),
    legacyRow({ id: 2 }),
    legacyRow({ id: 4, key: "BAKE-ZZZZ-ZZZZ-ZZZZ-ZZZZ" }),
  ]);
  assert.equal(plan.licenses.length, 3);
  assert.equal(plan.skipped, 0);
  assert.equal(
    plan.issues.some((i) => i.ref === "#2" && i.problem.includes("same as licence #1")),
    true
  );
});

test("a skipped row is counted and leaves the rest of the plan intact", () => {
  const plan = planLicenseImport([legacyRow({ id: 1 }), legacyRow({ id: 2, key: null })]);
  assert.equal(plan.licenses.length, 1);
  assert.equal(plan.skipped, 1);
  assert.equal(plan.licenses[0].id, 1);
});

test("an installation's plaintext licence key is rewritten the same way", () => {
  assert.deepEqual(mapLegacyInstallationKey(PLAIN_KEY), {
    license_key: `sha256:${hashLicenseKey(PLAIN_KEY).slice(0, 32)}`,
    license_key_hash: hashLicenseKey(PLAIN_KEY),
  });
  assert.deepEqual(mapLegacyInstallationKey(null), { license_key: null, license_key_hash: null });
  assert.deepEqual(mapLegacyInstallationKey("  "), { license_key: null, license_key_hash: null });
});

test("old audit rows lose the plaintext keys they recorded before F12", () => {
  const scrubbed = scrubAuditDetail({
    count: 2,
    type: "lifetime",
    keys: [PLAIN_KEY, "BAKE-ZZZZ-ZZZZ-ZZZZ-ZZZZ"],
    note: "generated for Sample Shop",
  });

  assert.equal(scrubbed.masked, 2);
  assert.deepEqual(scrubbed.detail, {
    count: 2,
    type: "lifetime",
    keys: ["BAKE-****-****-****-2HFD", "BAKE-****-****-****-ZZZZ"],
    note: "generated for Sample Shop",
  });

  // A single `key` field, and nested objects, are covered too.
  const nested = scrubAuditDetail({ before: { key: PLAIN_KEY }, after: { machine_id: "abc" } });
  assert.deepEqual(nested.detail, {
    before: { key: "BAKE-****-****-****-2HFD" },
    after: { machine_id: "abc" },
  });

  // Nothing to mask leaves the value, and the count, alone.
  assert.deepEqual(scrubAuditDetail({ action: "login", ok: true }), {
    detail: { action: "login", ok: true },
    masked: 0,
  });
  assert.deepEqual(scrubAuditDetail(null), { detail: null, masked: 0 });
});

test("an audit target that is a bare key is masked, and other targets are left", () => {
  assert.deepEqual(scrubAuditTarget(PLAIN_KEY), {
    target: "BAKE-****-****-****-2HFD",
    masked: true,
  });
  assert.deepEqual(scrubAuditTarget("BAKE-****-****-****-2HFD (#3)"), {
    target: "BAKE-****-****-****-2HFD (#3)",
    masked: false,
  });
  assert.deepEqual(scrubAuditTarget("schema_migrate"), { target: "schema_migrate", masked: false });
  assert.deepEqual(scrubAuditTarget(null), { target: null, masked: false });
});
