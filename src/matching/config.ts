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
    gmp: "cgmp compliant",
    cgmp: "cgmp compliant",
    "iso 22716": "iso 22716",
    "clean at sephora": "sephora clean",
    "credo approved": "credo clean",
    "certified vegan": "vegan certified",
    "private label": "private label",
    "white label": "private label",
    "fill finish": "fill finish only",
    "contract filling": "fill finish only",
    "tech transfer": "tech transfer",
    "custom formulation": "custom formulation",
    bov: "bag on valve",
    pet: "preservative efficacy testing",
    "challenge testing": "preservative efficacy testing",
    pcr: "pcr packaging options",
    botanical: "natural organic experience",
    organic: "usda organic",
    tga: "tga gmp",
    "powder capability pressed": "pressed powder",
    "powder capability loose": "loose powder",
  },
  hardFilters: [
    {
      key: "geography",
      label: "geography",
      mode: "overlap",
      requirementPath: "matchingCriteria.geography",
      manufacturerPaths: ["hq_city", "hq_country", "hq_state", "region", "metro_area", "facility_locations"],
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
      mode: "capability-overlap",
      weight: 40,
      requirementPath: "matchingCriteria.certifications",
      manufacturerPaths: [
        "certifications", "cgmp_compliant", "iso_22716", "iso_9001", "nsf_455_3", "fda_registered",
        "fda_drug_establishment_reg", "mocra_compliant", "tga_gmp", "cosmos_certified", "ecocert",
        "usda_organic", "nsf_ansi_305", "sephora_clean", "credo_clean", "leaping_bunny", "vegan_certified",
        "halal_certified", "kosher_certified", "b_corp_certified",
      ],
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
