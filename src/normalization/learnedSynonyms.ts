import { getDatabase } from "../config/mongodb.js";
import type { DictionaryRow, TaxonomyDictionary } from "./taxonomyDictionary.js";

const CACHE_TTL_MS = 60_000;

export interface SynonymCandidate {
  phrase: string;
  canonicalValue: string;
  parentField: string;
  normalizationTarget: string;
}

let cachedRows: { expiresAt: number; rows: DictionaryRow[] } | undefined;
let indexPromise: Promise<string> | undefined;

async function ensureLearnedSynonymIndex(): Promise<void> {
  const database = await getDatabase();
  indexPromise ??= database.collection("learned-synonyms").createIndex(
    { normalizedPhrase: 1, canonicalValue: 1, parentField: 1, normalizationTarget: 1 },
    { unique: true, name: "unique_learned_synonym_mapping" },
  );
  await indexPromise;
}

function normalizePhrase(value: string): string {
  return value.toLowerCase().normalize("NFKC").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

function phraseOccursInText(phrase: string, text: string): boolean {
  const normalizedPhrase = normalizePhrase(phrase);
  const normalizedText = ` ${normalizePhrase(text)} `;
  return normalizedPhrase.length >= 3 && normalizedText.includes(` ${normalizedPhrase} `);
}

function allowedMappings(dictionary: TaxonomyDictionary): Set<string> {
  return new Set(dictionary.synonymDictionary.map((row) => [
    row.canonical_value,
    row.parent_field,
    row.normalization_target,
  ].map((value) => String(value ?? "").trim()).join("\u0000")));
}

export async function getLearnedSynonyms(): Promise<DictionaryRow[]> {
  if (cachedRows && cachedRows.expiresAt > Date.now()) return cachedRows.rows;

  await ensureLearnedSynonymIndex();
  const database = await getDatabase();
  const documents = await database.collection<SynonymCandidate>("learned-synonyms").find({}).toArray();
  const rows: DictionaryRow[] = documents.map((document) => ({
    canonical_value: document.canonicalValue,
    parent_field: document.parentField,
    synonyms: document.phrase,
    regex_pattern: null,
    normalization_target: document.normalizationTarget,
  }));

  cachedRows = { expiresAt: Date.now() + CACHE_TTL_MS, rows };
  return rows;
}

export async function saveLearnedSynonyms(
  candidates: readonly SynonymCandidate[],
  sourceText: string,
  sourceUrl: string,
  dictionary: TaxonomyDictionary,
): Promise<number> {
  await ensureLearnedSynonymIndex();
  const mappings = allowedMappings(dictionary);
  const database = await getDatabase();
  let saved = 0;

  for (const candidate of candidates) {
    const phrase = candidate.phrase.trim();
    const mappingKey = [candidate.canonicalValue, candidate.parentField, candidate.normalizationTarget].join("\u0000");

    if (!mappings.has(mappingKey) || !phraseOccursInText(phrase, sourceText)) continue;

    await database.collection("learned-synonyms").updateOne(
      {
        normalizedPhrase: normalizePhrase(phrase),
        canonicalValue: candidate.canonicalValue,
        parentField: candidate.parentField,
        normalizationTarget: candidate.normalizationTarget,
      },
      {
        $set: { phrase, lastSeenAt: new Date() },
        $setOnInsert: { sourceUrl, createdAt: new Date() },
        $inc: { usageCount: 1 },
      },
      { upsert: true },
    );
    saved += 1;
  }

  if (saved > 0) cachedRows = undefined;
  return saved;
}

export function findSynonymCandidates(value: unknown): SynonymCandidate[] {
  if (!value || typeof value !== "object") return [];

  const record = value as Record<string, unknown>;
  if (Array.isArray(record._synonym_candidates)) {
    return record._synonym_candidates.flatMap((candidate) => {
      if (!candidate || typeof candidate !== "object") return [];
      const item = candidate as Record<string, unknown>;
      const values = [item.phrase, item.canonicalValue, item.parentField, item.normalizationTarget];
      if (!values.every((entry) => typeof entry === "string")) return [];
      return [{
        phrase: item.phrase as string,
        canonicalValue: item.canonicalValue as string,
        parentField: item.parentField as string,
        normalizationTarget: item.normalizationTarget as string,
      }];
    });
  }

  for (const nested of Object.values(record)) {
    const candidates = findSynonymCandidates(nested);
    if (candidates.length > 0) return candidates;
  }
  return [];
}
