// Reads the price tabs of the sheet through the Google Sheets API, signed in as a
// service account (Q1). Server only. The settings and `fetch` are passed in.
// Nothing here logs, and no reason ever holds a credential.

import { createPrivateKey, createSign, type KeyObject } from "node:crypto";
import {
  ALL_SHEET_TABS,
  CATALOG_TABS,
  FEATURE_TABS,
  parseFeatureTab,
  toSheetRows,
  type FeatureTabData,
  type ImportIssue,
  type SheetRow,
} from "./price-import.ts";

// Fixed here, so a bad key file cannot send a signed request somewhere else.
const TOKEN_URL = "https://oauth2.googleapis.com/token";
export const SHEETS_URL = "https://sheets.googleapis.com/v4/spreadsheets";
const SCOPE = "https://www.googleapis.com/auth/spreadsheets.readonly";
const TIMEOUT_MS = 15_000;

export type SheetsConfig = {
  spreadsheetId: string;
  clientEmail: string;
  privateKey: KeyObject;
};

export type SheetsDeps = { fetch: typeof fetch; now: Date };

export type PriceRowsResult =
  | { ok: true; rows: SheetRow[]; features: FeatureTabData[]; issues: ImportIssue[] }
  | { ok: false; reason: string };

type Failure = { ok: false; reason: string };

const fail = (reason: string): Failure => ({ ok: false, reason });

export function record(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
}

export function readSheetsConfig(
  env: Readonly<Record<string, string | undefined>>,
): { ok: true; config: SheetsConfig } | Failure {
  const spreadsheetId = env.GOOGLE_SHEETS_SPREADSHEET_ID?.trim() ?? "";
  if (spreadsheetId === "") return fail("GOOGLE_SHEETS_SPREADSHEET_ID is not set");
  if (!/^[A-Za-z0-9_-]+$/.test(spreadsheetId)) return fail("GOOGLE_SHEETS_SPREADSHEET_ID is not a spreadsheet ID");

  const text = env.GOOGLE_SERVICE_ACCOUNT_JSON?.trim() ?? "";
  if (text === "") return fail("GOOGLE_SERVICE_ACCOUNT_JSON is not set");
  let account: Record<string, unknown>;
  try {
    account = record(JSON.parse(text));
  } catch {
    // The parser's message quotes the text, so it is dropped.
    return fail("GOOGLE_SERVICE_ACCOUNT_JSON is not valid JSON");
  }

  const { client_email: clientEmail, private_key: pem } = account;
  if (typeof clientEmail !== "string" || typeof pem !== "string") {
    return fail("GOOGLE_SERVICE_ACCOUNT_JSON is not a service account key");
  }
  try {
    return { ok: true, config: { spreadsheetId, clientEmail, privateKey: createPrivateKey(pem) } };
  } catch {
    return fail("GOOGLE_SERVICE_ACCOUNT_JSON has a private key that cannot be read");
  }
}

/** The signed claim that Google exchanges for an access token. Lasts one hour. */
function signAssertion(config: SheetsConfig, now: Date): string {
  const issued = Math.floor(now.getTime() / 1000);
  const encode = (value: unknown): string => Buffer.from(JSON.stringify(value)).toString("base64url");
  const body = `${encode({ alg: "RS256", typ: "JWT" })}.${encode({
    iss: config.clientEmail,
    scope: SCOPE,
    aud: TOKEN_URL,
    iat: issued,
    exp: issued + 3600,
  })}`;
  const signature = createSign("RSA-SHA256").update(body).sign(config.privateKey).toString("base64url");
  return `${body}.${signature}`;
}

/** Google's short error codes only. Its messages are left out. */
export function refused(what: string, status: number, body: unknown): Failure {
  const { error } = record(body);
  const detail = record(error);
  const reasons = Array.isArray(detail.details) ? detail.details.map((item) => record(item).reason) : [];
  const codes = [error, detail.status, ...reasons].filter(
    (code): code is string => typeof code === "string" && /^[A-Za-z_]{1,60}$/.test(code),
  );
  return fail(`Google refused the ${what} (${[`HTTP ${status}`, ...codes].join(", ")})`);
}

export async function request(
  deps: Pick<SheetsDeps, "fetch">,
  url: string,
  init: RequestInit,
): Promise<{ ok: true; status: number; success: boolean; body: unknown } | Failure> {
  try {
    const response = await deps.fetch(url, {
      ...init,
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const body: unknown = await response.json().catch(() => null);
    return { ok: true, status: response.status, success: response.ok, body };
  } catch {
    return fail("could not reach Google");
  }
}

export async function accessToken(config: SheetsConfig, deps: SheetsDeps): Promise<{ ok: true; token: string } | Failure> {
  const answer = await request(deps, TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: signAssertion(config, deps.now),
    }).toString(),
  });
  if (!answer.ok) return answer;
  if (!answer.success) return refused("sign-in", answer.status, answer.body);
  const { access_token: token } = record(answer.body);
  return typeof token === "string" && token !== "" ? { ok: true, token } : fail("Google sent no access token");
}

/** Reads the Software Packages, Hardware, and five software feature tabs. */
export async function fetchPriceRows(config: SheetsConfig, deps: SheetsDeps): Promise<PriceRowsResult> {
  const signedIn = await accessToken(config, deps);
  if (!signedIn.ok) return signedIn;

  const url = new URL(`${SHEETS_URL}/${config.spreadsheetId}/values:batchGet`);
  for (const tab of ALL_SHEET_TABS) url.searchParams.append("ranges", `'${tab}'`);
  const answer = await request(deps, url.href, { headers: { authorization: `Bearer ${signedIn.token}` } });
  if (!answer.ok) return answer;
  if (!answer.success) return refused("sheet read", answer.status, answer.body);

  // The answer lists the ranges in the order they were asked for.
  const ranges = record(answer.body).valueRanges;
  if (!Array.isArray(ranges) || ranges.length !== ALL_SHEET_TABS.length) {
    return fail("Google sent an answer with no sheet values");
  }

  const toLines = (rawRange: unknown): string[][] => {
    const values = record(rawRange).values;
    return Array.isArray(values)
      ? values.map((line) => (Array.isArray(line) ? line.map((cell) => String(cell)) : []))
      : [];
  };

  const rows: SheetRow[] = [];
  const features: FeatureTabData[] = [];
  const issues: ImportIssue[] = [];

  CATALOG_TABS.forEach((tab, index) => {
    const sheet = toSheetRows(tab, toLines(ranges[index]));
    rows.push(...sheet.rows);
    issues.push(...sheet.issues);
  });

  FEATURE_TABS.forEach((tab, index) => {
    const parsed = parseFeatureTab(tab, toLines(ranges[CATALOG_TABS.length + index]));
    features.push(parsed.data);
    issues.push(...parsed.issues);
  });

  return { ok: true, rows, features, issues };
}
