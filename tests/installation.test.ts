import assert from "node:assert/strict";
import { test } from "node:test";
import { readInstallationEdit } from "../lib/installation.ts";

test("keeps fields left out, clears empty ones, rejects bad ones", () => {
  assert.deepEqual(readInstallationEdit({ contact_number: " 077 123 4567 ", anydesk_id: "" }), {
    ok: true,
    value: { contact_number: "077 123 4567", anydesk_id: null },
  });
  assert.deepEqual(readInstallationEdit(null), { ok: true, value: {} });
  assert.equal(readInstallationEdit({ nickname: 5 }).ok, false);
  assert.equal(readInstallationEdit({ contact_number: "1".repeat(31) }).ok, false);
});
