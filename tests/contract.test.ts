// L1: the six POS endpoints answer as pos-license-server did (AGENTS.md 5.3).
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runCase, handlersFrom } from "./contract/harness.mjs";

type Case = {
  name: string;
  request: { method: string; headers?: Record<string, string>; body?: unknown; rawBody?: string };
  db?: unknown[];
  geo?: unknown;
  movingTimes?: string[];
  response: { status: number; headers: Record<string, string>; body: unknown };
  fetched: string[];
};

const folder = new URL("./contract/", import.meta.url);
const files = readdirSync(folder).filter((name) => name.endsWith(".json"));
const load = handlersFrom(fileURLToPath(new URL("../", import.meta.url)));

test("there is a fixture for each of the six POS endpoints", () => {
  assert.deepEqual(files.sort(), [
    "activate.json",
    "commands-ack.json",
    "heartbeat.json",
    "logs.json",
    "register.json",
    "validate.json",
  ]);
});

for (const file of files) {
  const fixture = JSON.parse(readFileSync(new URL(file, folder), "utf8")) as {
    endpoint: string;
    cases: Case[];
  };

  for (const spec of fixture.cases) {
    test(`${fixture.endpoint}: ${spec.name}`, async () => {
      const route = await load(fixture.endpoint);

      const result = await runCase(route, spec);

      assert.deepEqual(result, { response: spec.response, fetched: spec.fetched });
    });
  }
}
