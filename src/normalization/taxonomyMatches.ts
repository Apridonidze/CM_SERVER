import type { DictionaryRow, TaxonomyDictionary } from "./taxonomyDictionary.js";

export interface TaxonomyMatches {
  categories: string[];
  subcategories: string[];
}

function value(row: DictionaryRow, key: string): string {
  const item = row[key];
  return item === null || item === undefined ? "" : String(item).trim();
}

function compileDictionaryRegex(raw: string): RegExp | undefined {
  if (!raw || raw === "—") return undefined;

  const slashPattern = raw.match(/^\/(.*)\/([a-z]*)$/s);
  const source = slashPattern?.[1] ?? raw;
  const flags = (slashPattern?.[2] ?? "i").replaceAll("g", "");

  try {
    return new RegExp(source, flags.includes("i") ? flags : `${flags}i`);
  } catch {
    return undefined;
  }
}

function synonymMatches(text: string, row: DictionaryRow): boolean {
  const regex = compileDictionaryRegex(value(row, "regex_pattern"));
  if (regex?.test(text)) return true;

  const normalizedText = ` ${text.toLowerCase().replace(/[^a-z0-9]+/g, " ")} `;
  return value(row, "synonyms").split("|").some((synonym) => {
    const normalized = synonym.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
    return normalized.length >= 4 && normalizedText.includes(` ${normalized} `);
  });
}

export function extractTaxonomyMatches(text: string, dictionary: TaxonomyDictionary): TaxonomyMatches {
  const categories = new Set<string>();
  const subcategories = new Set<string>();

  for (const row of dictionary.synonymDictionary) {
    const parentField = value(row, "parent_field");
    if (parentField !== "categories" && parentField !== "subcategories") continue;
    if (!synonymMatches(text, row)) continue;

    const canonicalValue = value(row, "canonical_value");
    if (!canonicalValue) continue;

    (parentField === "categories" ? categories : subcategories).add(canonicalValue);
  }

  return { categories: [...categories], subcategories: [...subcategories] };
}

function arrayValues(value: unknown): string[] {
  if (Array.isArray(value)) return value.filter((item): item is string => typeof item === "string" && item !== "");
  return typeof value === "string" && value !== "" ? [value] : [];
}

export function applyTaxonomyMatches(
  normalized: Record<string, unknown>,
  matches: TaxonomyMatches,
): Record<string, unknown> {
  return {
    ...normalized,
    categories: [...new Set([...arrayValues(normalized.categories), ...matches.categories])],
    subcategories: [...new Set([...arrayValues(normalized.subcategories), ...matches.subcategories])],
  };
}
