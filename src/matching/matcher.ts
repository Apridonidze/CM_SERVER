import type { Db } from "mongodb";
import matchingConfig from "./config.js";
import type {
  HardFilterConfig,
  ManufacturerDocument,
  ManufacturerMatch,
  MatchableRequirement,
  MatchingResult,
  SoftScoreConfig,
} from "./types.js";
import { manufacturerHardFilterQuery } from "./searchFields.js";

function valueAtPath(source: unknown, path: string): unknown {
  return path.split(".").reduce<unknown>((value, key) => {
    if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
    return (value as Record<string, unknown>)[key];
  }, source);
}

function flatten(value: unknown): unknown[] {
  if (Array.isArray(value)) return value.flatMap(flatten);
  if (typeof value === "object" && value !== null) return Object.values(value).flatMap(flatten);
  return value === undefined || value === null || value === "" ? [] : [value];
}

function normalize(value: unknown): string {
  const normalized = String(value).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  return matchingConfig.aliases[normalized] ?? normalized;
}

function values(source: unknown, paths: string[]): string[] {
  return [...new Set(paths.flatMap((path) => flatten(valueAtPath(source, path))).map(normalize).filter(Boolean))];
}

function overlap(required: string[], available: string[]): string[] {
  const availableSet = new Set(available);
  return required.filter((item) => availableSet.has(item));
}

function truthy(value: unknown): boolean {
  if (value === true) return true;
  return ["true", "yes", "available", "capable"].includes(normalize(value));
}

function applyHardFilter(
  filter: HardFilterConfig,
  requirement: MatchableRequirement,
  manufacturer: ManufacturerDocument,
): { applied: boolean; passed: boolean; reason?: string } {
  const rawRequired = valueAtPath(requirement, filter.requirementPath);
  if (rawRequired === undefined || rawRequired === false || flatten(rawRequired).length === 0) {
    return { applied: false, passed: true };
  }

  if (filter.mode === "required-boolean") {
    const passed = filter.manufacturerPaths.some((path) => flatten(valueAtPath(manufacturer, path)).some(truthy));
    return { applied: true, passed, ...(passed ? { reason: `Has required ${filter.label}` } : {}) };
  }

  const required = values(requirement, [filter.requirementPath]);
  const matches = overlap(required, values(manufacturer, filter.manufacturerPaths));
  return {
    applied: true,
    passed: matches.length > 0,
    ...(matches.length > 0 ? { reason: `Matched ${filter.label}: ${matches.join(", ")}` } : {}),
  };
}

function scoreSoftFactor(
  factor: SoftScoreConfig,
  requirement: MatchableRequirement,
  manufacturer: ManufacturerDocument,
): { applied: boolean; ratio: number; reason?: string } {
  const rawRequired = valueAtPath(requirement, factor.requirementPath);
  if (rawRequired === undefined || flatten(rawRequired).length === 0) return { applied: false, ratio: 0 };

  if (factor.mode === "capacity-fit") {
    const required = Number(rawRequired);
    const available = Math.max(0, ...factor.manufacturerPaths.flatMap((path) =>
      flatten(valueAtPath(manufacturer, path)).map(Number).filter(Number.isFinite)));
    const ratio = available === 0 ? 0 : Math.min(1, available / required);
    return {
      applied: true,
      ratio,
      ...(available > 0
        ? { reason: `Annual capacity ${available.toLocaleString("en-US")} units (${Math.round(ratio * 100)}% fit)` }
        : {}),
    };
  }

  const required = values(requirement, [factor.requirementPath]);
  const matches = overlap(required, values(manufacturer, factor.manufacturerPaths));
  const ratio = required.length === 0 ? 0 : matches.length / required.length;
  return {
    applied: true,
    ratio,
    ...(matches.length > 0
      ? { reason: `Matched ${matches.length}/${required.length} requested ${factor.label}: ${matches.join(", ")}` }
      : {}),
  };
}

function matchManufacturer(
  requirement: MatchableRequirement,
  manufacturer: ManufacturerDocument,
): ManufacturerMatch | undefined {
  const hardResults = matchingConfig.hardFilters.map((filter) => ({
    filter,
    result: applyHardFilter(filter, requirement, manufacturer),
  }));
  if (hardResults.some(({ result }) => result.applied && !result.passed)) return undefined;

  const reasons = hardResults.flatMap(({ result }) => result.reason ? [result.reason] : []);
  const matchedFields = hardResults.flatMap(({ filter, result }) => result.applied && result.passed ? [filter.key] : []);
  const appliedHardFilterCount = hardResults.filter(({ result }) => result.applied).length;
  const softResults = matchingConfig.softScores.map((factor) => ({
    factor,
    result: scoreSoftFactor(factor, requirement, manufacturer),
  })).filter(({ result }) => result.applied);
  const totalWeight = softResults.reduce((sum, { factor }) => sum + factor.weight, 0);
  const weightedScore = softResults.reduce((sum, { factor, result }) => sum + factor.weight * result.ratio, 0);
  const percentage = totalWeight === 0
    ? (appliedHardFilterCount > 0 ? 100 : 0)
    : Math.round((weightedScore / totalWeight) * 100);

  for (const { factor, result } of softResults) {
    if (result.reason) reasons.push(result.reason);
    if (result.ratio > 0) matchedFields.push(factor.key);
  }
  if (reasons.length === 0) reasons.push("No matching criteria were supplied; manufacturer was not filtered");

  const website = typeof manufacturer.website === "string" ? manufacturer.website : undefined;
  return {
    manufacturerId: manufacturer._id.toHexString(),
    companyName: typeof manufacturer.company_name === "string" ? manufacturer.company_name : "Unknown manufacturer",
    ...(website === undefined ? {} : { website }),
    percentage,
    reasons,
    matchedFields,
  };
}

export async function findMatchingManufacturers(
  database: Db,
  requirement: MatchableRequirement,
): Promise<MatchingResult> {
  const manufacturers = await database.collection<ManufacturerDocument>("scraped-data")
    .find(manufacturerHardFilterQuery(requirement.matchingCriteria))
    .limit(matchingConfig.candidateLimit)
    .toArray();
  const passed = manufacturers.flatMap((manufacturer) => {
    const match = matchManufacturer(requirement, manufacturer);
    return match ? [match] : [];
  });
  const matches = passed
    .filter((match) => match.percentage > 0)
    .sort((left, right) => right.percentage - left.percentage || left.companyName.localeCompare(right.companyName))
    .slice(0, matchingConfig.resultLimit);

  return { matches, evaluatedCount: manufacturers.length, hardFilterPassedCount: passed.length };
}
