import assert from "node:assert/strict";
import { test } from "node:test";
import { hashLicenseKey, storedKeyRef } from "../lib/keygen.ts";
import { featuresForEdition, normalizeEdition, normalizePlan } from "../lib/licensing/entitlements.ts";
import { buildLicenceSummary, issueOfflineUnlockToken } from "../lib/licensing/issue.ts";
import { generateEd25519Keypair, verifyLicenceToken } from "../lib/licensing/token.ts";
import { installL2Hooks, loadRoute, makeRequest } from "./l2-harness.mjs";

type RecordedQuery = { sql: string; values: unknown[] };
const queries: RecordedQuery[] = [];
let mockHandler: (sqlText: string, values: unknown[]) => unknown[] = () => [];

installL2Hooks();

(globalThis as { __l2MockSql?: (sqlText: string, values: unknown[]) => unknown[] }).__l2MockSql = (
  sqlText,
  values,
) => {
  queries.push({ sql: sqlText, values });
  return mockHandler(sqlText, values);
};

test("edition entitlements match Basic, Pro Offline, Pro Online, and Pro Max feature progression", () => {
  const basic = featuresForEdition("basic");
  const proOffline = featuresForEdition("pro_offline");
  const proOnline = featuresForEdition("pro_online");
  const proMax = featuresForEdition("pro_max");

  assert.equal(basic.length, 18);
  for (const f of ["billing", "cashier_sessions", "suppliers", "employees", "reports_profit_loss", "settings_system"]) {
    assert.ok(basic.includes(f), f);
  }
  assert.ok(!basic.includes("inventory"));
  assert.ok(!basic.includes("cloud_sync"));

  assert.ok(proOffline.includes("repairs"));
  assert.ok(basic.every((f) => proOffline.includes(f)));
  assert.ok(!proOffline.includes("whatsapp_integrated"));
  assert.ok(!proOffline.includes("cloud_sync"));
  assert.ok(!proOffline.includes("ecom_website"));

  assert.ok(proOnline.includes("cloud_sync"));
  assert.ok(proOnline.includes("whatsapp_integrated"));
  assert.ok(proOnline.includes("whatsapp_documents"));
  assert.ok(!proOnline.includes("ecom_website"));

  assert.ok(proMax.includes("ecom_website"));
  assert.ok(proMax.includes("whatsapp_documents"));
  assert.equal(normalizeEdition("unknown-legacy"), "pro_offline");
  assert.equal(normalizePlan("1year_free"), "1year");
});

test("buildLicenceSummary combines L3 overdue lock with signed Ed25519 token and D14 capabilities", () => {
  const kp = generateEd25519Keypair();
  const env = {
    LICENSE_SIGNING_KEY_ID: "kn-test-1",
    LICENSE_SIGNING_PRIVATE_KEY: kp.privateKeyPem,
  };
  const now = new Date("2026-12-15T10:00:00.000Z");

  const summary = buildLicenceSummary({
    license: {
      id: 7,
      key: "sha256:0123456789abcdef0123456789abcdef",
      key_hash: "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
      type: "1year",
      edition: "pro_online",
    },
    machineId: "machine-7",
    charges: [{ id: "chg-1", dueAt: new Date("2026-12-01T00:00:00.000Z"), paidAt: null }],
    installLocked: false,
    installLockReason: null,
    now,
    env,
  });

  assert.equal(summary.edition, "pro_online");
  assert.equal(summary.schedule.status, "locked");
  assert.equal(summary.effectiveLocked, true);
  assert.ok(summary.lockedCapabilities.includes("export_backup"));
  assert.ok(summary.lockedCapabilities.includes("offline_unlock"));
  assert.ok(summary.token);

  const verified = verifyLicenceToken(summary.token, {
    publicKeys: { "kn-test-1": kp.publicKeyPem },
    now,
    expectedMachineId: "machine-7",
  });
  assert.equal(verified.ok, true);
  if (verified.ok) {
    assert.equal(verified.claims.kind, "licence");
    assert.equal(verified.claims.locked, true);
    assert.equal(verified.claims.edition, "pro_online");
    assert.ok(verified.claims.features.includes("cloud_sync"));
  }
});

test("POST /api/activate and /api/validate return additive entitlements, schedule, and token", async () => {
  const kp = generateEd25519Keypair();
  const prevKey = process.env.LICENSE_SIGNING_PRIVATE_KEY;
  const prevKid = process.env.LICENSE_SIGNING_KEY_ID;
  process.env.LICENSE_SIGNING_PRIVATE_KEY = kp.privateKeyPem;
  process.env.LICENSE_SIGNING_KEY_ID = "kn-l5-test";

  try {
    const { POST: activate } = await loadRoute("app/api/activate/route.ts");
    const { POST: validate } = await loadRoute("app/api/validate/route.ts");

    const plainKey = "KN-2222-3333-4444-5555";
    const keyHash = hashLicenseKey(plainKey);
    const keyRef = storedKeyRef(keyHash);

    queries.length = 0;
    mockHandler = (sqlText) => {
      if (sqlText.includes("FROM licenses")) {
        return [
          {
            id: 21,
            key: keyRef,
            key_hash: keyHash,
            type: "1year",
            edition: "pro_max",
            is_active: true,
            machine_id: null,
            expires_at: null,
          },
        ];
      }
      if (sqlText.includes("FROM license_charges")) return [];
      if (sqlText.includes("FROM installations")) return [{ is_locked: false, lock_reason: null }];
      return [];
    };

    const actRes = await activate(
      await makeRequest("http://localhost/api/activate", {
        method: "POST",
        body: JSON.stringify({ key: plainKey, machine_id: "m-21" }),
      }),
    );
    assert.equal(actRes.status, 200);
    const actBody = (await actRes.json()) as {
      success: boolean;
      type: string;
      edition: string;
      features: string[];
      token: string | null;
      schedule: { status: string };
    };
    assert.equal(actBody.success, true);
    assert.equal(actBody.type, "1year");
    assert.equal(actBody.edition, "pro_max");
    assert.ok(actBody.features.includes("ecom_website"));
    assert.equal(actBody.schedule.status, "ok");
    assert.ok(actBody.token);

    const verifiedAct = verifyLicenceToken(actBody.token, {
      publicKeys: { "kn-l5-test": kp.publicKeyRawHex },
      now: new Date(),
      expectedMachineId: "m-21",
    });
    assert.equal(verifiedAct.ok, true);

    // Validate with overdue unpaid charge forces locked state additively
    queries.length = 0;
    mockHandler = (sqlText) => {
      if (sqlText.includes("FROM licenses")) {
        return [
          {
            id: 21,
            key: keyRef,
            key_hash: keyHash,
            type: "1year",
            edition: "pro_max",
            is_active: true,
            machine_id: "m-21",
            expires_at: "2099-01-01T00:00:00.000Z",
          },
        ];
      }
      if (sqlText.includes("FROM license_charges")) {
        return [{ id: "chg-overdue", due_at: "2020-01-01T00:00:00.000Z", paid_at: null }];
      }
      if (sqlText.includes("FROM installations")) return [{ is_locked: false, lock_reason: null }];
      return [];
    };

    const valRes = await validate(
      await makeRequest("http://localhost/api/validate", {
        method: "POST",
        body: JSON.stringify({ key: plainKey, machine_id: "m-21" }),
      }),
    );
    assert.equal(valRes.status, 200);
    const valBody = (await valRes.json()) as {
      valid: boolean;
      locked: boolean;
      schedule: { status: string };
      locked_capabilities: string[];
      token: string | null;
    };
    assert.equal(valBody.valid, true);
    assert.equal(valBody.locked, true);
    assert.equal(valBody.schedule.status, "locked");
    assert.ok(valBody.locked_capabilities.includes("export_backup"));
    assert.ok(valBody.token);
  } finally {
    if (prevKey === undefined) delete process.env.LICENSE_SIGNING_PRIVATE_KEY;
    else process.env.LICENSE_SIGNING_PRIVATE_KEY = prevKey;
    if (prevKid === undefined) delete process.env.LICENSE_SIGNING_KEY_ID;
    else process.env.LICENSE_SIGNING_KEY_ID = prevKid;
  }
});

test("offline unlock endpoint issues machine-bound unlock token and never writes token to audit log", async () => {
  const kp = generateEd25519Keypair();
  const prevKey = process.env.LICENSE_SIGNING_PRIVATE_KEY;
  const prevKid = process.env.LICENSE_SIGNING_KEY_ID;
  process.env.LICENSE_SIGNING_PRIVATE_KEY = kp.privateKeyPem;
  process.env.LICENSE_SIGNING_KEY_ID = "kn-unlock-1";

  try {
    const missingKey = issueOfflineUnlockToken({
      license: { id: 5, key: "sha256:abc", type: "1year", edition: "pro_online" },
      machineId: "m-5",
      validDays: 7,
      now: new Date(),
      env: {},
    });
    assert.equal(missingKey.ok, false);
    if (!missingKey.ok) assert.equal(missingKey.status, 503);

    const { POST } = await loadRoute("app/api/admin/licenses/[id]/offline-unlock/route.ts");
    queries.length = 0;
    mockHandler = (sqlText) => {
      if (sqlText.includes("FROM licenses")) {
        return [
          {
            id: 5,
            key: "sha256:abcdef0123456789",
            key_hash: "abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789",
            key_preview: "KN-****-****-****-5555",
            machine_id: "m-5",
            type: "1year",
            edition: "pro_online",
            is_active: true,
          },
        ];
      }
      return [];
    };

    const res = await POST(
      await makeRequest("http://localhost/api/admin/licenses/5/offline-unlock", {
        method: "POST",
        body: JSON.stringify({ validDays: 7 }),
      }),
      { params: Promise.resolve({ id: "5" }) },
    );
    assert.equal(res.status, 200);
    const body = (await res.json()) as { success: boolean; token: string; machine_id: string };
    assert.equal(body.success, true);
    assert.equal(body.machine_id, "m-5");

    const verified = verifyLicenceToken(body.token, {
      publicKeys: { "kn-unlock-1": kp.publicKeyPem },
      now: new Date(),
      expectedMachineId: "m-5",
    });
    assert.equal(verified.ok, true);
    if (verified.ok) {
      assert.equal(verified.claims.kind, "offline_unlock");
      assert.equal(verified.claims.locked, false);
    }

    const auditQuery = queries.find((q) => q.sql.includes("INSERT INTO admin_audit"));
    assert.ok(auditQuery);
    assert.ok(!JSON.stringify(auditQuery.values).includes(body.token), "token must not enter admin_audit");
  } finally {
    if (prevKey === undefined) delete process.env.LICENSE_SIGNING_PRIVATE_KEY;
    else process.env.LICENSE_SIGNING_PRIVATE_KEY = prevKey;
    if (prevKid === undefined) delete process.env.LICENSE_SIGNING_KEY_ID;
    else process.env.LICENSE_SIGNING_KEY_ID = prevKid;
  }
});
