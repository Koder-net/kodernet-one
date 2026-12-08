import assert from "node:assert/strict";
import { generateKeyPairSync, verify } from "node:crypto";
import { test } from "node:test";
import { fetchPriceRows, readSheetsConfig, type SheetsConfig } from "../lib/catalog/sheets.ts";

// A throwaway key made for this test run. It opens nothing.
const keys = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  publicKeyEncoding: { type: "spki", format: "pem" },
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
});

const ACCOUNT = {
  type: "service_account",
  client_email: "reader@example.iam.gserviceaccount.com",
  private_key: keys.privateKey,
  token_uri: "https://oauth2.googleapis.com/token",
};

const ENV = {
  GOOGLE_SHEETS_SPREADSHEET_ID: "sheet_ID-123",
  GOOGLE_SERVICE_ACCOUNT_JSON: JSON.stringify(ACCOUNT),
};

const NOW = new Date("2026-12-05T10:00:00Z");

function config(): SheetsConfig {
  const read = readSheetsConfig(ENV);
  assert.ok(read.ok);
  return read.config;
}

type Call = { url: string; init: RequestInit };

/** A fetch that answers the token request and then the values request. */
function fakeGoogle(token: Response, values?: Response): { calls: Call[]; fetch: typeof fetch } {
  const calls: Call[] = [];
  const answers = [token, values];
  return {
    calls,
    fetch: async (input, init) => {
      calls.push({ url: String(input), init: init ?? {} });
      const answer = answers[calls.length - 1];
      assert.ok(answer, "unexpected request");
      return answer;
    },
  };
}

const json = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status });
const TOKEN = "test-access-token";

const VALUES = {
  valueRanges: [
    {
      values: [
        ["Package", "Price", "Included"],
        ["Kodernet POS Basic", "40,000", "Counter"],
      ],
    },
    {
      values: [
        ["Item name", "Item photo", "Condition", "Price", "Notes"],
        [],
        ["Cash Drawer", "", "Brand New", "12,500.00"],
      ],
    },
    { values: [["Kodernet POS Mobile", "Rs. 15,000"], ["Feature", "What it includes"], ["POS", "Cart"]] },
    { values: [["Kodernet POS Basic", "Rs. 40,000"], ["Feature", "What it includes"], ["Dashboard", "Sales"]] },
    { values: [["Kodernet POS Pro Offline", "Rs. 80,000"], ["Feature", "What it includes"], ["Repairs", "Jobs"]] },
    { values: [["Kodernet POS Pro Online", "Rs. 92,500"], ["Feature", "What it includes"], ["Sync", "Cloud"]] },
    { values: [["Kodernet POS Pro Max", "Rs. 125,000"], ["Feature", "What it includes"], ["Storefront", "Web"]] },
  ],
};

test("it returns SheetRow values for the price tabs and features for the five package tabs", async () => {
  const google = fakeGoogle(json({ access_token: TOKEN }), json(VALUES));

  const result = await fetchPriceRows(config(), { fetch: google.fetch, now: NOW });

  assert.deepEqual(result, {
    ok: true,
    issues: [],
    rows: [
      {
        tab: "Software Packages",
        rowNumber: 2,
        cells: { package: "Kodernet POS Basic", price: "40,000", included: "Counter" },
      },
      {
        tab: "Hardware",
        rowNumber: 3,
        cells: { "item name": "Cash Drawer", "item photo": "", condition: "Brand New", price: "12,500.00", notes: "" },
      },
    ],
    features: [
      {
        tab: "Mobile",
        titleCode: "kodernet-pos-mobile",
        fallbackCode: "kodernet-pos-mobile",
        features: [{ feature: "POS", includes: "Cart" }],
      },
      {
        tab: "Basic",
        titleCode: "kodernet-pos-basic",
        fallbackCode: "kodernet-pos-basic",
        features: [{ feature: "Dashboard", includes: "Sales" }],
      },
      {
        tab: "Pro Offline",
        titleCode: "kodernet-pos-pro-offline",
        fallbackCode: "kodernet-pos-pro-offline",
        features: [{ feature: "Repairs", includes: "Jobs" }],
      },
      {
        tab: "Pro Online",
        titleCode: "kodernet-pos-pro-online",
        fallbackCode: "kodernet-pos-pro-online",
        features: [{ feature: "Sync", includes: "Cloud" }],
      },
      {
        tab: "Pro Max",
        titleCode: "kodernet-pos-pro-max",
        fallbackCode: "kodernet-pos-pro-max",
        features: [{ feature: "Storefront", includes: "Web" }],
      },
    ],
  });
});

test("the token request is a JWT signed with the service account key", async () => {
  const google = fakeGoogle(json({ access_token: TOKEN }), json(VALUES));

  await fetchPriceRows(config(), { fetch: google.fetch, now: NOW });

  const [tokenCall, valuesCall] = google.calls;
  assert.equal(tokenCall.url, "https://oauth2.googleapis.com/token");
  assert.equal(tokenCall.init.method, "POST");
  assert.equal(tokenCall.init.redirect, "error");
  const form = new URLSearchParams(String(tokenCall.init.body));
  assert.equal(form.get("grant_type"), "urn:ietf:params:oauth:grant-type:jwt-bearer");

  const [header, claims, signature] = (form.get("assertion") ?? "").split(".");
  const decode = (part: string): unknown => JSON.parse(Buffer.from(part, "base64url").toString("utf8"));
  assert.deepEqual(decode(header), { alg: "RS256", typ: "JWT" });
  const issued = NOW.getTime() / 1000;
  assert.deepEqual(decode(claims), {
    iss: ACCOUNT.client_email,
    scope: "https://www.googleapis.com/auth/spreadsheets.readonly",
    aud: "https://oauth2.googleapis.com/token",
    iat: issued,
    exp: issued + 3600,
  });
  const signed = Buffer.from(`${header}.${claims}`);
  assert.ok(verify("RSA-SHA256", signed, keys.publicKey, Buffer.from(signature, "base64url")));

  const url = new URL(valuesCall.url);
  assert.equal(url.origin, "https://sheets.googleapis.com");
  assert.equal(url.pathname, "/v4/spreadsheets/sheet_ID-123/values:batchGet");
  assert.deepEqual(url.searchParams.getAll("ranges"), [
    "'Software Packages'",
    "'Hardware'",
    "'Mobile'",
    "'Basic'",
    "'Pro Offline'",
    "'Pro Online'",
    "'Pro Max'",
  ]);
  assert.equal(new Headers(valuesCall.init.headers).get("authorization"), `Bearer ${TOKEN}`);
});

test("a missing column or tab is reported, not thrown", async () => {
  const values = {
    valueRanges: [
      { values: [["Package"], ["Kodernet POS Basic"]] },
      {},
      { values: [["Feature", "What it includes"], ["POS", "Cart"]] },
      {},
      { values: [["Feature", "What it includes"]] },
      { values: [["Feature", "What it includes"]] },
      { values: [["Feature", "What it includes"]] },
    ],
  };
  const google = fakeGoogle(json({ access_token: TOKEN }), json(values));

  const result = await fetchPriceRows(config(), { fetch: google.fetch, now: NOW });

  assert.ok(result.ok);
  assert.deepEqual(result.rows, []);
  assert.deepEqual(result.issues, [
    { tab: "Software Packages", rowNumber: 1, reason: "missing column: Price" },
    { tab: "Hardware", rowNumber: 0, reason: "the tab is missing or empty" },
    { tab: "Basic", rowNumber: 0, reason: "the tab is missing or empty" },
  ]);
});

test("a refused request gives a reason without any credential", async () => {
  const refusedToken = fakeGoogle(json({ error: "invalid_grant", error_description: TOKEN }, 400));
  const refusedSheet = fakeGoogle(
    json({ access_token: TOKEN }),
    json({ error: { status: "PERMISSION_DENIED", message: TOKEN, details: [{ reason: "SERVICE_DISABLED" }] } }, 403),
  );

  const first = await fetchPriceRows(config(), { fetch: refusedToken.fetch, now: NOW });
  const second = await fetchPriceRows(config(), { fetch: refusedSheet.fetch, now: NOW });

  assert.deepEqual(first, { ok: false, reason: "Google refused the sign-in (HTTP 400, invalid_grant)" });
  assert.deepEqual(second, {
    ok: false,
    reason: "Google refused the sheet read (HTTP 403, PERMISSION_DENIED, SERVICE_DISABLED)",
  });
});

test("a network failure or an odd answer gives a reason", async () => {
  const offline: typeof fetch = async () => {
    throw new Error(`could not send ${keys.privateKey}`);
  };
  const noToken = fakeGoogle(new Response("<html>", { status: 200 }));

  assert.deepEqual(await fetchPriceRows(config(), { fetch: offline, now: NOW }), {
    ok: false,
    reason: "could not reach Google",
  });
  assert.deepEqual(await fetchPriceRows(config(), { fetch: noToken.fetch, now: NOW }), {
    ok: false,
    reason: "Google sent no access token",
  });
});

test("settings come from the given env, and bad ones never echo their value", () => {
  const secret = "SECRET-VALUE";
  const cases: [Record<string, string | undefined>, string][] = [
    [{}, "GOOGLE_SHEETS_SPREADSHEET_ID is not set"],
    [{ GOOGLE_SHEETS_SPREADSHEET_ID: "../x" }, "GOOGLE_SHEETS_SPREADSHEET_ID is not a spreadsheet ID"],
    [{ ...ENV, GOOGLE_SERVICE_ACCOUNT_JSON: "" }, "GOOGLE_SERVICE_ACCOUNT_JSON is not set"],
    [{ ...ENV, GOOGLE_SERVICE_ACCOUNT_JSON: secret }, "GOOGLE_SERVICE_ACCOUNT_JSON is not valid JSON"],
    [
      { ...ENV, GOOGLE_SERVICE_ACCOUNT_JSON: JSON.stringify({ client_email: secret }) },
      "GOOGLE_SERVICE_ACCOUNT_JSON is not a service account key",
    ],
    [
      { ...ENV, GOOGLE_SERVICE_ACCOUNT_JSON: JSON.stringify({ ...ACCOUNT, private_key: secret }) },
      "GOOGLE_SERVICE_ACCOUNT_JSON has a private key that cannot be read",
    ],
  ];

  for (const [env, reason] of cases) {
    assert.deepEqual(readSheetsConfig(env), { ok: false, reason });
  }
});
