import type { MatchingConfig } from "./types.js";

/**
 * Matching behavior is intentionally centralized here. Add or replace field
 * paths as the requirement and normalized manufacturer schemas evolve.
 */
export const matchingConfig: MatchingConfig = {
  candidateLimit: 1_000,
  resultLimit: 20,
  aliases: {
    usa: "united states",
    "u s": "united states",
    "u s a": "united states",
    uk: "united kingdom",
    otc: "over the counter",
  },
  hardFilters: [
    {
      key: "geography",
      label: "geography",
      mode: "overlap",
      requirementPath: "matchingCriteria.geography",
      manufacturerPaths: ["hq_country", "hq_state", "region", "metro_area", "facility_locations"],
    },
    {
      key: "categories",
      label: "category",
      mode: "overlap",
      requirementPath: "matchingCriteria.categories",
      manufacturerPaths: ["categories", "subcategories"],
    },
    {
      key: "otc",
      label: "OTC capability",
      mode: "required-boolean",
      requirementPath: "matchingCriteria.otcRequired",
      manufacturerPaths: ["does_otc_drug_products", "otc_monograph_capable"],
    },
    {
      key: "moq",
      label: "MOQ band",
      mode: "overlap",
      requirementPath: "matchingCriteria.moqBands",
      manufacturerPaths: ["moq_band"],
    },
  ],
  softScores: [
    {
      key: "certifications",
      label: "certifications",
      mode: "overlap",
      weight: 40,
      requirementPath: "matchingCriteria.certifications",
      manufacturerPaths: ["certifications"],
    },
    {
      key: "formats",
      label: "format overlap",
      mode: "overlap",
      weight: 35,
      requirementPath: "matchingCriteria.formats",
      manufacturerPaths: ["formats"],
    },
    {
      key: "capacity",
      label: "capacity fit",
      mode: "capacity-fit",
      weight: 25,
      requirementPath: "matchingCriteria.requiredAnnualCapacity",
      manufacturerPaths: ["annual_units_capacity"],
    },
  ],
};

export default matchingConfig;
