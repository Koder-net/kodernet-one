// Matches catalog and document product names to uploaded images in `public/products/`.
// Pure module: zero Next.js, filesystem, or database imports so `npm test` runs cleanly.

/** Uploaded product image filenames inside `public/products/`. */
export const PRODUCT_IMAGE_FILES = [
  "abd86_15kg_barcode_label_printing_scale.webp",
  "abd90_30kg_barcode_label_printing_scale.webp",
  "cash_drawer.webp",
  "desktop_barcode_scanner.webp",
  "handheld_barcode_scanner.webp",
  "i5_full_set_pc.webp",
  "i5_pos_touch_machine.webp",
  "mobile_2in1_receipt_sticker_printer.webp",
  "xprinter_80t_thermal_receipt_printer.webp",
  "xprinter_xp_365b_2in1_barcode_label_printer.webp",
  "xprinter_xp_t451b_4inch_barcode_printer.webp",
] as const;

export interface MatchProductImageOptions {
  kind?: "software" | "hardware" | null;
  files?: readonly string[];
}

interface ParsedTokens {
  tokens: string[];
  compact: string;
}

const IMAGE_EXT_RE = /\.(webp|png|jpe?g|avif)$/i;
const CONDITION_TAG_RE = /\((?:brand\s+)?(?:new|used)\)\s*$/i;

function normalizeAndTokenize(raw: string): ParsedTokens {
  const cleaned = raw
    .replace(IMAGE_EXT_RE, "")
    .replace(CONDITION_TAG_RE, "")
    .toLowerCase()
    .replace(/(\d+)\s*-\s*in\s*-\s*(\d+)/g, "$1in$2");

  const tokens = cleaned.split(/[^a-z0-9]+/).filter((t) => t.length > 0);
  return { tokens, compact: tokens.join("") };
}

function charBigrams(text: string): Map<string, number> {
  const map = new Map<string, number>();
  for (let i = 0; i < text.length - 1; i++) {
    const bg = text.slice(i, i + 2);
    map.set(bg, (map.get(bg) ?? 0) + 1);
  }
  return map;
}

function charDice(a: string, b: string): number {
  if (a.length < 2 || b.length < 2) return a === b && a.length > 0 ? 1 : 0;
  const mapA = charBigrams(a);
  const mapB = charBigrams(b);
  let overlap = 0;
  for (const [bg, countA] of mapA) {
    const countB = mapB.get(bg) ?? 0;
    if (countB > 0) overlap += Math.min(countA, countB);
  }
  return (2 * overlap) / (a.length - 1 + (b.length - 1));
}

function scoreMatch(nameParsed: ParsedTokens, fileParsed: ParsedTokens): number {
  if (nameParsed.tokens.length === 0 || fileParsed.tokens.length === 0) return 0;

  const nameSet = new Set(nameParsed.tokens);
  const fileSet = new Set(fileParsed.tokens);

  let matchedFileTokens = 0;
  for (const token of fileParsed.tokens) {
    if (nameSet.has(token) || (token.length >= 4 && nameParsed.compact.includes(token))) {
      matchedFileTokens += 1;
    }
  }

  // Require at least 2 matching tokens (or all tokens for 1-2 token filenames like cash_drawer)
  // and at least 50% of the filename's tokens to match, preventing single-word false positives
  // such as "Kodernet POS Mobile" matching "mobile_2in1_receipt_sticker_printer".
  const minTokensRequired = Math.min(2, fileParsed.tokens.length);
  const fileCoverage = matchedFileTokens / fileParsed.tokens.length;
  if (matchedFileTokens < minTokensRequired || fileCoverage < 0.5) return 0;

  let matchedNameTokens = 0;
  for (const token of nameParsed.tokens) {
    if (fileSet.has(token) || (token.length >= 4 && fileParsed.compact.includes(token))) {
      matchedNameTokens += 1;
    }
  }
  const nameCoverage = matchedNameTokens / nameParsed.tokens.length;

  // Guard against conflicting model/capacity tokens (e.g. abd86 vs abd90, 15kg vs 30kg).
  const fileDigitTokens = fileParsed.tokens.filter((t) => /\d/.test(t));
  const nameDigitTokens = nameParsed.tokens.filter((t) => /\d/.test(t));
  let modelPenalty = 0;
  if (fileDigitTokens.length > 0 && nameDigitTokens.length > 0) {
    const anyDigitMatch = fileDigitTokens.some(
      (t) => nameSet.has(t) || nameParsed.compact.includes(t),
    );
    if (!anyDigitMatch) modelPenalty = 0.45;
  }

  const dice = charDice(nameParsed.compact, fileParsed.compact);
  return Math.max(0, fileCoverage * 0.55 + nameCoverage * 0.2 + dice * 0.25 - modelPenalty);
}

/**
 * Finds the best matching image path (`/products/<file>`) for a product name by
 * comparing normalized tokens and characters. Returns `null` when no confident match exists.
 */
export function matchProductImage(
  name: string,
  options: MatchProductImageOptions = {},
): string | null {
  if (options.kind === "software") return null;
  const trimmed = name.trim();
  if (trimmed === "") return null;

  const parsedName = normalizeAndTokenize(trimmed);
  if (parsedName.tokens.length === 0) return null;

  const files = options.files ?? PRODUCT_IMAGE_FILES;
  let bestFile: string | null = null;
  let bestScore = 0;

  for (const file of files) {
    const parsedFile = normalizeAndTokenize(file);
    const score = scoreMatch(parsedName, parsedFile);
    if (score > bestScore) {
      bestScore = score;
      bestFile = file;
    }
  }

  return bestFile && bestScore >= 0.45 ? `/products/${bestFile}` : null;
}
