import type { MatchingCriteria } from "./types.js";

function stringArray(value: unknown, field: string): string[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length === 0 || value.length > 50 ||
      value.some((item) => typeof item !== "string" || item.trim() === "" || item.length > 200)) {
    throw new Error(`Field "matchingCriteria.${field}" must contain 1 to 50 strings of at most 200 characters`);
  }
  return [...new Set(value.map((item) => (item as string).trim()))];
}

export function parseMatchingCriteria(value: unknown): MatchingCriteria | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error('Field "matchingCriteria" must be an object');
  }

  const input = value as Record<string, unknown>;
  const geography = stringArray(input.geography, "geography");
  const categories = stringArray(input.categories, "categories");
  const serviceModels = stringArray(input.serviceModels, "serviceModels");
  const processes = stringArray(input.processes, "processes");
  const otcMonographs = stringArray(input.otcMonographs, "otcMonographs");
  const moqBands = stringArray(input.moqBands, "moqBands");
  const certifications = stringArray(input.certifications, "certifications");
  const formats = stringArray(input.formats, "formats");
  const testingCapabilities = stringArray(input.testingCapabilities, "testingCapabilities");
  const sustainability = stringArray(input.sustainability, "sustainability");
  const specialties = stringArray(input.specialties, "specialties");
  const brandTiers = stringArray(input.brandTiers, "brandTiers");
  const channels = stringArray(input.channels, "channels");
  const retailerExperience = stringArray(input.retailerExperience, "retailerExperience");
  const formulaIpOwnership = stringArray(input.formulaIpOwnership, "formulaIpOwnership");

  for (const field of [
    "otcRequired", "regulatorySupportRequired", "warehousing3plRequired",
    "emergingBrandsRequired", "overseasFacilitiesAllowed",
  ] as const) {
    if (input[field] !== undefined && typeof input[field] !== "boolean") {
      throw new Error(`Field "matchingCriteria.${field}" must be a boolean`);
    }
  }
  if (
    input.requiredAnnualCapacity !== undefined &&
    (typeof input.requiredAnnualCapacity !== "number" ||
      !Number.isFinite(input.requiredAnnualCapacity) || input.requiredAnnualCapacity <= 0)
  ) {
    throw new Error('Field "matchingCriteria.requiredAnnualCapacity" must be a positive number');
  }
  if (input.minFacilityCount !== undefined &&
      (typeof input.minFacilityCount !== "number" || !Number.isInteger(input.minFacilityCount) || input.minFacilityCount <= 0)) {
    throw new Error('Field "matchingCriteria.minFacilityCount" must be a positive integer');
  }

  return {
    ...(geography === undefined ? {} : { geography }),
    ...(categories === undefined ? {} : { categories }),
    ...(serviceModels === undefined ? {} : { serviceModels }),
    ...(processes === undefined ? {} : { processes }),
    ...(otcMonographs === undefined ? {} : { otcMonographs }),
    ...(input.otcRequired === undefined ? {} : { otcRequired: input.otcRequired as boolean }),
    ...(moqBands === undefined ? {} : { moqBands }),
    ...(certifications === undefined ? {} : { certifications }),
    ...(formats === undefined ? {} : { formats }),
    ...(testingCapabilities === undefined ? {} : { testingCapabilities }),
    ...(sustainability === undefined ? {} : { sustainability }),
    ...(specialties === undefined ? {} : { specialties }),
    ...(brandTiers === undefined ? {} : { brandTiers }),
    ...(channels === undefined ? {} : { channels }),
    ...(retailerExperience === undefined ? {} : { retailerExperience }),
    ...(formulaIpOwnership === undefined ? {} : { formulaIpOwnership }),
    ...(input.regulatorySupportRequired === undefined ? {} : { regulatorySupportRequired: input.regulatorySupportRequired as boolean }),
    ...(input.warehousing3plRequired === undefined ? {} : { warehousing3plRequired: input.warehousing3plRequired as boolean }),
    ...(input.emergingBrandsRequired === undefined ? {} : { emergingBrandsRequired: input.emergingBrandsRequired as boolean }),
    ...(input.minFacilityCount === undefined ? {} : { minFacilityCount: input.minFacilityCount as number }),
    ...(input.overseasFacilitiesAllowed === undefined ? {} : { overseasFacilitiesAllowed: input.overseasFacilitiesAllowed as boolean }),
    ...(input.requiredAnnualCapacity === undefined
      ? {}
      : { requiredAnnualCapacity: input.requiredAnnualCapacity as number }),
  };
}
