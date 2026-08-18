import assert from "node:assert/strict";
import test from "node:test";
import { fallbackNormalization } from "../src/normalization/fallbackNormalization.js";

test("builds a manufacturer record from deterministic scrape evidence when model JSON fails", () => {
  const result = fallbackNormalization({
    url: "https://example.com", companyName: "Example Cosmetics", numberOfFacilities: 2,
    locations: [{ city: "Dallas", state: "Texas", country: "United States" }],
    text: "", metadata: {},
  }, {
    categories: ["skincare"], subcategories: ["face care"], canonicalFieldMatches: [], synonymMatches: [],
  }, {
    explicitCount: 3, squareFootages: [], evidence: [], headquartersMentioned: true,
  }, {
    annualUnitsCapacity: 500_000, evidence: [],
  });

  assert.equal(result.company_name, "Example Cosmetics");
  assert.equal(result.hq_country, "United States");
  assert.equal(result.facility_count, 3);
  assert.equal(result.annual_units_capacity, 500_000);
  assert.deepEqual(result.categories, ["skincare"]);
  assert.deepEqual(result.subcategories, ["face care"]);
});
