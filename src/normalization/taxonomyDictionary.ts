import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { readSheet as readWorkbookSheet, type CellValue, type Row } from "read-excel-file/node";

const BUILT_WORKBOOK_PATH = fileURLToPath(
  new URL("../dictionaries/CM_Taxonomy_and_Synonym_Dictionary_v1.xlsx", import.meta.url),
);
const SOURCE_WORKBOOK_PATH = resolve(
  process.cwd(),
  "src/dictionaries/CM_Taxonomy_and_Synonym_Dictionary_v1.xlsx",
);
const WORKBOOK_PATH = existsSync(BUILT_WORKBOOK_PATH) ? BUILT_WORKBOOK_PATH : SOURCE_WORKBOOK_PATH;

const REQUIRED_SHEETS = [
  "Canonical Taxonomy",
  "Synonym Dictionary",
  "Certification Dictionary",
] as const;

export type DictionaryRow = Record<string, CellValue | null>;

export interface TaxonomyDictionary {
  canonicalTaxonomy: DictionaryRow[];
  synonymDictionary: DictionaryRow[];
  certificationDictionary: DictionaryRow[];
}

function rowsToObjects(rows: Row[], sheetName: string): DictionaryRow[] {
  const headerRow = rows[0];

  if (!headerRow) throw new Error(`Dictionary sheet "${sheetName}" is empty`);

  const headers = headerRow.map((value) => String(value ?? "").trim());

  if (headers.some((header) => !header)) {
    throw new Error(`Dictionary sheet "${sheetName}" has an empty column header`);
  }

  return rows.slice(1).flatMap((row) => {
    if (row.every((value) => value === null || value === "")) return [];
    return [Object.fromEntries(headers.map((header, index) => [header, row[index] ?? null]))];
  });
}

async function readSheet(sheetName: (typeof REQUIRED_SHEETS)[number]): Promise<DictionaryRow[]> {
  const rows = await readWorkbookSheet(WORKBOOK_PATH, sheetName);
  return rowsToObjects(rows, sheetName);
}

async function loadTaxonomyDictionary(): Promise<TaxonomyDictionary> {
  const [canonicalTaxonomy, synonymDictionary, certificationDictionary] = await Promise.all(
    [readSheet(REQUIRED_SHEETS[0]), readSheet(REQUIRED_SHEETS[1]), readSheet(REQUIRED_SHEETS[2])],
  );

  return { canonicalTaxonomy, synonymDictionary, certificationDictionary };
}

let dictionaryPromise: Promise<TaxonomyDictionary> | undefined;

export function getTaxonomyDictionary(): Promise<TaxonomyDictionary> {
  dictionaryPromise ??= loadTaxonomyDictionary();
  return dictionaryPromise;
}

export function serializeTaxonomyDictionary(dictionary: TaxonomyDictionary): string {
  return JSON.stringify({
    canonical_taxonomy: dictionary.canonicalTaxonomy,
    synonym_dictionary: dictionary.synonymDictionary,
    certification_dictionary: dictionary.certificationDictionary,
  });
}

function compactRow(row: DictionaryRow, columns: readonly string[]): DictionaryRow {
  return Object.fromEntries(columns.flatMap((column) => {
    const value = row[column];
    return value === null || value === undefined || value === "" ? [] : [[column, value]];
  }));
}

function textContains(value: unknown, text: string): boolean {
  if (typeof value !== "string" || value.trim().length < 3) return false;
  return value.split(/\s*\|\s*/).some((term) => {
    const normalized = term.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
    return normalized.length >= 3 && text.includes(` ${normalized} `);
  });
}

/**
 * Keeps the complete output schema, but only sends evidence-relevant lookup rows
 * to the model. The full workbook is roughly 280 KB and was being resent for
 * every company even though most rows could not apply to that website.
 */
export function serializeRelevantTaxonomyDictionary(
  dictionary: TaxonomyDictionary,
  sourceText: string,
): string {
  const text = ` ${sourceText.toLowerCase().replace(/[^a-z0-9]+/g, " ")} `;
  const canonicalTaxonomy = dictionary.canonicalTaxonomy.map((row) => compactRow(row, [
    "canonical_field", "data_type", "normalization_target", "allowed_values_ref",
  ]));
  const synonymDictionary = dictionary.synonymDictionary
    .filter((row) => textContains(row.synonyms, text) || textContains(row.canonical_value, text))
    .map((row) => compactRow(row, [
      "canonical_value", "parent_field", "synonyms", "normalization_target",
    ]));
  const certificationDictionary = dictionary.certificationDictionary
    .filter((row) => textContains(row.display_name, text) || textContains(row.cert_key, text))
    .map((row) => compactRow(row, ["cert_key", "display_name", "schema_field", "group"]));

  return JSON.stringify({ canonical_taxonomy: canonicalTaxonomy, synonym_dictionary: synonymDictionary,
    certification_dictionary: certificationDictionary });
}
