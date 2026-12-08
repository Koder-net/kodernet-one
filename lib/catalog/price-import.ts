// Turns the "Kodernet POS Prices" sheet into catalog items.
// Pure module: it reads values already in memory and writes nothing.

import { parseRupees, type Cents } from "../money.ts";

/** The tabs that hold selling prices. */
export const CATALOG_TABS = ["Software Packages", "Hardware"] as const;

/** The five software package tabs that list Feature and What it includes rows. */
export const FEATURE_TABS = ["Mobile", "Basic", "Pro Offline", "Pro Online", "Pro Max"] as const;

/** All Google Sheet tabs read during a catalog import. */
export const ALL_SHEET_TABS = [...CATALOG_TABS, ...FEATURE_TABS] as const;

export type CatalogTab = (typeof CATALOG_TABS)[number];
export type FeatureTab = (typeof FEATURE_TABS)[number];
export type SheetTab = CatalogTab | FeatureTab;
export type CatalogKind = "software" | "hardware";
export type ItemCondition = "new" | "used";

export type SoftwareFeature = {
  feature: string;
  includes: string;
};

export type FeatureTabData = {
  tab: FeatureTab;
  titleCode: string | null;
  fallbackCode: string;
  features: SoftwareFeature[];
};

export const FEATURE_TAB_TO_CODE: Readonly<Record<FeatureTab, string>> = {
  Mobile: "kodernet-pos-mobile",
  Basic: "kodernet-pos-basic",
  "Pro Offline": "kodernet-pos-pro-offline",
  "Pro Online": "kodernet-pos-pro-online",
  "Pro Max": "kodernet-pos-pro-max",
};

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
  /** Ordered Feature / What it includes rows for software packages (empty for hardware). */
  features: SoftwareFeature[];
};

/** rowNumber 0 means the issue is about the whole tab. */
export type ImportIssue = { tab: SheetTab; rowNumber: number; reason: string };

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

/** Normalizes persisted or parsed JSONB feature lists into clean `{ feature, includes }[]`. */
export function normalizeSoftwareFeatures(raw: unknown): SoftwareFeature[] {
  let value: unknown = raw;
  if (typeof raw === "string") {
    try {
      value = JSON.parse(raw);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(value)) return [];
  const out: SoftwareFeature[] = [];
  for (const entry of value) {
    if (typeof entry !== "object" || entry === null) continue;
    const rec = entry as Record<string, unknown>;
    if (typeof rec.feature !== "string") continue;
    const feature = rec.feature.trim().replace(/\r\n?/g, "\n");
    if (feature === "") continue;
    const includes = typeof rec.includes === "string" ? rec.includes.trim().replace(/\r\n?/g, "\n") : "";
    out.push({ feature, includes });
  }
  return out;
}

/** Exact equality check for two feature lists (preserving order). */
export function sameFeatures(a: readonly SoftwareFeature[], b: readonly SoftwareFeature[]): boolean {
  return a.length === b.length && a.every((row, i) => row.feature === b[i].feature && row.includes === b[i].includes);
}

/**
 * Parses one software feature tab (`Mobile`, `Basic`, `Pro Offline`, `Pro Online`, `Pro Max`).
 * Supports an optional package title row before the `Feature` / `What it includes` header.
 */
export function parseFeatureTab(
  tab: FeatureTab,
  values: readonly (readonly string[])[],
): { data: FeatureTabData; issues: ImportIssue[] } {
  const fallbackCode = FEATURE_TAB_TO_CODE[tab];
  if (values.length === 0) {
    return {
      data: { tab, titleCode: null, fallbackCode, features: [] },
      issues: [{ tab, rowNumber: 0, reason: "the tab is missing or empty" }],
    };
  }

  let headerIdx = -1;
  let featureCol = -1;
  let includesCol = -1;

  for (let i = 0; i < values.length; i++) {
    const normalized = values[i].map((cell) => cell.trim().toLowerCase());
    const fCol = normalized.indexOf("feature");
    if (fCol === -1) continue;
    headerIdx = i;
    featureCol = fCol;
    includesCol = normalized.findIndex(
      (h) => h === "what it includes" || h === "includes" || h === "included",
    );
    break;
  }

  if (headerIdx === -1) {
    return {
      data: { tab, titleCode: null, fallbackCode, features: [] },
      issues: [{ tab, rowNumber: 1, reason: "missing column: Feature" }],
    };
  }

  let titleCode: string | null = null;
  for (let i = 0; i < headerIdx; i++) {
    const firstNonEmpty = values[i].map((cell) => cell.trim()).find((cell) => cell !== "");
    if (firstNonEmpty) {
      const slug = toCode(firstNonEmpty);
      if (slug !== "") titleCode = slug;
      break;
    }
  }

  const features: SoftwareFeature[] = [];
  const issues: ImportIssue[] = [];
  for (let i = headerIdx + 1; i < values.length; i++) {
    const row = values[i];
    const feature = (row[featureCol] ?? "").trim().replace(/\r\n?/g, "\n");
    const includes = includesCol >= 0 ? (row[includesCol] ?? "").trim().replace(/\r\n?/g, "\n") : "";
    if (feature === "" && includes === "") continue;
    if (feature === "") {
      issues.push({ tab, rowNumber: i + 1, reason: "the feature name is empty" });
      continue;
    }
    features.push({ feature, includes });
  }

  return {
    data: { tab, titleCode, fallbackCode, features },
    issues,
  };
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
      features: [],
    },
  };
}

/** Turns named rows into items and attaches parsed software package features. */
export function importRows(
  rows: readonly SheetRow[],
  featureTabs: readonly FeatureTabData[] = [],
): ImportResult {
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

  if (featureTabs.length > 0) {
    const softwareByCode = new Map(
      items.filter((item) => item.kind === "software").map((item) => [item.code, item]),
    );
    for (const ft of featureTabs) {
      const target =
        (ft.titleCode ? softwareByCode.get(ft.titleCode) : undefined) ??
        softwareByCode.get(ft.fallbackCode);
      if (target) {
        target.features = [...ft.features];
      }
    }
  }

  return { items, issues };
}

/**
 * Imports the price tabs and any provided software feature tabs from a workbook,
 * given as tab name to rows of text. Problems with a whole tab are listed first.
 */
export function importWorkbook(
  tabs: Readonly<Record<string, readonly (readonly string[])[]>>,
): ImportResult {
  const sheets = CATALOG_TABS.map((tab) => toSheetRows(tab, tabs[tab] ?? []));
  const parsedFeatures: FeatureTabData[] = [];
  const featureIssues: ImportIssue[] = [];

  for (const tab of FEATURE_TABS) {
    if (!Object.prototype.hasOwnProperty.call(tabs, tab) || tabs[tab] === undefined) continue;
    const parsed = parseFeatureTab(tab, tabs[tab]);
    parsedFeatures.push(parsed.data);
    featureIssues.push(...parsed.issues);
  }

  const { items, issues } = importRows(
    sheets.flatMap((sheet) => sheet.rows),
    parsedFeatures,
  );
  return {
    items,
    issues: [...sheets.flatMap((sheet) => sheet.issues), ...featureIssues, ...issues],
  };
}
