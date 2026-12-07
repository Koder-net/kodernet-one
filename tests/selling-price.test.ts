// HW4: the selling price rule in force. Prices are typed in the Google Sheet and
// imported (D8), and no markup is applied automatically (D9, proposed).
// If the owner changes either decision, change this test with it.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";

const root = new URL("../", import.meta.url);
const sources = ["app", "components", "lib"].flatMap((folder) =>
  readdirSync(new URL(`${folder}/`, root), { recursive: true, encoding: "utf8" })
    .map((name) => `${folder}/${name.replaceAll("\\", "/")}`)
    .filter((name) => /\.tsx?$/.test(name)),
);

/** Files whose text matches, leaving out the migrations (table definitions). */
function filesMatching(pattern: RegExp): string[] {
  return sources
    .filter((name) => name !== "lib/db/migrations.ts")
    .filter((name) => pattern.test(readFileSync(new URL(name, root), "utf8")));
}

test("only the sheet import and manual catalog admin write selling prices", () => {
  assert.deepEqual(filesMatching(/(INSERT\s+INTO|UPDATE)\s+catalog_items\b/i), [
    "lib/db/catalog-import.ts",
    "lib/db/catalog-items.ts",
  ]);
});

test("nothing applies a markup by itself", () => {
  // money.ts defines it. A screen that offers it to a person would be listed here.
  assert.deepEqual(filesMatching(/\bapplyMarkup\b/), ["lib/money.ts"]);
});
