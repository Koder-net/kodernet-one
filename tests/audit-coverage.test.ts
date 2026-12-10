// F10: every admin route that changes something records it.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";

const api = new URL("../app/api/", import.meta.url);
const routes = readdirSync(api, { recursive: true, encoding: "utf8" })
  .map((name) => name.replaceAll("\\", "/"))
  .filter((name) => name.endsWith("route.ts"));

// The POS endpoints are not admin actions. Signing out changes no data. The
// mobile heartbeat is the same kind of client call: the phone has no staff
// actor, and it writes telemetry only (F34).
const NOT_ADMIN_CHANGES = [
  "mobile/heartbeat/route.ts",
  "activate/route.ts",
  "commands/ack/route.ts",
  "heartbeat/route.ts",
  "logs/route.ts",
  "register/route.ts",
  "validate/route.ts",
  "admin/logout/route.ts",
];

test("each handler that changes data records it with the actor", () => {
  let checked = 0;
  for (const route of routes) {
    if (NOT_ADMIN_CHANGES.includes(route)) continue;
    const source = readFileSync(new URL(route, api), "utf8");
    for (const handler of source.split(/(?=^export async function )/m)) {
      const method = /^export async function (POST|PUT|PATCH|DELETE)\b/.exec(handler)?.[1];
      if (!method) continue;
      checked++;
      assert.match(handler, /logAdminAction\(/, `${route} ${method} records nothing`);
      // The sign-in route has no actor yet. Every other handler passes one.
      if (route !== "admin/login/route.ts") {
        assert.match(handler, /const actor = await getActor\(req\)/, `${route} ${method}`);
        for (const call of handler.split("logAdminAction(").slice(1)) {
          assert.match(call, /^\s*actor\.id,/, `${route} ${method} records no actor`);
        }
      }
    }
  }
  assert.ok(checked >= 14, `only ${checked} handlers were found`);
});
