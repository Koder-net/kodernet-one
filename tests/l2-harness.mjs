import { createRequire, registerHooks } from "node:module";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const NEXT_SERVER = pathToFileURL(createRequire(import.meta.url).resolve("next/server.js")).href;

const DB_FILE_URL = pathToFileURL(resolve(ROOT, "lib/db.ts")).href;
const AUTH_FILE_URL = pathToFileURL(resolve(ROOT, "lib/auth.ts")).href;
const FAKE_DB_URL = `data:text/javascript,${encodeURIComponent(`
  export async function sql(strings, ...values) {
    return globalThis.__l2MockSql(strings.join("?"), values);
  }
`)}`;
const FAKE_AUTH_URL = `data:text/javascript,${encodeURIComponent(`
  export async function getActor() { return { id: "staff-1", role: "owner" }; }
  export async function isAuthorized() { return true; }
`)}`;

/** Install module hooks once so route handlers run cleanly with a mocked DB and auth. */
export function installL2Hooks() {
  if (globalThis.__l2HooksInstalled) return;
  globalThis.__l2HooksInstalled = true;
  registerHooks({
    resolve(specifier, context, nextResolve) {
      if (specifier === "@/lib/db" || specifier === "@/lib/db.ts") {
        return { url: FAKE_DB_URL, shortCircuit: true };
      }
      if (specifier === "@/lib/auth" || specifier === "@/lib/auth.ts") {
        return { url: FAKE_AUTH_URL, shortCircuit: true };
      }
      if (specifier.startsWith("@/")) {
        const file = specifier.slice(2).replace(/(\.ts)?$/, ".ts");
        return { url: pathToFileURL(resolve(ROOT, file)).href, shortCircuit: true };
      }
      if (specifier === "next/server") return nextResolve(NEXT_SERVER, context);
      const resolved = nextResolve(specifier, context);
      if (resolved.url === DB_FILE_URL) return { url: FAKE_DB_URL, shortCircuit: true };
      if (resolved.url === AUTH_FILE_URL) return { url: FAKE_AUTH_URL, shortCircuit: true };
      return resolved;
    },
  });
}

/**
 * Load a route module inside the mocked environment.
 * @param {string} relPath
 */
export async function loadRoute(relPath) {
  return import(pathToFileURL(resolve(ROOT, relPath)).href);
}

/**
 * Construct a NextRequest inside tests.
 * @param {string} url
 * @param {{ method: string; body?: string }} init
 */
export async function makeRequest(url, init) {
  const { NextRequest } = await import(NEXT_SERVER).then((m) => m.default ?? m);
  return new NextRequest(url, init);
}
