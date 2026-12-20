// Parses the FAQ / sales facts tab of the price sheet. Pure module.
// Columns are found by header name, in any order:
//   Code (optional), Topic, Question, Answer, Language (optional), Enabled (optional)
import { LANGUAGES, type AgentLanguage } from "./types.ts";

export type ParsedFaqRow = {
  code: string;
  topic: string;
  question: string;
  answer: string;
  language: AgentLanguage;
  enabled: boolean;
};

export type FaqIssue = { rowNumber: number; reason: string };

export type FaqParseResult = { rows: ParsedFaqRow[]; issues: FaqIssue[] };

export const FAQ_COLUMNS = ["code", "topic", "question", "answer", "language", "enabled"] as const;

const MAX_FAQ_ROWS = 200;
const MAX_QUESTION = 300;
const MAX_ANSWER = 1500;

function clean(value: string): string {
  return value
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function slug(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/g, "");
}

function language(value: string): AgentLanguage {
  const lower = value.trim().toLowerCase();
  if (lower === "sinhala" || lower === "si") return "si";
  if (lower === "tamil" || lower === "ta") return "ta";
  if (lower === "english" || lower === "en") return "en";
  if (lower === "singlish") return "singlish";
  if (lower === "other") return "other";
  if (lower === "" || lower === "any" || lower === "all") return "en";
  return (LANGUAGES as readonly string[]).includes(lower) ? (lower as AgentLanguage) : "other";
}

function enabled(value: string): boolean {
  const lower = value.trim().toLowerCase();
  if (lower === "") return true;
  return !["no", "false", "0", "off", "disabled", "n"].includes(lower);
}

/** Detects the header row and maps the columns by name. */
function headerRow(values: readonly (readonly string[])[]): { index: number; columns: Record<string, number> } | null {
  for (let i = 0; i < Math.min(values.length, 10); i++) {
    const headers = (values[i] ?? []).map((cell) => String(cell).trim().toLowerCase());
    const question = headers.indexOf("question");
    const answer = headers.indexOf("answer");
    if (question === -1 || answer === -1) continue;
    const columns: Record<string, number> = { question, answer };
    for (const name of FAQ_COLUMNS) {
      if (name in columns) continue;
      const at = headers.indexOf(name);
      if (at !== -1) columns[name] = at;
    }
    return { index: i, columns };
  }
  return null;
}

/** Parses all non-empty rows after the header. Invalid rows are listed in `issues`. */
export function parseFaqValues(values: readonly (readonly string[])[]): FaqParseResult {
  const rows: ParsedFaqRow[] = [];
  const issues: FaqIssue[] = [];
  const header = headerRow(values);
  if (!header) return { rows, issues: [{ rowNumber: 1, reason: "no header row with Question and Answer columns" }] };

  const cell = (line: readonly string[], name: string): string => {
    const at = header.columns[name];
    return at === undefined ? "" : String(line[at] ?? "");
  };
  const usedCodes = new Set<string>();

  for (let i = header.index + 1; i < values.length; i++) {
    const line = values[i] ?? [];
    if (line.every((value) => String(value).trim() === "")) continue;
    const rowNumber = i + 1;
    if (rows.length >= MAX_FAQ_ROWS) {
      issues.push({ rowNumber, reason: `only the first ${MAX_FAQ_ROWS} FAQ rows are imported` });
      break;
    }

    const question = clean(cell(line, "question"));
    const answer = clean(cell(line, "answer")).slice(0, MAX_ANSWER);
    if (question === "") {
      issues.push({ rowNumber, reason: "the question is empty" });
      continue;
    }
    if (question.length > MAX_QUESTION) {
      issues.push({ rowNumber, reason: `the question is longer than ${MAX_QUESTION} characters` });
      continue;
    }
    if (answer === "") {
      issues.push({ rowNumber, reason: "the answer is empty" });
      continue;
    }

    const wanted = slug(cell(line, "code")) || `faq-${slug(question) || `row-${rowNumber}`}`;
    let code = wanted;
    for (let n = 2; usedCodes.has(code); n++) code = `${wanted}-${n}`;
    usedCodes.add(code);

    rows.push({
      code,
      topic: clean(cell(line, "topic")).slice(0, 80),
      question,
      answer,
      language: language(cell(line, "language")),
      enabled: enabled(cell(line, "enabled")),
    });
  }

  return { rows, issues };
}
