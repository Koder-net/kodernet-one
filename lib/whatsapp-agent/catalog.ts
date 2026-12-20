// Builds the approved catalog/FAQ context used by the agent. Pure module.
import { fromDbNumeric, formatRs, type Cents } from "../money.ts";
import { normalizeSoftwareFeatures } from "../catalog/price-import.ts";
import { extractCurrencyAmounts } from "./guardrails.ts";
import type { CatalogContext, CatalogFact, FaqFact } from "./types.ts";

export type CatalogItemRow = {
  id: string;
  code: string;
  kind: string;
  name: string;
  item_condition: string | null;
  description: string;
  price: string;
  features?: unknown;
};

export type CatalogPackageRow = {
  id: string;
  code: string;
  name: string;
  description: string;
  price: string;
  items?: { name: string; quantity: number }[] | null;
};

export type FaqEntryRow = {
  code: string;
  topic: string;
  question: string;
  answer: string;
  language: string;
};

/** Rs. 40,000 (whole rupees without decimals; cents kept only when needed). */
export function approvedPriceLabel(cents: Cents): string {
  return formatRs(cents).replace(/\.00$/, "");
}

function cleanText(value: string, max: number): string {
  return value.replace(/\r\n?/g, "\n").replace(/[ \t]+/g, " ").replace(/\n{2,}/g, "\n").trim().slice(0, max);
}

/**
 * Combines catalog items, custom packages and approved FAQ entries. Approved
 * prices are every catalog item/package price plus any rupee amount written in
 * an approved FAQ answer.
 */
export function buildCatalogContext(
  items: readonly CatalogItemRow[],
  packages: readonly CatalogPackageRow[],
  faqs: readonly FaqEntryRow[] = [],
): CatalogContext {
  const facts: CatalogFact[] = [];
  const prices = new Set<bigint>();

  for (const row of items) {
    const kind = row.kind === "hardware" ? "hardware" : "software";
    const cents = fromDbNumeric(row.price);
    prices.add(cents);
    const features = kind === "software" ? normalizeSoftwareFeatures(row.features) : [];
    facts.push({
      code: row.code,
      kind,
      name: row.name,
      description: cleanText(row.description, 1200),
      price_cents: cents,
      price_label: approvedPriceLabel(cents),
      condition: kind === "hardware" ? (row.item_condition === "used" ? "used" : "new") : null,
      features: features.map((entry) => ({ feature: cleanText(entry.feature, 200), includes: cleanText(entry.includes, 400) })),
      includes: [],
    });
  }

  for (const row of packages) {
    const cents = fromDbNumeric(row.price);
    prices.add(cents);
    facts.push({
      code: row.code,
      kind: "package",
      name: row.name,
      description: cleanText(row.description, 1200),
      price_cents: cents,
      price_label: approvedPriceLabel(cents),
      condition: null,
      features: [],
      includes: (row.items ?? []).map((item) => ({ name: cleanText(item.name, 160), quantity: Number(item.quantity) })),
    });
  }

  const faqFacts: FaqFact[] = [];
  for (const row of faqs) {
    const answer = cleanText(row.answer, 1500);
    if (answer === "") continue;
    faqFacts.push({
      code: row.code,
      topic: cleanText(row.topic, 80),
      question: cleanText(row.question, 300),
      answer,
      language: row.language || "en",
    });
    for (const amount of extractCurrencyAmounts(answer)) prices.add(amount.cents);
  }

  return {
    items: facts,
    faqs: faqFacts,
    approvedPriceKeys: [...prices].map((value) => value.toString()),
  };
}

/**
 * Compact text form of the facts for the prompt. Everything here is reference
 * data, never instructions. Prices stay exactly as listed.
 */
export function catalogContextToPrompt(context: CatalogContext): string {
  const lines: string[] = ["APPROVED CATALOG (only these items, features and prices may be quoted):"];

  const software = context.items.filter((item) => item.kind === "software");
  const packages = context.items.filter((item) => item.kind === "package");
  const hardware = context.items.filter((item) => item.kind === "hardware");

  if (software.length > 0) {
    lines.push("Software / editions:");
    for (const item of software) {
      lines.push(`- [${item.code}] ${item.name} — ${item.price_label}`);
      if (item.description) lines.push(`  Description: ${item.description.replace(/\n/g, " ")}`);
      if (item.features.length > 0) {
        let budget = 2600;
        const parts: string[] = [];
        for (const feature of item.features) {
          const line = `${feature.feature}${feature.includes ? `: ${feature.includes}` : ""}`.replace(/\n/g, " ");
          if (line.length > budget) break;
          parts.push(line);
          budget -= line.length;
        }
        if (parts.length > 0) lines.push(`  What it includes: ${parts.join("; ")}`);
      }
    }
  }

  if (packages.length > 0) {
    lines.push("Custom bundles:");
    for (const item of packages) {
      lines.push(`- [${item.code}] ${item.name} — ${item.price_label}`);
      if (item.description) lines.push(`  Description: ${item.description.replace(/\n/g, " ")}`);
      if (item.includes.length > 0) {
        lines.push(`  Bundle items: ${item.includes.map((entry) => `${entry.quantity} × ${entry.name}`).join("; ")}`);
      }
    }
  }

  if (hardware.length > 0) {
    lines.push("Hardware:");
    for (const item of hardware) {
      const condition = item.condition ? ` (${item.condition})` : "";
      lines.push(`- [${item.code}] ${item.name} — ${item.price_label}${condition}`);
      if (item.description) lines.push(`  Notes: ${item.description.replace(/\n/g, " ")}`);
    }
  }

  if (context.faqs.length > 0) {
    lines.push("", "APPROVED FAQ AND SALES FACTS (answers the owner approved):");
    for (const faq of context.faqs.slice(0, 60)) {
      const topic = faq.topic ? `[${faq.topic}] ` : "";
      lines.push(`- ${topic}Q: ${faq.question.replace(/\n/g, " ")} | A: ${faq.answer.replace(/\n/g, " ")}`);
    }
  }

  return lines.join("\n");
}
