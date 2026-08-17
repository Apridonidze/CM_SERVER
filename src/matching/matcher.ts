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
import { manufacturerHardFilterQuery, productSearchTerms } from "./searchFields.js";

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

function normalize(value: unknown): string {
  const normalized = String(value).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  return matchingConfig.aliases[normalized] ?? normalized;
}

const BRIEF_STOP_WORDS = new Set([
  "a", "an", "and", "for", "in", "of", "or", "the", "to", "with", "product", "products",
  "manufacture", "manufacturer", "manufacturing", "custom", "private", "label",
]);
const TERM_ALIASES: Record<string, string> = {
  sunscreen: "suncare", sunblock: "suncare", spf: "suncare",
  skincare: "skin", haircare: "hair", bodycare: "body",
};

function term(value: string): string {
  if (TERM_ALIASES[value]) return TERM_ALIASES[value];
  if (value.length > 4 && value.endsWith("ies")) return `${value.slice(0, -3)}y`;
  if (value.length > 4 && value.endsWith("es")) return value.slice(0, -2);
  if (value.length > 3 && value.endsWith("s")) return value.slice(0, -1);
  return value;
}

function terms(value: unknown): string[] {
  return [...new Set(flatten(value).flatMap((item) => normalize(item).split(" "))
    .map(term).filter((item) => item.length >= 3 && !BRIEF_STOP_WORDS.has(item)))];
}

function specificationTerms(value: unknown): string[] {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return [];
  return [...new Set(Object.entries(value as Record<string, unknown>).flatMap(([key, item]) => {
    if (item === false || item === null || item === undefined || item === "") return [];
    return [...terms(key), ...terms(item)];
  }))];
}

function positiveNumbers(source: unknown, paths: string[]): number[] {
  return paths.flatMap((path) => flatten(valueAtPath(source, path)))
    .filter((value) => typeof value === "number" || (typeof value === "string" && /^\d+(?:\.\d+)?$/.test(value.trim())))
    .map(Number).filter((value) => Number.isFinite(value) && value > 0);
}

function values(source: unknown, paths: string[]): string[] {
  return [...new Set(paths.flatMap((path) => flatten(valueAtPath(source, path))).map(normalize).filter(Boolean))];
}

function capabilityValues(source: unknown, paths: string[]): string[] {
  return [...new Set(paths.flatMap((path) => {
    const raw = valueAtPath(source, path);
    const found = flatten(raw);
    const pathLabel = path.split(".").at(-1)?.replace(/^offers_/, "").replace(/_capability$/, "") ?? path;
    const labels = found.some(truthy) ? [normalize(pathLabel)] : [];
    return [...labels, ...found.map(normalize).filter((value) => value && value !== "true")];
  }))];
}

function overlap(required: string[], available: string[]): string[] {
  const availableSet = new Set(available);
  return required.filter((item) => availableSet.has(item));
}

function truthy(value: unknown): boolean {
  if (value === true) return true;
  return ["true", "yes", "available", "capable"].includes(normalize(value));
}

function hasEvidence(manufacturer: ManufacturerDocument, paths: string[]): boolean {
  return paths.some((path) => flatten(valueAtPath(manufacturer, path)).length > 0);
}

function positiveEvidenceStatus(manufacturer: ManufacturerDocument): "confirmed" | "inferred" {
  const status = values(manufacturer, ["fact_status", "capability_status", "verification_status"]);
  return status.some((value) => value.includes("infer")) ? "inferred" : "confirmed";
}

function manufacturerFreshness(manufacturer: ManufacturerDocument): ManufacturerMatch["freshness"] {
  const dates = ["provenance.lastExtractedAt", "provenance.lastCrawledAt", "last_enriched_at", "scrapedAt"]
    .flatMap((path) => flatten(valueAtPath(manufacturer, path)))
    .map((value) => value instanceof Date ? value : new Date(String(value)))
    .filter((value) => !Number.isNaN(value.getTime()))
    .sort((left, right) => right.getTime() - left.getTime());
  const lastConfirmedAt = dates[0];
  if (!lastConfirmedAt) return { status: "unknown" };
  const ageDays = Math.max(0, (Date.now() - lastConfirmedAt.getTime()) / 86_400_000);
  return {
    status: ageDays <= 90 ? "fresh" : ageDays <= 365 ? "aging" : "stale",
    lastConfirmedAt,
  };
}

function applyHardFilter(
  filter: HardFilterConfig,
  requirement: MatchableRequirement,
  manufacturer: ManufacturerDocument,
): { applied: boolean; passed: boolean; reason?: string } {
  const rawRequired = valueAtPath(requirement, filter.requirementPath);
  if (rawRequired === undefined ||
      (filter.mode !== "forbidden-boolean" && rawRequired === false) ||
      (filter.mode !== "forbidden-boolean" && flatten(rawRequired).length === 0)) {
    return { applied: false, passed: true };
  }

  if (filter.mode === "required-boolean") {
    const passed = filter.manufacturerPaths.some((path) => flatten(valueAtPath(manufacturer, path)).some(truthy));
    return { applied: true, passed, ...(passed ? { reason: `Has required ${filter.label}` } : {}) };
  }

  if (filter.mode === "forbidden-boolean") {
    if (rawRequired === true) return { applied: false, passed: true };
    const forbidden = filter.manufacturerPaths.some((path) => flatten(valueAtPath(manufacturer, path)).some(truthy));
    return { applied: true, passed: !forbidden, ...(!forbidden ? { reason: `Meets required ${filter.label}` } : {}) };
  }

  if (filter.mode === "minimum-number") {
    const available = positiveNumbers(manufacturer, filter.manufacturerPaths);
    const passed = available.some((value) => value >= Number(rawRequired));
    return { applied: true, passed, ...(passed ? { reason: `Meets required ${filter.label}` } : {}) };
  }

  const required = values(requirement, [filter.requirementPath]);
  const available = filter.mode === "capability-overlap"
    ? capabilityValues(manufacturer, filter.manufacturerPaths)
    : values(manufacturer, filter.manufacturerPaths);
  const matches = overlap(required, available);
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
  if (rawRequired === undefined || (factor.mode !== "lead-time-fit" && flatten(rawRequired).length === 0)) {
    return { applied: false, ratio: 0 };
  }

  if (factor.mode === "product-fit" || factor.mode === "specification-fit") {
    const required = factor.mode === "product-fit"
      ? terms([requirement.productName, requirement.description])
      : specificationTerms(rawRequired);
    if (required.length === 0) return { applied: false, ratio: 0 };
    const availableEvidence = factor.manufacturerPaths.flatMap((path) => {
      const evidence = flatten(valueAtPath(manufacturer, path));
      return evidence.some((value) => value === true || (typeof value === "string" && value.trim() !== ""))
        ? [path, ...evidence]
        : evidence;
    });
    const available = new Set(terms(availableEvidence));
    const matches = required.filter((item) => available.has(item));
    const ratio = matches.length / required.length;
    return {
      applied: true,
      ratio,
      reason: matches.length > 0
        ? `Matched ${factor.label}: ${matches.join(", ")}`
        : `No evidence matched the requested ${factor.label}`,
    };
  }

  if (factor.mode === "lead-time-fit") {
    const requiredDate = rawRequired instanceof Date ? rawRequired : new Date(String(rawRequired));
    if (Number.isNaN(requiredDate.getTime())) return { applied: false, ratio: 0 };
    const leadTimes = positiveNumbers(manufacturer, factor.manufacturerPaths);
    if (leadTimes.length === 0) {
      return { applied: false, ratio: 0, reason: "Delivery fit unknown: manufacturer lead time is not published" };
    }
    const availableDays = Math.max(0, Math.ceil((requiredDate.getTime() - Date.now()) / 86_400_000));
    const leadTime = Math.min(...leadTimes);
    const ratio = leadTime <= availableDays ? 1 : Math.max(0, availableDays / leadTime);
    return { applied: true, ratio, reason: `Typical lead time ${leadTime} days; ${availableDays} days available` };
  }

  if (factor.mode === "price-fit") {
    const prices = positiveNumbers(manufacturer, factor.manufacturerPaths);
    if (prices.length === 0) {
      return { applied: false, ratio: 0, reason: "Price fit unknown: manufacturer unit pricing is not published" };
    }
    const publishedCurrency = values(manufacturer, ["price_currency", "currency"])[0];
    if (requirement.currency && publishedCurrency && normalize(requirement.currency) !== publishedCurrency) {
      return { applied: false, ratio: 0, reason: `Price fit unknown: published pricing is in ${publishedCurrency.toUpperCase()}` };
    }
    const price = Math.min(...prices);
    const target = Number(rawRequired);
    const ratio = price <= target ? 1 : Math.max(0, target / price);
    return { applied: true, ratio, reason: `Published unit price ${price} versus target ${target}` };
  }

  if (factor.mode === "capability-overlap") {
    const required = values(requirement, [factor.requirementPath]);
    const matches = overlap(required, capabilityValues(manufacturer, factor.manufacturerPaths));
    const ratio = required.length === 0 ? 0 : matches.length / required.length;
    return {
      applied: true,
      ratio,
      ...(matches.length > 0
        ? { reason: `Matched ${matches.length}/${required.length} requested ${factor.label}: ${matches.join(", ")}` }
        : {}),
    };
  }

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
  const entityTypes = values(manufacturer, ["entity_type"]);
  if (entityTypes.length > 0 && !entityTypes.includes("contract manufacturer") && !entityTypes.includes("unknown")) {
    return undefined;
  }
  const hardResults = matchingConfig.hardFilters.map((filter) => ({
    filter,
    result: applyHardFilter(filter, requirement, manufacturer),
  }));
  if (hardResults.some(({ result }) => result.applied && !result.passed)) return undefined;

  const minimumOrders = positiveNumbers(manufacturer, ["moq_units_low", "min_batch_size"]);
  const maximumRuns = positiveNumbers(manufacturer, ["max_batch_size"]);
  const minimumOrder = minimumOrders.length > 0 ? Math.max(...minimumOrders) : undefined;
  const maximumRun = maximumRuns.length > 0 ? Math.min(...maximumRuns) : undefined;
  if (minimumOrder !== undefined && requirement.quantity < minimumOrder) return undefined;
  if (maximumRun !== undefined && requirement.quantity > maximumRun) return undefined;

  const reasons = hardResults.flatMap(({ result }) => result.reason ? [result.reason] : []);
  const matchedFields = hardResults.flatMap(({ filter, result }) => result.applied && result.passed ? [filter.key] : []);
  const appliedHardFilterCount = hardResults.filter(({ result }) => result.applied).length;
  const allSoftResults = matchingConfig.softScores.map((factor) => ({
    factor,
    result: scoreSoftFactor(factor, requirement, manufacturer),
  }));
  const productResult = allSoftResults.find(({ factor }) => factor.mode === "product-fit")?.result;
  if (productResult?.applied && productResult.ratio === 0) return undefined;
  const softResults = allSoftResults.filter(({ result }) => result.applied);
  const totalWeight = softResults.reduce((sum, { factor }) => sum + factor.weight, 0);
  const weightedScore = softResults.reduce((sum, { factor, result }) => sum + factor.weight * result.ratio, 0);
  const fitScore = totalWeight === 0 ? null : Math.round((weightedScore / totalWeight) * 100);

  for (const { factor, result } of softResults) {
    if (result.reason) reasons.push(result.reason);
    if (result.ratio > 0) matchedFields.push(factor.key);
  }
  for (const { result } of allSoftResults) {
    if (!result.applied && result.reason) reasons.push(result.reason);
  }
  if (minimumOrder !== undefined || maximumRun !== undefined) {
    reasons.push(`Requested quantity ${requirement.quantity.toLocaleString("en-US")} fits published production limits`);
    matchedFields.push("quantity");
  }
  if (reasons.length === 0) reasons.push("No matching criteria were supplied; manufacturer was not filtered");

  const evidenceStatus = positiveEvidenceStatus(manufacturer);
  const criteria = [
    ...hardResults.flatMap(({ filter, result }) => !result.applied ? [] : [{
      key: filter.key,
      label: filter.label,
      kind: "eligibility" as const,
      status: evidenceStatus,
      detail: result.reason ?? `Passed required ${filter.label}`,
    }]),
    ...allSoftResults.flatMap(({ factor, result }) => {
      const requested = valueAtPath(requirement, factor.requirementPath) !== undefined;
      if (!requested) return [];
      const available = hasEvidence(manufacturer, factor.manufacturerPaths);
      const status = result.ratio > 0
        ? evidenceStatus
        : available && result.applied ? "contradictory" as const : "missing" as const;
      return [{
        key: factor.key,
        label: factor.label,
        kind: "fit" as const,
        status,
        detail: result.reason ?? (status === "missing"
          ? `Manufacturer has no published ${factor.label} evidence`
          : `Published evidence does not match requested ${factor.label}`),
      }];
    }),
  ];
  if (minimumOrder !== undefined || maximumRun !== undefined) criteria.push({
    key: "quantity", label: "order quantity", kind: "eligibility", status: evidenceStatus,
    detail: `Requested quantity ${requirement.quantity.toLocaleString("en-US")} fits published production limits`,
  });
  const evidencePoints = criteria.reduce((sum, criterion) => sum +
    (criterion.status === "confirmed" ? 1 : criterion.status === "inferred" ? 0.6 : 0), 0);
  const criteriaConfidence = criteria.length === 0 ? 0 : (evidencePoints / criteria.length) * 100;
  const reportedCompleteness = positiveNumbers(manufacturer, ["profile_completeness_pct"])[0];
  const evidenceConfidence = Math.round(reportedCompleteness === undefined
    ? criteriaConfidence
    : Math.min(100, criteriaConfidence * 0.7 + reportedCompleteness * 0.3));

  const website = typeof manufacturer.website === "string" ? manufacturer.website : undefined;
  return {
    manufacturerId: manufacturer._id.toHexString(),
    companyName: typeof manufacturer.company_name === "string" ? manufacturer.company_name : "Unknown manufacturer",
    ...(website === undefined ? {} : { website }),
    eligibility: { status: "eligible", confirmedCriteria: criteria.filter((item) =>
      item.kind === "eligibility" && ["confirmed", "inferred"].includes(item.status)).length },
    fitScore,
    evidenceConfidence,
    freshness: manufacturerFreshness(manufacturer),
    criteria,
    percentage: fitScore ?? 0,
    reasons,
    matchedFields,
  };
}

export { matchManufacturer };

export async function findMatchingManufacturers(
  database: Db,
  requirement: MatchableRequirement,
): Promise<MatchingResult> {
  const requiredProductTerms = productSearchTerms([requirement.productName, requirement.description]);
  const [retrieval] = await database.collection<ManufacturerDocument>("scraped-data").aggregate<{
    candidates: ManufacturerDocument[];
    total: Array<{ count: number }>;
  }>([
    { $match: manufacturerHardFilterQuery(requirement.matchingCriteria) },
    { $set: {
      _retrievalScore: { $size: { $setIntersection: [
        { $ifNull: ["$search.productTerms", []] }, requiredProductTerms,
      ] } },
    } },
    { $sort: { _retrievalScore: -1, scrapedAt: -1, _id: 1 } },
    { $facet: {
      candidates: [{ $limit: matchingConfig.candidateLimit }],
      total: [{ $count: "count" }],
    } },
  ]).toArray();
  const manufacturers = retrieval?.candidates ?? [];
  const candidateCount = retrieval?.total[0]?.count ?? manufacturers.length;
  const passed = manufacturers.flatMap((manufacturer) => {
    const match = matchManufacturer(requirement, manufacturer);
    return match ? [match] : [];
  });
  const matches = passed
    .filter((match) => match.fitScore === null || match.fitScore > 0)
    .sort((left, right) => (right.fitScore ?? -1) - (left.fitScore ?? -1) ||
      right.evidenceConfidence - left.evidenceConfidence || left.companyName.localeCompare(right.companyName))
    .slice(0, matchingConfig.resultLimit);

  return {
    matches,
    evaluatedCount: manufacturers.length,
    candidateCount,
    retrievalTruncated: candidateCount > manufacturers.length,
    hardFilterPassedCount: passed.length,
    ineligibleCount: manufacturers.length - passed.length,
  };
}
