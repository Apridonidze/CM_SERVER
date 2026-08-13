import type { ScrapedData, WebsiteData } from "../scraper/types.js";
import type { DictionaryRow, TaxonomyDictionary } from "./taxonomyDictionary.js";

const DEFAULT_MAX_TEXT_LENGTH = 25_000;
const MIN_KEYWORD_LENGTH = 3;
const EMAIL_PATTERN = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi;
const URL_PATTERN = /\b(?:https?:\/\/|www\.)\S+/gi;
const PHONE_PATTERN = /(?:\+?\d[\d\s().-]{7,}\d)/g;
const CONTACT_PHRASE_PATTERN = /\b(?:call|contact|email|fax|follow|message|phone|telephone)\s+(?:our|us|me)\b/gi;
const BOILERPLATE_PATTERN = /^(?:learn more|read more|on (?:facebook|instagram|linkedin|tiktok|twitter|x|youtube)|subscribe|sign up|log in|login|home|menu)$/i;
const GENERIC_KEYWORDS = new Set([
  "and", "body", "category", "company", "data", "field", "name", "notes", "other",
  "page", "service", "source", "text", "type", "value", "website",
]);

interface MatcherIndex {
  keywords: string[];
  evidencePatterns: RegExp[];
}

const matcherCache = new WeakMap<TaxonomyDictionary, MatcherIndex>();

function stringValue(row: DictionaryRow, column: string): string {
  const value = row[column];
  return value === null || value === undefined ? "" : String(value).trim();
}

function normalizeForMatch(value: string): string {
  return ` ${value.toLowerCase().replace(/[_/–—-]+/g, " ").replace(/[^a-z0-9]+/g, " ").trim()} `;
}

function addTerms(target: Set<string>, value: string): void {
  for (const term of value.split(/\s*\|\s*|\s*;\s*|\s*,\s*/)) {
    const normalized = normalizeForMatch(term).trim();
    if (normalized.length >= MIN_KEYWORD_LENGTH && !GENERIC_KEYWORDS.has(normalized)) target.add(normalized);
  }
}

function compilePattern(value: string): RegExp | undefined {
  if (!value || value === "—") return undefined;

  const slashPattern = value.match(/^\/(.*)\/([a-z]*)$/s);
  const source = slashPattern?.[1] ?? value.replace(/\s+\|\s+/g, "|");
  const flags = slashPattern?.[2]?.replace(/g/g, "") || "i";

  try {
    return new RegExp(source, flags.includes("i") ? flags : `${flags}i`);
  } catch {
    return undefined;
  }
}

function buildMatcherIndex(dictionary: TaxonomyDictionary): MatcherIndex {
  const cached = matcherCache.get(dictionary);
  if (cached) return cached;

  const keywords = new Set<string>();
  const evidencePatterns: RegExp[] = [];

  for (const row of dictionary.canonicalTaxonomy) {
    addTerms(keywords, stringValue(row, "canonical_field").replaceAll("_", " "));
    addTerms(keywords, stringValue(row, "synonyms (source-side phrasings)"));
  }

  for (const row of dictionary.synonymDictionary) {
    addTerms(keywords, stringValue(row, "canonical_value").replaceAll("_", " "));
    addTerms(keywords, stringValue(row, "synonyms"));
    const pattern = compilePattern(stringValue(row, "regex_pattern"));
    if (pattern) evidencePatterns.push(pattern);
  }

  for (const row of dictionary.certificationDictionary) {
    addTerms(keywords, stringValue(row, "cert_key").replaceAll("_", " "));
    addTerms(keywords, stringValue(row, "display_name"));
    addTerms(keywords, stringValue(row, "schema_field").replaceAll("_", " "));

    for (const column of ["badge_pattern (image filename / alt)", "strong_pattern (high confidence)", "weak_pattern (low confidence)"]) {
      const pattern = compilePattern(stringValue(row, column));
      if (pattern) evidencePatterns.push(pattern);
    }
  }

  const matcher = {
    keywords: [...keywords].sort((a, b) => b.length - a.length),
    evidencePatterns,
  };
  matcherCache.set(dictionary, matcher);
  return matcher;
}

function splitIntoChunks(text: string): string[] {
  return text
    .replace(/\r/g, "")
    .split(/\n+|(?<=[.!?])\s+(?=[A-Z0-9])/)
    .map((chunk) => chunk.replace(/\s+/g, " ").trim())
    .filter((chunk) => chunk.length >= 3);
}

function isRelevant(chunk: string, index: MatcherIndex): boolean {
  const normalized = normalizeForMatch(chunk);
  if (index.keywords.some((keyword) => normalized.includes(` ${keyword} `))) return true;
  return index.evidencePatterns.some((pattern) => pattern.test(chunk));
}

function removeContactData(value: string): string {
  return value
    .replace(EMAIL_PATTERN, " ")
    .replace(URL_PATTERN, " ")
    .replace(PHONE_PATTERN, " ")
    .replace(CONTACT_PHRASE_PATTERN, " ");
}

function compactText(value: string): string {
  return removeContactData(value)
    .normalize("NFKC")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function extractRelevantWebsiteText(
  text: string,
  dictionary: TaxonomyDictionary,
  maxLength = DEFAULT_MAX_TEXT_LENGTH,
): string {
  if (!text.trim() || maxLength <= 0) return "";

  const chunks = splitIntoChunks(text);
  const index = buildMatcherIndex(dictionary);
  const selectedIndexes = new Set<number>();

  chunks.forEach((chunk, chunkIndex) => {
    if (isRelevant(chunk, index)) selectedIndexes.add(chunkIndex);
  });

  const selected: string[] = [];
  const seen = new Set<string>();
  let length = 0;

  for (const index of [...selectedIndexes].sort((a, b) => a - b)) {
    const chunk = chunks[index];
    if (!chunk) continue;

    const cleanedChunk = compactText(chunk);
    if (cleanedChunk.length < 3 || BOILERPLATE_PATTERN.test(cleanedChunk)) continue;

    const dedupeKey = cleanedChunk.toLowerCase();
    if (seen.has(dedupeKey)) continue;

    const remaining = maxLength - length;
    if (remaining <= 0) break;

    const value = cleanedChunk.slice(0, remaining).trim();
    if (!value) break;

    selected.push(value);
    seen.add(dedupeKey);
    length += value.length + 2;
  }

  return selected.join("\n");
}

export function filterScrapedWebsiteData<T extends ScrapedData | WebsiteData>(
  data: T,
  dictionary: TaxonomyDictionary,
): T {
  return { ...data, text: extractRelevantWebsiteText(data.text, dictionary) };
}
