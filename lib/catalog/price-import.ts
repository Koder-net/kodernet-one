// Turns the "Kodernet POS Prices" sheet into catalog items.
// Pure module: it reads values already in memory and writes nothing.

import { parseRupees, type Cents } from "../money.ts";

/** The only tabs that hold prices. The feature tabs are not imported. */
export const CATALOG_TABS = ["Software Packages", "Hardware"] as const;

export type CatalogTab = (typeof CATALOG_TABS)[number];
export type CatalogKind = "software" | "hardware";
export type ItemCondition = "new" | "used";

export type SheetRow = {
  tab: CatalogTab;
  /** Row number as the sheet shows it. The header is row 1. */
  rowNumber: number;
  /** Trimmed cell text, keyed by the trimmed, lower-case header. */
  cells: Readonly<Record<string, string>>;
};

export type CatalogItem = {
  /** Stable key made from the name (and the condition, for hardware). */
  code: string;
  kind: CatalogKind;
  name: string;
  priceCents: Cents;
  /** Null for software. */
  condition: ItemCondition | null;
  description: string;
};

/** rowNumber 0 means the issue is about the whole tab. */
export type ImportIssue = { tab: CatalogTab; rowNumber: number; reason: string };

export type ImportResult = { items: CatalogItem[]; issues: ImportIssue[] };

export type CsvParseResult = { ok: true; rows: string[][] } | { ok: false; reason: string };

type TabLayout = {
  kind: CatalogKind;
  name: string;
  price: string;
  description: string;
  condition: string | null;
};

const LAYOUTS: Record<CatalogTab, TabLayout> = {
  "Software Packages": {
    kind: "software",
    name: "Package",
    price: "Price",
    description: "Included",
    condition: null,
  },
  Hardware: {
    kind: "hardware",
    name: "Item name",
    price: "Price",
    description: "Notes",
    condition: "Condition",
  },
};

// A Map, so that cell text such as "constructor" cannot match an object property.
const CONDITIONS = new Map<string, ItemCondition>([
  ["brand new", "new"],
  ["used", "used"],
]);

/** Parses CSV text, including quoted fields that hold commas and line breaks. */
export function parseCsv(text: string): CsvParseResult {
  const input = text.replace(/^﻿/, "").replace(/\r\n?/g, "\n");
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;

  for (let i = 0; i < input.length; i++) {
    const char = input[i];
    if (quoted) {
      if (char !== '"') field += char;
      else if (input[i + 1] === '"') {
        field += '"';
        i++;
      } else quoted = false;
    } else if (char === '"' && field === "") {
      quoted = true;
    } else if (char === ",") {
      row.push(field);
      field = "";
    } else if (char === "\n") {
      rows.push([...row, field]);
      row = [];
      field = "";
    } else {
      field += char;
    }
  }

  if (quoted) return { ok: false, reason: "a quoted field is never closed" };
  // The last line may not end with a line break.
  if (field !== "" || row.length > 0) rows.push([...row, field]);
  return { ok: true, rows };
}

/**
 * Names the cells of one tab by its header row.
 * `values` is the tab as rows of text, the header first. Blank rows are skipped.
 */
export function toSheetRows(
  tab: CatalogTab,
  values: readonly (readonly string[])[],
): { rows: SheetRow[]; issues: ImportIssue[] } {
  if (values.length === 0) {
    return { rows: [], issues: [{ tab, rowNumber: 0, reason: "the tab is missing or empty" }] };
  }

  const headers = values[0].map((header) => header.trim().toLowerCase());
  const layout = LAYOUTS[tab];
  // The description column is optional: without it, prices still import.
  const required = [layout.name, layout.price, layout.condition];
  const missing = required.filter(
    (column): column is string => column !== null && !headers.includes(column.toLowerCase()),
  );
  if (missing.length > 0) {
    const issues = missing.map((column) => ({ tab, rowNumber: 1, reason: `missing column: ${column}` }));
    return { rows: [], issues };
  }

  const rows: SheetRow[] = [];
  values.slice(1).forEach((line, index) => {
    if (line.every((cell) => cell.trim() === "")) return;
    const cells: Record<string, string> = {};
    headers.forEach((header, column) => {
      // The Sheets API leaves out empty cells at the end of a row.
      cells[header] = (line[column] ?? "").trim();
    });
    rows.push({ tab, rowNumber: index + 2, cells });
  });
  return { rows, issues: [] };
}

function toCode(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function toItem(row: SheetRow): { ok: true; item: CatalogItem } | { ok: false; reason: string } {
  const layout = LAYOUTS[row.tab];
  const cell = (column: string): string => row.cells[column.toLowerCase()] ?? "";

  const name = cell(layout.name);
  if (name === "") return { ok: false, reason: "the name is empty" };
  const slug = toCode(name);
  if (slug === "") return { ok: false, reason: `"${name}" has no letters or digits to make a code from` };

  const price = parseRupees(cell(layout.price));
  if (!price.ok) return { ok: false, reason: `${name}: ${price.reason}` };
  if (price.cents === BigInt(0)) return { ok: false, reason: `${name}: the price is zero` };

  let condition: ItemCondition | null = null;
  if (layout.condition !== null) {
    const text = cell(layout.condition);
    condition = CONDITIONS.get(text.toLowerCase()) ?? null;
    if (condition === null) {
      return { ok: false, reason: `${name}: condition "${text}" is not "Brand New" or "Used"` };
    }
  }

  return {
    ok: true,
    item: {
      code: condition === null ? slug : `${slug}-${condition}`,
      kind: layout.kind,
      name,
      priceCents: price.cents,
      condition,
      description: cell(layout.description).replace(/\r\n?/g, "\n"),
    },
  };
}

/** Turns named rows into items. A row with a problem is reported and left out. */
export function importRows(rows: readonly SheetRow[]): ImportResult {
  const items: CatalogItem[] = [];
  const issues: ImportIssue[] = [];
  const seen = new Map<string, string>();

  for (const row of rows) {
    const { tab, rowNumber } = row;
    const result = toItem(row);
    if (!result.ok) {
      issues.push({ tab, rowNumber, reason: result.reason });
      continue;
    }
    const earlier = seen.get(result.item.code);
    if (earlier !== undefined) {
      const reason = `${result.item.name}: same item as ${earlier}, so this row was left out`;
      issues.push({ tab, rowNumber, reason });
      continue;
    }
    seen.set(result.item.code, `${tab} row ${rowNumber}`);
    items.push(result.item);
  }

  return { items, issues };
}

/**
 * Imports the price tabs from a workbook, given as tab name to rows of text.
 * Other tabs are ignored. Problems with a whole tab are listed first.
 */
export function importWorkbook(
  tabs: Readonly<Record<string, readonly (readonly string[])[]>>,
): ImportResult {
  const sheets = CATALOG_TABS.map((tab) => toSheetRows(tab, tabs[tab] ?? []));
  const { items, issues } = importRows(sheets.flatMap((sheet) => sheet.rows));
  return { items, issues: [...sheets.flatMap((sheet) => sheet.issues), ...issues] };
}
