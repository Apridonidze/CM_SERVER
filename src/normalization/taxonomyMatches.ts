import type { DictionaryRow, TaxonomyDictionary } from "./taxonomyDictionary.js";

export interface TaxonomyMatches {
  categories: string[];
  subcategories: string[];
  canonicalFieldMatches: string[];
  synonymMatches: Array<{
    canonicalValue: string;
    parentField: string;
    normalizationTarget: string;
  }>;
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

function rowMatches(text: string, row: DictionaryRow, synonymsColumn = "synonyms"): boolean {
  const regex = compileDictionaryRegex(value(row, "regex_pattern"));
  if (regex?.test(text)) return true;

  const joinCareTerms = (value: string) => value.replace(/\b(sun|skin|hair|body|oral|baby|health)\s+care\b/g, "$1care");
  const normalizedText = ` ${joinCareTerms(text.toLowerCase().replace(/[^a-z0-9]+/g, " "))} `;
  return value(row, synonymsColumn).split("|").some((synonym) => {
    const normalized = joinCareTerms(synonym.toLowerCase().replace(/[^a-z0-9]+/g, " ")).trim();
    return normalized.length >= 4 && normalizedText.includes(` ${normalized} `);
  });
}

export function extractTaxonomyMatches(
  text: string,
  dictionary: TaxonomyDictionary,
  learnedSynonyms: readonly DictionaryRow[] = [],
): TaxonomyMatches {
  const categories = new Set<string>();
  const subcategories = new Set<string>();
  const canonicalFieldMatches = new Set<string>();
  const matchedSynonyms = new Map<string, TaxonomyMatches["synonymMatches"][number]>();

  for (const row of dictionary.canonicalTaxonomy) {
    if (!rowMatches(text, row, "synonyms (source-side phrasings)")) continue;

    const canonicalField = value(row, "canonical_field");
    if (canonicalField) canonicalFieldMatches.add(canonicalField);
  }

  for (const row of [...dictionary.synonymDictionary, ...learnedSynonyms]) {
    const parentField = value(row, "parent_field");
    if (!rowMatches(text, row)) continue;

    const canonicalValue = value(row, "canonical_value");
    if (!canonicalValue) continue;

    const normalizationTarget = value(row, "normalization_target");
    const key = `${parentField}\u0000${canonicalValue}\u0000${normalizationTarget}`;
    matchedSynonyms.set(key, { canonicalValue, parentField, normalizationTarget });

    if (parentField === "categories") categories.add(canonicalValue);
    if (parentField === "subcategories") subcategories.add(canonicalValue);
  }

  return {
    categories: [...categories],
    subcategories: [...subcategories],
    canonicalFieldMatches: [...canonicalFieldMatches],
    synonymMatches: [...matchedSynonyms.values()],
  };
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
