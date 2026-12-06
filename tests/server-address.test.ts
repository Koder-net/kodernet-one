import assert from "node:assert/strict";
import { test } from "node:test";

import { parseServerAddress, serverAddressField } from "../lib/licensing/server-address.ts";

test("a plain https origin is accepted and normalised", () => {
  assert.deepEqual(parseServerAddress("https://one.kodernet.com"), {
    ok: true,
    url: "https://one.kodernet.com",
  });
  assert.deepEqual(parseServerAddress("  https://kodernetone.vercel.app/  "), {
    ok: true,
    url: "https://kodernetone.vercel.app",
  });
});

test("anything that could point the fleet somewhere unsafe is refused", () => {
  for (const [value, expected] of [
    ["http://one.kodernet.com", "Must be https"],
    ["https://user:pw@one.kodernet.com", "username or password"],
    ["https://one.kodernet.com/api", "origin with no path"],
    ["https://one.kodernet.com/?next=x", "query or a fragment"],
    ["https://one.kodernet.com/#x", "query or a fragment"],
    ["one.kodernet.com", "Not a URL"],
    ["", "No address is set"],
  ] as const) {
    const result = parseServerAddress(value);
    assert.equal(result.ok, false, `${value} should be refused`);
    if (!result.ok) {
      assert.equal(
        result.reason.includes(expected),
        true,
        `${value}: expected a reason about ${expected}, got ${result.reason}`
      );
    }
  }
  assert.equal(parseServerAddress(undefined).ok, false);
  assert.equal(parseServerAddress(42).ok, false);
});

test("the response field is absent unless POS_SERVER_URL holds a usable address", () => {
  // Absent keeps the frozen POS responses exactly as the L1 fixtures record them.
  assert.deepEqual(serverAddressField({}), {});
  assert.deepEqual(serverAddressField({ POS_SERVER_URL: "" }), {});
  assert.deepEqual(serverAddressField({ POS_SERVER_URL: "http://nope.example" }), {});
  assert.deepEqual(serverAddressField({ POS_SERVER_URL: "https://one.kodernet.com" }), {
    server_url: "https://one.kodernet.com",
  });
});
