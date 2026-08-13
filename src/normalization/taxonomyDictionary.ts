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
