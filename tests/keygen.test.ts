import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import {
  alternateLicenseKeyHash,
  canonicalLicenseKey,
  DEFAULT_LICENSE_EDITION,
  generateLicenseKey,
  hashLicenseKey,
  keyHashPrefix,
  maskLicenseKey,
  normalizeLicenseKey,
  parseLicenseEdition,
  storedKeyRef,
} from "../lib/keygen.ts";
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

test("generateLicenseKey uses KN-XXXX-XXXX-XXXX-XXXX and hashes deterministically", () => {
  const key = generateLicenseKey();
  assert.match(key, /^KN-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);

  const normalized = normalizeLicenseKey(`  ${key.toLowerCase()}  `);
  assert.equal(normalized, key);
  const fullHash = hashLicenseKey(normalized);
  assert.equal(fullHash, createHash("sha256").update(key, "utf-8").digest("hex"));
  assert.equal(keyHashPrefix(key), fullHash.slice(0, 12));
  assert.equal(storedKeyRef(fullHash), `sha256:${fullHash.slice(0, 32)}`);
  assert.match(maskLicenseKey(key), /^KN-\*{4}-\*{4}-\*{4}-[A-HJ-NP-Z2-9]{4}$/);
  assert.equal(maskLicenseKey("bake-abcd-efgh-ijkl-npqr"), "BAKE-****-****-****-NPQR");
  assert.equal(DEFAULT_LICENSE_EDITION, "pro_offline");
  assert.equal(parseLicenseEdition("pro_max"), "pro_max");
  assert.equal(parseLicenseEdition("enterprise"), null);
});

test("keys/generate stores only hash + masked preview, hides 6month for new sales, and audits hashes only", async () => {
  const { POST } = await loadRoute("app/api/keys/generate/route.ts");

  queries.length = 0;
  mockHandler = (sqlText) => {
    if (sqlText.includes("INSERT INTO licenses")) return [{ id: 42 }];
    return [];
  };

  // Rejected legacy 6month for new sales (D7)
  const badRes = await POST(
    await makeRequest("http://localhost/api/keys/generate", {
      method: "POST",
      body: JSON.stringify({ type: "6month" }),
    }),
  );
  assert.equal(badRes.status, 400);

  const res = await POST(
    await makeRequest("http://localhost/api/keys/generate", {
      method: "POST",
      body: JSON.stringify({ type: "1year", edition: "pro_online", customer_name: "Lanka Shop" }),
    }),
  );
  assert.equal(res.status, 200);
  const body = (await res.json()) as { success: boolean; keys: string[]; type: string; edition: string };
  assert.equal(body.success, true);
  assert.equal(body.type, "1year");
  assert.equal(body.edition, "pro_online");
  assert.equal(body.keys.length, 1);

  const plainKey = body.keys[0];
  assert.match(plainKey, /^KN-/);

  const insertQuery = queries.find((q) => q.sql.includes("INSERT INTO licenses"));
  assert.ok(insertQuery);
  assert.equal(insertQuery.values[0], storedKeyRef(hashLicenseKey(plainKey)));
  assert.equal(insertQuery.values[1], hashLicenseKey(plainKey));
  assert.equal(insertQuery.values[2], maskLicenseKey(plainKey));
  assert.equal(insertQuery.values[3], plainKey, "full key kept in key_plain for the Licences page (D36)");
  assert.equal(insertQuery.values[4], "1year");
  assert.equal(insertQuery.values[5], "pro_online");

  const auditQuery = queries.find((q) => q.sql.includes("INSERT INTO admin_audit"));
  assert.ok(auditQuery);
  assert.ok(!JSON.stringify(auditQuery.values).includes(plainKey), "plaintext key must never enter audit log");
});

test("keys/list and keys/deactivate never expose or log plaintext keys", async () => {
  const { GET } = await loadRoute("app/api/keys/list/route.ts");
  const { POST: deactivate } = await loadRoute("app/api/keys/deactivate/route.ts");

  queries.length = 0;
  mockHandler = (sqlText) => {
    if (sqlText.includes("FROM licenses l")) {
      return [
        {
          id: 9,
          key: "BAKE-1111-2222-3333-4444",
          key_preview: null,
          machine_id: null,
          type: "lifetime",
          edition: "pro_offline",
          activated_at: null,
          expires_at: null,
          is_active: true,
          customer_name: "Legacy Shop",
          notes: null,
          created_at: "2026-01-01T00:00:00.000Z",
          installments_paid: 0,
          hostname: null,
          nickname: null,
          last_seen_at: null,
        },
      ];
    }
    return [];
  };

  const listRes = await GET(await makeRequest("http://localhost/api/keys/list", { method: "GET" }));
  assert.equal(listRes.status, 200);
  const listBody = (await listRes.json()) as { licenses: Array<{ id: number; key: string }> };
  assert.equal(listBody.licenses[0].key, "BAKE-****-****-****-4444");

  mockHandler = (sqlText) => {
    if (sqlText.includes("FROM licenses")) {
      return [
        {
          id: 9,
          key: storedKeyRef(hashLicenseKey("BAKE-1111-2222-3333-4444")),
          key_hash: hashLicenseKey("BAKE-1111-2222-3333-4444"),
          key_preview: "BAKE-****-****-****-4444",
          machine_id: null,
          type: "lifetime",
          edition: "pro_offline",
          activated_at: null,
          expires_at: null,
          is_active: true,
          customer_name: "Legacy Shop",
          notes: null,
          created_at: "2026-01-01T00:00:00.000Z",
          installments_paid: 0,
        },
      ];
    }
    return [];
  };

  queries.length = 0;
  const deactRes = await deactivate(
    await makeRequest("http://localhost/api/keys/deactivate", {
      method: "POST",
      body: JSON.stringify({ id: 9 }),
    }),
  );
  assert.equal(deactRes.status, 200);
  const auditQuery = queries.find((q) => q.sql.includes("INSERT INTO admin_audit"));
  assert.ok(auditQuery);
  assert.equal(auditQuery.values[2], "BAKE-****-****-****-4444 (#9)");
});

test("both new KN- hashed keys and legacy BAKE- keys activate and validate", async () => {
  const { POST: activate } = await loadRoute("app/api/activate/route.ts");
  const { POST: validate } = await loadRoute("app/api/validate/route.ts");

  for (const plainKey of ["KN-ABCD-EFGH-JKLM-NPQR", "BAKE-TEST-TEST-TEST-TEST"]) {
    const hash = hashLicenseKey(plainKey);
    const keyRef = storedKeyRef(hash);

    // First activation against hashed DB row
    queries.length = 0;
    mockHandler = (sqlText) => {
      if (sqlText.includes("FROM licenses")) {
        return [
          {
            id: 11,
            key: keyRef,
            key_hash: hash,
            type: "lifetime",
            edition: "pro_online",
            is_active: true,
            machine_id: null,
            expires_at: null,
          },
        ];
      }
      return [];
    };

    const actRes = await activate(
      await makeRequest("http://localhost/api/activate", {
        method: "POST",
        body: JSON.stringify({ key: plainKey.toLowerCase(), machine_id: "m-new" }),
      }),
    );
    assert.equal(actRes.status, 200);
    const actBody = (await actRes.json()) as { success: boolean; type: string };
    assert.equal(actBody.success, true);
    assert.equal(actBody.type, "lifetime");

    const lookupQuery = queries.find((q) => q.sql.includes("FROM licenses"));
    assert.ok(lookupQuery);
    assert.equal(lookupQuery.values[0], hash, "lookup queries full SHA-256 hash");

    const instUpdate = queries.find((q) => q.sql.includes("UPDATE installations"));
    assert.ok(instUpdate);
    assert.equal(instUpdate.values[0], keyRef);
    assert.equal(instUpdate.values[1], hash);

    // Subsequent validation against hashed DB row
    queries.length = 0;
    mockHandler = (sqlText) => {
      if (sqlText.includes("FROM licenses")) {
        return [
          {
            id: 11,
            key: keyRef,
            key_hash: hash,
            type: "lifetime",
            edition: "pro_online",
            is_active: true,
            machine_id: "m-new",
            expires_at: null,
          },
        ];
      }
      if (sqlText.includes("FROM installations")) {
        return [{ is_locked: false, lock_reason: null }];
      }
      return [];
    };

    const valRes = await validate(
      await makeRequest("http://localhost/api/validate", {
        method: "POST",
        body: JSON.stringify({ key: plainKey, machine_id: "m-new" }),
      }),
    );
    assert.equal(valRes.status, 200);
    const valBody = (await valRes.json()) as { valid: boolean; locked: boolean };
    assert.equal(valBody.valid, true);
    assert.equal(valBody.locked, false);
  }
});

test("canonicalLicenseKey and activate/validate accept KN keys chunked in 4-char groups by legacy POS UI", async () => {
  const plainKey = "KN-ABCD-EFGH-JKLM-NPQR";
  const mangledKey = "KNAB-CDEF-GHJK-LMNP-QR";
  const canonicalHash = hashLicenseKey(plainKey);
  const keyRef = storedKeyRef(canonicalHash);

  assert.equal(canonicalLicenseKey(plainKey), plainKey);
  assert.equal(alternateLicenseKeyHash(plainKey), null);
  assert.equal(canonicalLicenseKey(mangledKey), plainKey);
  assert.equal(canonicalLicenseKey("knabcdefghjklmnpqr"), plainKey);
  assert.equal(alternateLicenseKeyHash(mangledKey), canonicalHash);
  assert.equal(canonicalLicenseKey("BAKE1234567890123456"), "BAKE-1234-5678-9012-3456");

  const { POST: activate } = await loadRoute("app/api/activate/route.ts");
  const { POST: validate } = await loadRoute("app/api/validate/route.ts");

  queries.length = 0;
  mockHandler = (sqlText, values) => {
    if (sqlText.includes("FROM licenses")) {
      const matchesCanonical = values[0] === canonicalHash || values[1] === canonicalHash;
      if (!matchesCanonical) return [];
      return [
        {
          id: 77,
          key: keyRef,
          key_hash: canonicalHash,
          type: "lifetime",
          edition: "pro_offline",
          is_active: true,
          machine_id: null,
          expires_at: null,
        },
      ];
    }
    return [];
  };

  const badRes = await activate(
    await makeRequest("http://localhost/api/activate", {
      method: "POST",
      body: JSON.stringify({ key: "KNAB-CDEF-GHJK-LMNP-QQ", machine_id: "m-legacy-ui" }),
    }),
  );
  assert.equal(badRes.status, 404);

  const actRes = await activate(
    await makeRequest("http://localhost/api/activate", {
      method: "POST",
      body: JSON.stringify({ key: mangledKey, machine_id: "m-legacy-ui" }),
    }),
  );
  assert.equal(actRes.status, 200);
  const actBody = (await actRes.json()) as { success: boolean; type: string };
  assert.equal(actBody.success, true);

  const instUpdate = queries.find((q) => q.sql.includes("UPDATE installations"));
  assert.ok(instUpdate);
  assert.equal(instUpdate.values[0], keyRef);
  assert.equal(instUpdate.values[1], canonicalHash);

  mockHandler = (sqlText, values) => {
    if (sqlText.includes("FROM licenses")) {
      const matchesCanonical = values[0] === canonicalHash || values[1] === canonicalHash;
      if (!matchesCanonical) return [];
      return [
        {
          id: 77,
          key: keyRef,
          key_hash: canonicalHash,
          type: "lifetime",
          edition: "pro_offline",
          is_active: true,
          machine_id: "m-legacy-ui",
          expires_at: null,
        },
      ];
    }
    if (sqlText.includes("FROM installations")) {
      return [{ is_locked: false, lock_reason: null }];
    }
    return [];
  };

  const valRes = await validate(
    await makeRequest("http://localhost/api/validate", {
      method: "POST",
      body: JSON.stringify({ key: mangledKey, machine_id: "m-legacy-ui" }),
    }),
  );
  assert.equal(valRes.status, 200);
  const valBody = (await valRes.json()) as { valid: boolean };
  assert.equal(valBody.valid, true);
});
