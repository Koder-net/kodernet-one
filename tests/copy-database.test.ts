import assert from "node:assert/strict";
import { test } from "node:test";

import { copyDatabase, orderByDependencies } from "../lib/db/copy.ts";
import type { QueryClient } from "../lib/db/transaction.ts";

test("orderByDependencies puts parents before children and ignores self references", () => {
  const order = orderByDependencies(
    ["invoice_lines", "invoices", "accounts", "tree"],
    [
      { child: "invoice_lines", parent: "invoices" },
      { child: "invoices", parent: "accounts" },
      { child: "tree", parent: "tree" },
    ],
  );
  assert.deepEqual(order, ["accounts", "tree", "invoices", "invoice_lines"]);
});

test("orderByDependencies reports a loop", () => {
  assert.equal(orderByDependencies(["a", "b"], [{ child: "a", parent: "b" }, { child: "b", parent: "a" }]), null);
});

test("a dry run only reads, and rolls both transactions back", async () => {
  const statements: string[] = [];
  const client = (count: string): QueryClient => ({
    query: async (text: string) => {
      statements.push(text);
      if (text.includes("relkind = 'r' ORDER BY relname")) return { rows: [{ name: "licenses" }] };
      if (text.startsWith("SELECT count(*) AS n")) return { rows: [{ n: count }] };
      return { rows: [] };
    },
  });

  const result = await copyDatabase(client("15"), client("0"), { commit: false, replace: false });

  assert.deepEqual(result, {
    ok: true,
    committed: false,
    tables: [{ table: "licenses", source: 15, before: 0 }],
    sequences: 0,
  });
  assert.ok(!statements.some((text) => /^(INSERT|TRUNCATE|COMMIT)|setval/.test(text)));
  assert.equal(statements.filter((text) => text === "ROLLBACK").length, 2);
});

test("--replace refuses a target that changed after the last copy, and truncates nothing", async () => {
  const statements: string[] = [];
  const client = (hash: string): QueryClient => ({
    query: async (text: string) => {
      statements.push(text);
      if (text.includes("relkind = 'r' ORDER BY relname")) return { rows: [{ name: "licenses" }] };
      if (text.startsWith("SELECT count(*) AS n")) return { rows: [{ n: "15" }] };
      if (text.startsWith("SELECT to_regclass")) return { rows: [{ name: "copy_meta.state" }] };
      if (text.includes("FROM copy_meta.state")) return { rows: [{ table_name: "licenses", fingerprint: "15:old" }] };
      if (text.startsWith("SELECT count(*) || ':'")) return { rows: [{ f: hash }] };
      return { rows: [] };
    },
  });

  const result = await copyDatabase(client("15:source"), client("15:new"), { commit: true, replace: true });

  assert.deepEqual(result, {
    ok: false,
    reason: "The target was changed after the last copy, so nothing was replaced",
    details: ["licenses"],
  });
  assert.ok(!statements.some((text) => /^(INSERT|TRUNCATE|COMMIT)/.test(text)));
});
