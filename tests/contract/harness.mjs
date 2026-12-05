// Runs one POS route handler with a scripted database and a scripted `fetch`.
// Used to check the frozen contract (AGENTS.md 5.3) without a database.
// The fixtures in this folder were captured by running the pos-license-server
// handlers (commit 645fd12) through this same harness.
import { createRequire, registerHooks } from "node:module";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";

const NEXT_SERVER = pathToFileURL(createRequire(import.meta.url).resolve("next/server.js")).href;

// Stands in for lib/db: the `sql` tag here, and `getDb()` in the old app.
const FAKE_DB = `
export async function sql(strings, ...values) {
  return globalThis.contractDb(strings.join("?"), values);
}
export function getDb() { return sql; }
`;

/** Resolves `@/` imports against `root` and replaces the database module. */
export function handlersFrom(root) {
  registerHooks({
    resolve(specifier, context, nextResolve) {
      if (specifier === "@/lib/db" || specifier === "@/lib/db.ts") {
        return { url: `data:text/javascript,${encodeURIComponent(FAKE_DB)}`, shortCircuit: true };
      }
      if (specifier.startsWith("@/")) {
        const file = specifier.slice(2).replace(/(\.ts)?$/, ".ts");
        return { url: pathToFileURL(resolve(root, file)).href, shortCircuit: true };
      }
      // Found from this repository, so it also works for handlers stored elsewhere.
      if (specifier === "next/server") return nextResolve(NEXT_SERVER, context);
      return nextResolve(specifier, context);
    },
  });
  return (path) => import(pathToFileURL(resolve(root, "app", path, "route.ts")).href);
}

const HEADERS = [
  "access-control-allow-origin",
  "access-control-allow-methods",
  "access-control-allow-headers",
  "content-type",
];

/** An ISO time that depends on when the test runs becomes a fixed word. */
function steady(body, moving) {
  if (body === null || !moving) return body;
  const copy = { ...body };
  for (const field of moving) {
    if (/^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(String(copy[field]))) copy[field] = "<time>";
  }
  return copy;
}

/**
 * One fixture case: `request`, the rows or failures the database gives (`db`,
 * matched by a piece of the query text), and what `fetch` answers (`geo`).
 * Returns the response, and the URLs the handler fetched.
 */
export async function runCase(route, spec) {
  const fetched = [];
  const realFetch = globalThis.fetch;
  const realError = console.error;
  globalThis.fetch = async (url) => {
    fetched.push(String(url));
    if (!spec.geo) throw new Error("no network in this case");
    return new Response(JSON.stringify(spec.geo));
  };
  console.error = () => {};
  globalThis.contractDb = async (text) => {
    const rule = (spec.db ?? []).find((entry) => text.includes(entry.match));
    if (rule?.fail) throw new Error("scripted database failure");
    // A handler may change the row it got, so each query gets its own copy.
    return structuredClone(rule?.rows ?? []);
  };

  try {
    const { NextRequest } = await import(NEXT_SERVER).then((m) => m.default ?? m);
    const { method, headers, body, rawBody } = spec.request;
    const request = new NextRequest("http://localhost/api", {
      method,
      headers,
      body: rawBody ?? (body === undefined ? undefined : JSON.stringify(body)),
    });
    const response = await route[method](request);
    const text = await response.text();
    return {
      response: {
        status: response.status,
        headers: Object.fromEntries(
          HEADERS.map((name) => [name, response.headers.get(name)]).filter(([, value]) => value !== null),
        ),
        body: steady(text === "" ? null : JSON.parse(text), spec.movingTimes),
      },
      fetched,
    };
  } finally {
    globalThis.fetch = realFetch;
    console.error = realError;
    delete globalThis.contractDb;
  }
}
