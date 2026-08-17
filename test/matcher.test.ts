import assert from "node:assert/strict";
import test from "node:test";
import { ObjectId } from "mongodb";
import type { Db } from "mongodb";
import { findMatchingManufacturers, matchManufacturer } from "../src/matching/matcher.js";
import { productSearchTerms } from "../src/matching/searchFields.js";
import type { ManufacturerDocument, MatchableRequirement } from "../src/matching/types.js";

function manufacturer(values: Record<string, unknown>): ManufacturerDocument {
  return { _id: new ObjectId(), company_name: "Test Labs", ...values };
}

test("product brief excludes a manufacturer with no product evidence", () => {
  const requirement: MatchableRequirement = { productName: "mineral sunscreen lotion", quantity: 5_000 };
  const result = matchManufacturer(requirement, manufacturer({
    categories: ["haircare"],
    subcategories: ["shampoo"],
    formats: ["aerosol"],
  }));

  assert.equal(result, undefined);
});

test("product and specification evidence contribute to the score and reasons", () => {
  const requirement: MatchableRequirement = {
    productName: "mineral sunscreen lotion",
    quantity: 5_000,
    specifications: { packaging: "airless pump", finish: "lotion" },
  };
  const result = matchManufacturer(requirement, manufacturer({
    categories: ["suncare", "skincare"],
    formats: ["lotion"],
    airless_packaging: true,
    pump_assembly: true,
  }));

  assert.ok(result);
  assert.ok(result.percentage > 0);
  assert.ok(result.matchedFields.includes("product"));
  assert.ok(result.matchedFields.includes("specifications"));
  assert.match(result.reasons.join(" "), /sunscreen|lotion/);
});

test("common product wording maps to normalized taxonomy wording", () => {
  const result = matchManufacturer(
    { productName: "SPF sunscreen", quantity: 1_000 },
    manufacturer({ categories: ["suncare"] }),
  );

  assert.ok(result);
  assert.ok(result.matchedFields.includes("product"));
});

test("published MOQ rejects an order that is too small", () => {
  const result = matchManufacturer(
    { productName: "body lotion", quantity: 500 },
    manufacturer({ categories: ["body care"], formats: ["lotion"], moq_units_low: 1_000 }),
  );

  assert.equal(result, undefined);
});

test("quantity, lead time, and price are evaluated when evidence is available", () => {
  const result = matchManufacturer(
    {
      productName: "body lotion",
      quantity: 5_000,
      targetPrice: 3,
      requiredBy: new Date(Date.now() + 60 * 86_400_000),
    },
    manufacturer({
      categories: ["body care"], formats: ["lotion"], moq_units_low: 1_000,
      max_batch_size: 10_000, lead_time_typical_days: 30, unit_price: 2.5,
    }),
  );

  assert.ok(result);
  assert.ok(result.matchedFields.includes("quantity"));
  assert.ok(result.matchedFields.includes("leadTime"));
  assert.ok(result.matchedFields.includes("price"));
});

test("missing price evidence is disclosed without penalizing the score", () => {
  const base = manufacturer({ categories: ["suncare"], formats: ["lotion"] });
  const withoutTarget = matchManufacturer({ productName: "sunscreen lotion", quantity: 1_000 }, base);
  const withTarget = matchManufacturer({ productName: "sunscreen lotion", quantity: 1_000, targetPrice: 2 }, base);

  assert.ok(withoutTarget && withTarget);
  assert.equal(withTarget.percentage, withoutTarget.percentage);
  assert.match(withTarget.reasons.join(" "), /Price fit unknown/);
});

test("structured service, process, OTC, and formula ownership requirements are hard filters", () => {
  const requirement: MatchableRequirement = {
    productName: "sunscreen lotion",
    quantity: 2_000,
    matchingCriteria: {
      serviceModels: ["private label"],
      processes: ["emulsion"],
      otcMonographs: ["sunscreen"],
      formulaIpOwnership: ["brand"],
    },
  };
  const matching = manufacturer({
    categories: ["suncare"], formats: ["lotion"], offers_private_label: true,
    emulsion_capability: true, otc_monographs_handled: ["sunscreen"], formula_ip_ownership: "brand",
  });
  const wrongService = { ...matching, _id: new ObjectId(), offers_private_label: false };

  assert.ok(matchManufacturer(requirement, matching));
  assert.equal(matchManufacturer(requirement, wrongService), undefined);
});

test("testing, sustainability, specialty, channel, and retailer criteria affect soft score", () => {
  const criteria = {
    testingCapabilities: ["preservative efficacy testing"],
    sustainability: ["pcr packaging options"],
    specialties: ["natural organic experience"],
    brandTiers: ["masstige"],
    channels: ["dtc"],
    retailerExperience: ["sephora"],
  };
  const result = matchManufacturer(
    { productName: "face cream", quantity: 1_000, matchingCriteria: criteria },
    manufacturer({
      categories: ["skincare"], formats: ["cream"], preservative_efficacy_testing: true,
      pcr_packaging_options: true, natural_organic_experience: true, brand_tier_lean: ["masstige"],
      channels_served: ["dtc"], retailer_compliance_experience: ["sephora"],
    }),
  );

  assert.ok(result);
  for (const field of ["testingCapabilities", "sustainability", "specialties", "brandTiers", "channels", "retailerExperience"]) {
    assert.ok(result.matchedFields.includes(field), `expected ${field} to match`);
  }
});

test("facility and domestic-only requirements are enforced", () => {
  const requirement: MatchableRequirement = {
    productName: "body lotion", quantity: 1_000,
    matchingCriteria: { minFacilityCount: 2, overseasFacilitiesAllowed: false },
  };

  assert.ok(matchManufacturer(requirement, manufacturer({
    categories: ["body care"], formats: ["lotion"], facility_count: 2, has_overseas_facilities: false,
  })));
  assert.equal(matchManufacturer(requirement, manufacturer({
    categories: ["body care"], formats: ["lotion"], facility_count: 2, has_overseas_facilities: true,
  })), undefined);
});

test("explicit non-manufacturer entities are never returned as matches", () => {
  const requirement: MatchableRequirement = { productName: "face cream", quantity: 1_000 };
  assert.equal(matchManufacturer(requirement, manufacturer({
    entity_type: "brand", categories: ["skincare"], formats: ["cream"],
  })), undefined);
  assert.ok(matchManufacturer(requirement, manufacturer({
    entity_type: "contract_manufacturer", categories: ["skincare"], formats: ["cream"],
  })));
});

test("hard-filter-only eligibility does not fabricate a 100 percent fit", () => {
  const result = matchManufacturer(
    { productName: "a", quantity: 1_000, matchingCriteria: { geography: ["United States"] } },
    manufacturer({ hq_country: "United States" }),
  );

  assert.ok(result);
  assert.equal(result.eligibility.status, "eligible");
  assert.equal(result.fitScore, null);
  assert.equal(result.percentage, 0);
});

test("match trust metadata distinguishes confirmed, missing, contradictory, inferred, and freshness", () => {
  const result = matchManufacturer(
    {
      productName: "face cream", quantity: 1_000, targetPrice: 3,
      matchingCriteria: { formats: ["serum"], certifications: ["ISO 22716"] },
    },
    manufacturer({
      categories: ["skincare"], formats: ["cream"], certifications: ["GMP"],
      fact_status: "inferred", scrapedAt: new Date(),
    }),
  );

  assert.ok(result);
  assert.equal(result.freshness.status, "fresh");
  assert.ok(result.criteria.some((item) => item.status === "inferred"));
  assert.ok(result.criteria.some((item) => item.status === "contradictory"));
  assert.ok(result.criteria.some((item) => item.status === "missing"));
  assert.ok(result.evidenceConfidence >= 0 && result.evidenceConfidence <= 100);
});

test("candidate retrieval uses normalized product terms and deterministic relevance ordering", async () => {
  let pipeline: Record<string, unknown>[] = [];
  const candidate = manufacturer({ categories: ["suncare"], formats: ["lotion"], search: { productTerms: ["suncare", "lotion"] } });
  const database = {
    collection() {
      return {
        aggregate(value: Record<string, unknown>[]) {
          pipeline = value;
          return { toArray: async () => [{ candidates: [candidate], total: [{ count: 1 }] }] };
        },
      };
    },
  } as unknown as Db;

  const result = await findMatchingManufacturers(database, { productName: "SPF lotions", quantity: 1_000 });

  assert.deepEqual(productSearchTerms("SPF lotions"), ["suncare", "lotion"]);
  assert.deepEqual(pipeline[2], { $sort: { _retrievalScore: -1, scrapedAt: -1, _id: 1 } });
  assert.equal(result.candidateCount, 1);
  assert.equal(result.retrievalTruncated, false);
});
