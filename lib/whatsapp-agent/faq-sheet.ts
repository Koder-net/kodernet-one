// Reads the FAQ / sales facts tab of the approved price sheet. Server only.
import {
  accessToken,
  record,
  refused,
  request,
  SHEETS_URL,
  type SheetsConfig,
  type SheetsDeps,
} from "../catalog/sheets.ts";
import { parseFaqValues, type FaqIssue, type ParsedFaqRow } from "./faq-import.ts";

const CANDIDATE_TABS = ["faq", "faq & sales facts", "faq and sales facts", "sales facts"];
const RANGE_ROWS = 260;

export type FaqSheetResult =
  | { ok: true; tab: string; rows: ParsedFaqRow[]; issues: FaqIssue[] }
  | { ok: false; reason: string };

/** Finds the FAQ tab by name (not a fixed position) and parses its rows. */
export async function fetchFaqSheet(config: SheetsConfig, deps: SheetsDeps): Promise<FaqSheetResult> {
  const signedIn = await accessToken(config, deps);
  if (!signedIn.ok) return signedIn;

  const auth = { headers: { authorization: `Bearer ${signedIn.token}` } };
  const meta = await request(
    deps,
    `${SHEETS_URL}/${config.spreadsheetId}?fields=sheets.properties.title`,
    auth,
  );
  if (!meta.ok) return meta;
  if (!meta.success) return refused("FAQ sheet metadata read", meta.status, meta.body);

  const sheets = record(meta.body).sheets;
  const titles = (Array.isArray(sheets) ? sheets : [])
    .map((sheet) => record(record(sheet).properties).title)
    .filter((title): title is string => typeof title === "string");
  let tab = "";
  for (const candidate of CANDIDATE_TABS) {
    const found = titles.find((title) => title.trim().toLowerCase() === candidate);
    if (found) {
      tab = found;
      break;
    }
  }
  if (tab === "") {
    return {
      ok: false,
      reason:
        'No FAQ tab found. Add a tab named "FAQ" (or "FAQ & Sales Facts") with columns: Code, Topic, Question, Answer, Language, Enabled.',
    };
  }

  const range = `'${tab.replace(/'/g, "''")}'!A1:F${RANGE_ROWS}`;
  const answer = await request(
    deps,
    `${SHEETS_URL}/${config.spreadsheetId}/values/${encodeURIComponent(range)}`,
    auth,
  );
  if (!answer.ok) return answer;
  if (!answer.success) return refused("FAQ sheet read", answer.status, answer.body);

  const values = record(answer.body).values;
  const grid = (Array.isArray(values) ? values : []).map((line) =>
    Array.isArray(line) ? line.map((cell) => String(cell)) : [],
  );
  const parsed = parseFaqValues(grid);
  return { ok: true, tab, rows: parsed.rows, issues: parsed.issues };
}
