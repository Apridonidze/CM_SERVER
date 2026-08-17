import type { ObjectId } from "mongodb";

export interface MatchingCriteria {
  geography?: string[];
  categories?: string[];
  serviceModels?: string[];
  processes?: string[];
  otcMonographs?: string[];
  otcRequired?: boolean;
  moqBands?: string[];
  certifications?: string[];
  formats?: string[];
  testingCapabilities?: string[];
  sustainability?: string[];
  specialties?: string[];
  brandTiers?: string[];
  channels?: string[];
  retailerExperience?: string[];
  formulaIpOwnership?: string[];
  regulatorySupportRequired?: boolean;
  warehousing3plRequired?: boolean;
  emergingBrandsRequired?: boolean;
  minFacilityCount?: number;
  overseasFacilitiesAllowed?: boolean;
  requiredAnnualCapacity?: number;
}

export interface MatchableRequirement {
  productName: string;
  quantity: number;
  unit?: string;
  description?: string;
  specifications?: Record<string, unknown>;
  targetPrice?: number;
  currency?: string;
  requiredBy?: Date;
  matchingCriteria?: MatchingCriteria;
}

export type MatchMode = "overlap" | "capability-overlap" | "required-boolean" |
  "minimum-number" | "forbidden-boolean";

export interface HardFilterConfig {
  key: string;
  label: string;
  mode: MatchMode;
  requirementPath: string;
  manufacturerPaths: string[];
}

export type ScoreMode = "overlap" | "capability-overlap" | "capacity-fit" | "product-fit" | "specification-fit" |
  "lead-time-fit" | "price-fit";

export interface SoftScoreConfig {
  key: string;
  label: string;
  mode: ScoreMode;
  weight: number;
  requirementPath: string;
  manufacturerPaths: string[];
}

export interface MatchingConfig {
  candidateLimit: number;
  resultLimit: number;
  aliases: Record<string, string>;
  hardFilters: HardFilterConfig[];
  softScores: SoftScoreConfig[];
}

export interface ManufacturerDocument extends Record<string, unknown> {
  _id: ObjectId;
  company_name?: unknown;
  website?: unknown;
  search?: import("./searchFields.js").ManufacturerSearchFields;
  searchVersion?: number;
}

export interface ManufacturerMatch {
  manufacturerId: string;
  companyName: string;
  website?: string;
  eligibility: {
    status: "eligible";
    confirmedCriteria: number;
  };
  fitScore: number | null;
  evidenceConfidence: number;
  freshness: {
    status: "fresh" | "aging" | "stale" | "unknown";
    lastConfirmedAt?: Date;
  };
  criteria: CriterionEvaluation[];
  /** @deprecated Use fitScore. Retained for existing API clients. */
  percentage: number;
  reasons: string[];
  matchedFields: string[];
}

export interface CriterionEvaluation {
  key: string;
  label: string;
  kind: "eligibility" | "fit";
  status: "confirmed" | "missing" | "contradictory" | "inferred";
  detail: string;
}

export interface MatchingResult {
  matches: ManufacturerMatch[];
  evaluatedCount: number;
  candidateCount: number;
  retrievalTruncated: boolean;
  hardFilterPassedCount: number;
  ineligibleCount: number;
}

export interface MatchingDocument {
  userId: ObjectId;
  username: string;
  requirementId: ObjectId;
  productName: string;
  quantity: number;
  unit?: string;
  description?: string;
  specifications?: Record<string, unknown>;
  targetPrice?: number;
  currency?: string;
  requiredBy?: Date;
  matchingCriteria?: MatchingCriteria;
  matches: ManufacturerMatch[];
  evaluatedCount: number;
  candidateCount: number;
  retrievalTruncated: boolean;
  hardFilterPassedCount: number;
  ineligibleCount: number;
  createdAt: Date;
  updatedAt: Date;
}
