import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const text = readFileSync(new URL("../.env.example", import.meta.url), "utf8");
const assignments = text
  .split(/\r?\n/)
  .filter((line) => line.trim() !== "" && !line.startsWith("#"));

test(".env.example lists every variable from AGENTS.md Section 3, with no values", () => {
  // An exact match also fails if anyone fills a value in.
  assert.deepEqual(assignments, [
    "DATABASE_URL=",
    "DATABASE_CA_CERT=",
    "ADMIN_SECRET=",
    "GOOGLE_SHEETS_SPREADSHEET_ID=",
    "GOOGLE_SERVICE_ACCOUNT_JSON=",
  ]);
});
