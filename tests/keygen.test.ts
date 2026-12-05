import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { generateLicenseKey, keyHashPrefix } from "../lib/keygen.ts";

test("generateLicenseKey produces a BAKE-XXXX-XXXX-XXXX-XXXX key", () => {
  const key = generateLicenseKey();
  assert.match(key, /^BAKE-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
});

test("keyHashPrefix returns a 12-char SHA-256 hex prefix without the plaintext key", () => {
  const sample = "BAKE-ABCD-EFGH-JKLM-NPQR";
  const prefix = keyHashPrefix(sample);
  const expected = createHash("sha256").update(sample, "utf-8").digest("hex").slice(0, 12);

  assert.equal(prefix, expected);
  assert.match(prefix, /^[0-9a-f]{12}$/);
  assert.ok(!prefix.includes("BAKE-"));
  assert.notEqual(prefix, keyHashPrefix("BAKE-ABCD-EFGH-JKLM-NPQS"));
});
