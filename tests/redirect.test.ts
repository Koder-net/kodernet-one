import assert from "node:assert/strict";
import { test } from "node:test";
import { safeNextPath } from "../lib/redirect.ts";

test("safeNextPath accepts valid in-app paths, queries, and hashes", () => {
  assert.equal(safeNextPath("/"), "/");
  assert.equal(safeNextPath("/installations"), "/installations");
  assert.equal(safeNextPath("/installations/machine-123"), "/installations/machine-123");
  assert.equal(safeNextPath("/licenses?filter=active#top"), "/licenses?filter=active#top");
  assert.equal(safeNextPath("  /logs  "), "/logs");
});

test("safeNextPath falls back to / for missing or empty values", () => {
  assert.equal(safeNextPath(null), "/");
  assert.equal(safeNextPath(undefined), "/");
  assert.equal(safeNextPath(""), "/");
  assert.equal(safeNextPath("   "), "/");
});

test("safeNextPath rejects external URLs, protocol-relative URLs, and schemes", () => {
  assert.equal(safeNextPath("https://evil.com"), "/");
  assert.equal(safeNextPath("http://evil.com/installations"), "/");
  assert.equal(safeNextPath("HTTPS://evil.com"), "/");
  assert.equal(safeNextPath("//evil.com"), "/");
  assert.equal(safeNextPath("//evil.com/path"), "/");
  assert.equal(safeNextPath("///evil.com"), "/");
  assert.equal(safeNextPath("javascript:alert(1)"), "/");
  assert.equal(safeNextPath("data:text/html,<script>alert(1)</script>"), "/");
  assert.equal(safeNextPath("installations"), "/");
});

test("safeNextPath rejects backslashes, dot-segment double slashes, and control characters", () => {
  assert.equal(safeNextPath("/\\evil.com"), "/");
  assert.equal(safeNextPath("\\\\evil.com"), "/");
  assert.equal(safeNextPath("/foo/..//evil.com"), "/");
  assert.equal(safeNextPath("/installations\r\nLocation: https://evil.com"), "/");
  assert.equal(safeNextPath("\t//evil.com"), "/");
  assert.equal(safeNextPath("/logs\u0000"), "/");
});
