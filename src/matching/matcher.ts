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
import { manufacturerCandidateQuery, productSearchTerms } from "./searchFields.js";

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

function baselineEvidenceConfidence(manufacturer: ManufacturerDocument): number {
  const signals = [
    hasEvidence(manufacturer, ["company_name"]),
    hasEvidence(manufacturer, ["website"]),
    hasEvidence(manufacturer, ["categories", "subcategories", "formats"]),
    hasEvidence(manufacturer, ["certifications"]),
    hasEvidence(manufacturer, ["scrapedAt", "provenance.lastExtractedAt", "provenance.lastCrawledAt"]),
  ];
  const points = signals.filter(Boolean).length;
  return Math.round((points / signals.length) * 100);
}

function productIntentScore(
  requirement: MatchableRequirement,
  manufacturer: ManufacturerDocument,
): { score: number; reason?: string; matchedTerms: string[] } {
  const requirementText = [
    requirement.productName,
    requirement.description,
    ...(requirement.matchingCriteria?.categories ?? []),
    ...(requirement.matchingCriteria?.formats ?? []),
  ].filter(Boolean).join(" ");
  const requiredTerms = productSearchTerms(requirementText).slice(0, 18);
  if (requiredTerms.length === 0) return { score: 0, matchedTerms: [] };

  const manufacturerTerms = new Set([
    ...values(manufacturer, ["search.productTerms"]),
    ...productSearchTerms([
      ...values(manufacturer, ["categories", "subcategories", "formats"]),
      ...values(manufacturer, ["about_blurb", "service_model", "process_fingerprint"]),
    ]),
  ]);
  if (manufacturerTerms.size === 0) return { score: 0, matchedTerms: [] };

  const matchedTerms = requiredTerms.filter((term) => manufacturerTerms.has(term));
  const score = Math.round((matchedTerms.length / requiredTerms.length) * 100);
  return {
    score,
    matchedTerms,
    ...(matchedTerms.length > 0
      ? { reason: `Matched product intent: ${matchedTerms.slice(0, 6).join(", ")}` }
      : {}),
  };
}

function positiveEvidenceStatus(manufacturer: ManufacturerDocument): "confirmed" | "inferred" {
  const status = values(manufacturer, ["fact_status", "capability_status", "verification_status"]);
  return status.some((value) => value.includes("infer")) ? "inferred" : "confirmed";
}

function labelizeField(field: string): string {
  return {
    geography: "geography",
    categories: "category",
    otc: "OTC capability",
    moq: "MOQ band",
    certifications: "certifications",
    formats: "format overlap",
    capacity: "capacity fit",
    "product-intent": "product intent",
  }[field] ?? field;
}

function buildMatchExplanation(params: {
  fitScore: number | null;
  scoreMode: string;
  matchedFields: string[];
  criteria: Array<{ key: string; label: string; kind: "eligibility" | "fit"; status: "confirmed" | "missing" | "contradictory" | "inferred"; detail: string }>;
  noExplicitCriteria: boolean;
  noFitPreferences: boolean;
  allRequestedSoftMissed: boolean;
}): { headline: string; detail: string } {
  const matchedSoft = params.criteria
    .filter((criterion) => criterion.kind === "fit" && ["confirmed", "inferred"].includes(criterion.status))
    .map((criterion) => criterion.label)
    .slice(0, 3);
  const matchedHard = params.matchedFields
    .filter((field) => ["geography", "categories", "otc", "moq"].includes(field))
    .map(labelizeField)
    .slice(0, 3);

  if (params.noExplicitCriteria) {
    return {
      headline: "Baseline match",
      detail: "No explicit fit preferences were supplied, so the result is ranked primarily by eligibility and evidence freshness.",
    };
  }

  if (params.noFitPreferences) {
    return {
      headline: "Auto-pass on fit preferences",
      detail: `Hard filters passed${matchedHard.length > 0 ? `: ${matchedHard.join(", ")}` : ""}. Omitted soft preferences were auto-passed, so the score reflects eligibility and evidence quality (${params.scoreMode}).`,
    };
  }

  if (params.allRequestedSoftMissed) {
    return {
      headline: "Requested fit criteria missed",
      detail: "The manufacturer passed eligibility, but none of the requested soft fit preferences matched, so the score was reduced to zero.",
    };
  }

  const topSignals = [...matchedHard, ...matchedSoft].filter(Boolean).slice(0, 3);
  return {
    headline: params.fitScore === null
      ? "Evidence-based eligibility"
      : params.fitScore >= 80
        ? "Strong match"
        : params.fitScore >= 50
          ? "Moderate match"
          : "Limited match",
    detail: topSignals.length > 0
      ? `Top signals: ${topSignals.join(", ")}. Score mode: ${params.scoreMode}.`
      : `Score mode: ${params.scoreMode}. Evidence was ranked using the available manufacturer data.`,
  };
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
  if (rawRequired === undefined || rawRequired === false || flatten(rawRequired).length === 0) {
    return { applied: false, passed: true };
  }

  if (filter.mode === "required-boolean") {
    const passed = filter.manufacturerPaths.some((path) => flatten(valueAtPath(manufacturer, path)).some(truthy));
    return {
      applied: true,
      passed,
      reason: passed
        ? `Hard filter passed (${filter.label}): manufacturer confirms required capability`
        : `Hard filter failed (${filter.label}): required capability not found`,
    };
  }

  const required = values(requirement, [filter.requirementPath]);
  const available = values(manufacturer, filter.manufacturerPaths);
  const matches = overlap(required, available);
  const sampledAvailable = available.slice(0, 5).join(", ");
  return {
    applied: true,
    passed: matches.length > 0,
    reason: matches.length > 0
      ? `Hard filter passed (${filter.label}): matched ${matches.join(", ")} (requested: ${required.join(", ")})`
      : `Hard filter failed (${filter.label}): requested ${required.join(", ")}; manufacturer offers ${sampledAvailable || "no mapped values"}`,
  };
}

function scoreSoftFactor(
  factor: SoftScoreConfig,
  requirement: MatchableRequirement,
  manufacturer: ManufacturerDocument,
): { applied: boolean; ratio: number; reason?: string } {
  const rawRequired = valueAtPath(requirement, factor.requirementPath);
  if (rawRequired === undefined || flatten(rawRequired).length === 0) {
    return { applied: false, ratio: 0 };
  }

  if (factor.mode === "capability-overlap") {
    const required = values(requirement, [factor.requirementPath]);
    const matches = overlap(required, capabilityValues(manufacturer, factor.manufacturerPaths));
    const ratio = required.length === 0 ? 0 : matches.length / required.length;
    return {
      applied: true,
      ratio,
      reason: matches.length > 0
        ? `Soft score (${factor.label}): matched ${matches.length}/${required.length} requested values (${matches.join(", ")})`
        : `Soft score (${factor.label}): 0/${required.length} requested values matched`,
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
      reason: available > 0
        ? `Soft score (${factor.label}): annual capacity ${available.toLocaleString("en-US")} units (${Math.round(ratio * 100)}% fit vs ${required.toLocaleString("en-US")})`
        : `Soft score (${factor.label}): no annual capacity data published`,
    };
  }

  const required = values(requirement, [factor.requirementPath]);
  const matches = overlap(required, values(manufacturer, factor.manufacturerPaths));
  const ratio = required.length === 0 ? 0 : matches.length / required.length;
  return {
    applied: true,
    ratio,
    reason: matches.length > 0
      ? `Soft score (${factor.label}): matched ${matches.length}/${required.length} requested values (${matches.join(", ")})`
      : `Soft score (${factor.label}): 0/${required.length} requested values matched`,
  };
}

function matchManufacturer(
  requirement: MatchableRequirement,
  manufacturer: ManufacturerDocument,
): ManufacturerMatch | undefined {
  const website = typeof manufacturer.website === "string" ? manufacturer.website : undefined;
  const manufacturerId = manufacturer._id.toHexString();
  const companyName = typeof manufacturer.company_name === "string" ? manufacturer.company_name : "Unknown manufacturer";
  const entityTypes = values(manufacturer, ["entity_type"]);
  if (entityTypes.length > 0 && !entityTypes.includes("contract manufacturer") && !entityTypes.includes("unknown")) {
    return undefined;
  }
  const hardResults = matchingConfig.hardFilters.map((filter) => ({
    filter,
    result: applyHardFilter(filter, requirement, manufacturer),
  }));
  if (hardResults.some(({ result }) => result.applied && !result.passed)) {
    return undefined;
  }

  const reasons = [
    `Eligibility gate passed: ${hardResults.filter(({ result }) => result.applied).length} hard filter${hardResults.filter(({ result }) => result.applied).length === 1 ? "" : "s"}`,
    ...hardResults.flatMap(({ result }) => result.reason ? [result.reason] : []),
  ];
  const matchedFields = hardResults.flatMap(({ filter, result }) => result.applied && result.passed ? [filter.key] : []);
  const appliedHardFilterCount = hardResults.filter(({ result }) => result.applied).length;
  const allSoftResults = matchingConfig.softScores.map((factor) => ({
    factor,
    result: scoreSoftFactor(factor, requirement, manufacturer),
  }));
  const softResults = allSoftResults.filter(({ result }) => result.applied);
  const totalSoftWeight = allSoftResults.reduce((sum, { factor }) => sum + factor.weight, 0);
  const appliedSoftWeight = softResults.reduce((sum, { factor }) => sum + factor.weight, 0);
  const weightedAppliedScore = softResults.reduce((sum, { factor, result }) => sum + factor.weight * result.ratio, 0);
  const autoPassWeight = Math.max(0, totalSoftWeight - appliedSoftWeight);
  const weightedScore = weightedAppliedScore + autoPassWeight;
  const weightedFitScore = totalSoftWeight === 0 ? null : Math.round((weightedScore / totalSoftWeight) * 100);
  const intent = productIntentScore(requirement, manufacturer);

  for (const { factor, result } of softResults) {
    if (result.reason) reasons.push(`${result.reason} · weight ${factor.weight}% · contribution ${Math.round(result.ratio * factor.weight)} pts`);
    if (result.ratio > 0) matchedFields.push(factor.key);
  }
  for (const { filter, result } of hardResults) {
    if (!result.applied) reasons.push(`Hard filter auto-pass (${filter.label}): requirement not provided by user`);
  }
  for (const { factor, result } of allSoftResults) {
    if (!result.applied) reasons.push(`Fit preference auto-pass (${factor.label}): preference not provided by user · weight ${factor.weight}% · contribution ${factor.weight} pts`);
  }
  for (const { result } of allSoftResults) {
    if (!result.applied && result.reason) reasons.push(result.reason);
  }
  if (intent.reason) {
    reasons.push(intent.reason);
    matchedFields.push("product-intent");
  }
  if (reasons.length === 0) reasons.push("Limited matching evidence available for this manufacturer profile");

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
  const evidencePoints = criteria.reduce((sum, criterion) => sum +
    (criterion.status === "confirmed" ? 1 : criterion.status === "inferred" ? 0.6 : 0), 0);
  const criteriaConfidence = criteria.length === 0 ? 0 : (evidencePoints / criteria.length) * 100;
  const reportedCompleteness = positiveNumbers(manufacturer, ["profile_completeness_pct"])[0];
  const fallbackConfidence = criteria.length === 0 ? baselineEvidenceConfidence(manufacturer) : criteriaConfidence;
  const evidenceConfidence = Math.round(reportedCompleteness === undefined
    ? fallbackConfidence
    : Math.min(100, fallbackConfidence * 0.7 + reportedCompleteness * 0.3));
  const noExplicitCriteria = appliedHardFilterCount === 0 && softResults.length === 0;
  const noFitPreferences = softResults.length === 0;
  const allRequestedSoftMissed = softResults.length > 0 && softResults.every(({ result }) => result.ratio <= 0);
  const fitScore = allRequestedSoftMissed
    ? 0
    : noFitPreferences
    ? 100
    : (weightedFitScore ?? (intent.score > 0 ? intent.score : null));

  if (noExplicitCriteria) {
    reasons.push("No hard filters or fit preferences were provided; baseline fit score set to 100%.");
  } else if (noFitPreferences) {
    reasons.push("No fit preferences were provided; eligible manufacturer receives auto-pass baseline score of 100%.");
  }
  
  // Add simple unmatched requirements summary at the end
  const requestedCriteria = Object.entries({
    ...(requirement.matchingCriteria?.geography?.length ? { geography: true } : {}),
    ...(requirement.matchingCriteria?.categories?.length ? { categories: true } : {}),
    ...(requirement.matchingCriteria?.certifications?.length ? { certifications: true } : {}),
    ...(requirement.matchingCriteria?.formats?.length ? { formats: true } : {}),
    ...(requirement.matchingCriteria?.moqBands?.length ? { moqBands: true } : {}),
    ...(requirement.matchingCriteria?.otcRequired ? { otcRequired: true } : {}),
  }).map(([k]) => k);
  
  if (requestedCriteria.length > 0) {
    const unmatchedCriteria = requestedCriteria.filter((c) => !matchedFields.includes(c));
    if (unmatchedCriteria.length > 0) {
      reasons.push(`✗ Unmatched requirements: ${unmatchedCriteria.join(", ")}`);
    }
  }
  
  if (fitScore !== null) {
    const scoreMode = noExplicitCriteria || noFitPreferences
      ? "baseline-autopass"
      : allRequestedSoftMissed
        ? "weighted-failed"
        : autoPassWeight > 0
          ? "weighted-autopass"
      : (weightedFitScore === null ? "fallback" : "weighted");
    reasons.push(`Final score: ${fitScore}% (${scoreMode} scoring mode)`);
  }

  const matchExplanation = buildMatchExplanation({
    fitScore,
    scoreMode: fitScore === null
      ? "eligibility-only"
      : noExplicitCriteria || noFitPreferences
        ? "baseline-autopass"
        : allRequestedSoftMissed
          ? "weighted-failed"
          : autoPassWeight > 0
            ? "weighted-autopass"
            : (weightedFitScore === null ? "fallback" : "weighted"),
    matchedFields,
    criteria,
    noExplicitCriteria,
    noFitPreferences,
    allRequestedSoftMissed,
  });

  return {
    manufacturerId,
    companyName,
    ...(website === undefined ? {} : { website }),
    matchExplanation,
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
  const collection = database.collection<ManufacturerDocument>("scraped-data");
  const exactQuery = manufacturerCandidateQuery(requirement.matchingCriteria);
  const exactCandidates = await collection.find(exactQuery).sort({ scrapedAt: -1, _id: 1 }).limit(matchingConfig.candidateLimit).toArray();

  let manufacturers = exactCandidates;
  if (manufacturers.length < matchingConfig.candidateLimit) {
    const fallbackCandidates = await collection.find({ _id: { $nin: exactCandidates.map((candidate) => candidate._id) } })
      .sort({ scrapedAt: -1, _id: 1 })
      .limit(matchingConfig.candidateLimit - manufacturers.length)
      .toArray();
    manufacturers = [...manufacturers, ...fallbackCandidates];
  }

  const candidateCount = await collection.countDocuments(exactQuery);
  const passed: ManufacturerMatch[] = [];
  for (const manufacturer of manufacturers) {
    const result = matchManufacturer(requirement, manufacturer);
    if (result) passed.push(result);
  }
  const matches = passed
    .filter((match) => match.fitScore === null || match.fitScore > 0)
    .sort((left, right) => (right.fitScore ?? -1) - (left.fitScore ?? -1) ||
      right.evidenceConfidence - left.evidenceConfidence || left.companyName.localeCompare(right.companyName))
    .slice(0, matchingConfig.resultLimit);

  return {
    matches,
    evaluatedCount: manufacturers.length,
    candidateCount,
    retrievalTruncated: candidateCount > exactCandidates.length,
    hardFilterPassedCount: passed.length,
    ineligibleCount: manufacturers.length - passed.length,
  };
}
