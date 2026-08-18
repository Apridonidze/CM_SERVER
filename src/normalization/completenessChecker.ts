import type { TaxonomyDictionary } from "./taxonomyDictionary.js";

const UNKNOWN_PLACEHOLDER = /^(?:unknown|n\/?a|na|none|null|not\s+provided|not\s+available|unspecified|tbd|nill?)$/i;

function canonicalFields(dictionary: TaxonomyDictionary): string[] {
  return [...new Set(dictionary.canonicalTaxonomy.map((row) => row.canonical_field)
    .filter((value): value is string => typeof value === "string" && value.trim() !== ""))];
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

export function unwrapNormalizedData(
  data: Record<string, unknown>,
  dictionary: TaxonomyDictionary,
): Record<string, unknown> {
  const fields = new Set(canonicalFields(dictionary));
  let best = data;
  let bestMatches = Object.keys(data).filter((key) => fields.has(key)).length;
  const queue = Object.values(data);

  while (queue.length > 0) {
    const candidate = asRecord(queue.shift());
    if (!candidate) continue;

    const matches = Object.keys(candidate).filter((key) => fields.has(key)).length;
    if (matches > bestMatches) {
      best = candidate;
      bestMatches = matches;
    }

    queue.push(...Object.values(candidate));
  }

  return best;
}

function sanitizeValue(value: unknown): unknown {
  if (value === null || value === undefined || value === false) return "";
  if (typeof value === "string" && UNKNOWN_PLACEHOLDER.test(value.trim())) return "";
  if (Array.isArray(value)) return value.map(sanitizeValue).filter((item) => item !== "");

  if (typeof value === "object") {
    const object = Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([key, item]) => [key, sanitizeValue(item)]),
    );
    return Object.keys(object).length === 0 ? "" : object;
  }

  return value;
}

export function isMissingValue(value: unknown): boolean {
  if (value === null || value === undefined || value === false) return true;
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed === "" || UNKNOWN_PLACEHOLDER.test(trimmed);
  }
  if (Array.isArray(value)) return value.length === 0 || value.every(isMissingValue);
  if (typeof value === "object") return Object.values(value as Record<string, unknown>).every(isMissingValue);
  return false;
}

function isMeaningfulEvidence(value: unknown): boolean {
  if (isMissingValue(value) || value === 0) return false;
  if (Array.isArray(value)) return value.some(isMeaningfulEvidence);
  if (typeof value === "object") return Object.values(value as Record<string, unknown>).some(isMeaningfulEvidence);
  return true;
}

export function completeNormalizedData(
  data: Record<string, unknown>,
  dictionary: TaxonomyDictionary,
): Record<string, unknown> {
  return Object.fromEntries(
    canonicalFields(dictionary).map((field) => {
      const value = sanitizeValue(data[field]);
      return [field, isMissingValue(value) ? "" : value];
    }),
  );
}

export function hasPopulatedCanonicalData(
  data: Record<string, unknown>,
  dictionary: TaxonomyDictionary,
): boolean {
  return canonicalFields(dictionary).some((field) => isMeaningfulEvidence(data[field]));
}

export function getMissingFields(data: Record<string, unknown>, dictionary: TaxonomyDictionary): string[] {
  return canonicalFields(dictionary).filter((field) => isMissingValue(data[field]));
}

export function fillMissingFields(
  primary: Record<string, unknown>,
  fallback: Record<string, unknown>,
  dictionary: TaxonomyDictionary,
): Record<string, unknown> {
  const merged = { ...primary };

  for (const field of getMissingFields(primary, dictionary)) {
    if (!isMissingValue(fallback[field])) merged[field] = fallback[field];
  }

  // Preserve non-canonical data from fallback source (e.g., from social profiles)
  const preservedFields = new Set([
    "fields", "tables", "jsonLd", "navigationLinks", "imageCandidates",
    "scrapedFields", "scrapedTables", "scrapedJsonLd", "scrapedMetadata", "scrapedLocations",
    "_synonym_candidates", // Include synonym candidates from social/fallback sources
  ]);
  
  for (const key of Object.keys(fallback)) {
    if (preservedFields.has(key) && !isMissingValue(fallback[key]) && !merged[key]) {
      merged[key] = fallback[key];
    }
  }

  return completeNormalizedData(merged, dictionary);
}
