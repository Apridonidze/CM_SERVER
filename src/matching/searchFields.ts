import matchingConfig from "./config.js";
import type { ManufacturerDocument, MatchingCriteria } from "./types.js";

export const MANUFACTURER_SEARCH_VERSION = 3;
export const REQUIREMENT_SEARCH_VERSION = 2;

function valueAtPath(source: unknown, path: string): unknown {
  return path.split(".").reduce<unknown>((value, key) => {
    if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
    return (value as Record<string, unknown>)[key];
  }, source);
}

function flatten(value: unknown): unknown[] {
  if (Array.isArray(value)) return value.flatMap(flatten);
  if (value instanceof Date) return [value];
  if (typeof value === "object" && value !== null) return Object.values(value).flatMap(flatten);
  return value === undefined || value === null || value === "" ? [] : [value];
}

export function normalizeMatchingValue(value: unknown): string {
  const normalized = String(value).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  return matchingConfig.aliases[normalized] ?? normalized;
}

function normalizedValues(source: unknown, paths: string[]): string[] {
  return [...new Set(paths.flatMap((path) => flatten(valueAtPath(source, path)))
    .map(normalizeMatchingValue).filter(Boolean))];
}

const PRODUCT_STOP_WORDS = new Set(["and", "for", "the", "with", "product", "products", "manufacturing"]);
const PRODUCT_ALIASES: Record<string, string> = {
  sunscreen: "suncare", sunblock: "suncare", spf: "suncare",
  skincare: "skin", haircare: "hair", bodycare: "body",
};

export function productSearchTerms(value: unknown): string[] {
  const raw = flatten(value).flatMap((item) => normalizeMatchingValue(item).split(" "));
  return [...new Set(raw.map((item) => {
    if (PRODUCT_ALIASES[item]) return PRODUCT_ALIASES[item];
    if (item.length > 4 && item.endsWith("ies")) return `${item.slice(0, -3)}y`;
    if (item.length > 4 && item.endsWith("es")) return item.slice(0, -2);
    if (item.length > 3 && item.endsWith("s")) return item.slice(0, -1);
    return item;
  }).filter((item) => item.length >= 3 && !PRODUCT_STOP_WORDS.has(item)))];
}

function isTruthy(value: unknown): boolean {
  if (value === true) return true;
  return ["true", "yes", "available", "capable"].includes(normalizeMatchingValue(value));
}

function normalizedCapabilities(source: unknown, paths: string[]): string[] {
  return [...new Set(paths.flatMap((path) => {
    const raw = flatten(valueAtPath(source, path));
    const pathLabel = path.split(".").at(-1)?.replace(/^offers_/, "").replace(/_capability$/, "") ?? path;
    return [
      ...(raw.some(isTruthy) ? [normalizeMatchingValue(pathLabel)] : []),
      ...raw.map(normalizeMatchingValue).filter((value) => value && value !== "true"),
    ];
  }))];
}

export interface ManufacturerSearchFields {
  productTerms: string[];
  geography: string[];
  categories: string[];
  serviceModels: string[];
  processes: string[];
  otcMonographs: string[];
  moqBands: string[];
  certifications: string[];
  formats: string[];
  otcCapable: boolean;
}

export function buildManufacturerSearchFields(manufacturer: ManufacturerDocument): ManufacturerSearchFields {
  const hardPaths = (key: string) => matchingConfig.hardFilters.find((filter) => filter.key === key)?.manufacturerPaths ?? [];
  const hardValues = (key: string) => {
    const filter = matchingConfig.hardFilters.find((candidate) => candidate.key === key);
    return filter?.mode === "capability-overlap"
      ? normalizedCapabilities(manufacturer, filter.manufacturerPaths)
      : normalizedValues(manufacturer, filter?.manufacturerPaths ?? []);
  };
  const softPaths = (key: string) => matchingConfig.softScores.find((factor) => factor.key === key)?.manufacturerPaths ?? [];
  const otcPaths = hardPaths("otc");

  return {
    productTerms: productSearchTerms(normalizedValues(manufacturer, [
      "categories", "subcategories", "formats", "process_fingerprint", "service_model", "about_blurb",
    ])),
    geography: hardValues("geography"),
    categories: hardValues("categories"),
    serviceModels: hardValues("serviceModels"),
    processes: hardValues("processes"),
    otcMonographs: hardValues("otcMonographs"),
    moqBands: hardValues("moq"),
    certifications: normalizedValues(manufacturer, softPaths("certifications")),
    formats: normalizedValues(manufacturer, softPaths("formats")),
    otcCapable: otcPaths.some((path) => flatten(valueAtPath(manufacturer, path)).some(isTruthy)),
  };
}

export function normalizedRequirementValues(values: string[] | undefined): string[] {
  return [...new Set((values ?? []).map(normalizeMatchingValue).filter(Boolean))];
}

export interface RequirementSearchFields {
  geography: string[];
  categories: string[];
  serviceModels: string[];
  processes: string[];
  otcMonographs: string[];
  moqBands: string[];
  otcRequired: boolean;
}

export function buildRequirementSearchFields(criteria: MatchingCriteria | undefined): RequirementSearchFields {
  return {
    geography: normalizedRequirementValues(criteria?.geography),
    categories: normalizedRequirementValues(criteria?.categories),
    serviceModels: normalizedRequirementValues(criteria?.serviceModels),
    processes: normalizedRequirementValues(criteria?.processes),
    otcMonographs: normalizedRequirementValues(criteria?.otcMonographs),
    moqBands: normalizedRequirementValues(criteria?.moqBands),
    otcRequired: criteria?.otcRequired === true,
  };
}

export function manufacturerHardFilterQuery(criteria: MatchingCriteria | undefined): Record<string, unknown> {
  if (!criteria) return {};
  const clauses: Record<string, unknown>[] = [];
  const addOverlap = (field: string, required: string[] | undefined) => {
    const normalized = normalizedRequirementValues(required);
    if (normalized.length > 0) clauses.push({
      $or: [{ [`search.${field}`]: { $in: normalized } }, { searchVersion: { $ne: MANUFACTURER_SEARCH_VERSION } }],
    });
  };

  addOverlap("geography", criteria.geography);
  addOverlap("categories", criteria.categories);
  addOverlap("serviceModels", criteria.serviceModels);
  addOverlap("processes", criteria.processes);
  addOverlap("otcMonographs", criteria.otcMonographs);
  addOverlap("moqBands", criteria.moqBands);
  if (criteria.otcRequired) clauses.push({
    $or: [{ "search.otcCapable": true }, { searchVersion: { $ne: MANUFACTURER_SEARCH_VERSION } }],
  });
  return clauses.length === 0 ? {} : { $and: clauses };
}
