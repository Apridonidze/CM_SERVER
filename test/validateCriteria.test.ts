import assert from "node:assert/strict";
import test from "node:test";
import { parseMatchingCriteria } from "../src/matching/validateCriteria.js";

test("parses the expanded structured matching criteria", () => {
  const result = parseMatchingCriteria({
    serviceModels: ["private label"], processes: ["emulsion"], otcMonographs: ["sunscreen"],
    testingCapabilities: ["stability chambers"], sustainability: ["rspo"], specialties: ["botanical"],
    brandTiers: ["masstige"], channels: ["dtc"], retailerExperience: ["sephora"],
    formulaIpOwnership: ["brand"], regulatorySupportRequired: true, warehousing3plRequired: true,
    emergingBrandsRequired: true, minFacilityCount: 2, overseasFacilitiesAllowed: false,
  });

  assert.equal(result?.minFacilityCount, 2);
  assert.deepEqual(result?.serviceModels, ["private label"]);
  assert.equal(result?.overseasFacilitiesAllowed, false);
});

test("rejects invalid expanded criteria", () => {
  assert.throws(() => parseMatchingCriteria({ minFacilityCount: 1.5 }), /positive integer/);
  assert.throws(() => parseMatchingCriteria({ warehousing3plRequired: "yes" }), /must be a boolean/);
});
