import assert from "node:assert/strict";
import test from "node:test";
import { ObjectId, type Db } from "mongodb";
import { findMatchingManufacturers, matchManufacturer } from "../src/matching/matcher.js";
import type { ManufacturerDocument, MatchableRequirement } from "../src/matching/types.js";

function manufacturer(values: Record<string, unknown>): ManufacturerDocument {
  return { _id: new ObjectId(), company_name: "Test Labs", ...values };
}

test("geography, category, OTC capability, and MOQ band are the only hard filters", () => {
  const requirement: MatchableRequirement = {
    productName: "face cream", quantity: 500,
    matchingCriteria: {
      geography: ["United States"], categories: ["skincare"], otcRequired: true, moqBands: ["low"],
    },
  };
  const eligible = manufacturer({
    hq_country: "United States", categories: ["skincare"], does_otc_drug_products: true,
    moq_band: "low", moq_units_low: 10_000,
  });

  assert.ok(matchManufacturer(requirement, eligible), "numeric MOQ must not override the requested MOQ band");
  assert.equal(matchManufacturer(requirement, { ...eligible, _id: new ObjectId(), hq_country: "Canada" }), undefined);
  assert.equal(matchManufacturer(requirement, { ...eligible, _id: new ObjectId(), categories: ["haircare"] }), undefined);
  assert.equal(matchManufacturer(requirement, { ...eligible, _id: new ObjectId(), does_otc_drug_products: false }), undefined);
  assert.equal(matchManufacturer(requirement, { ...eligible, _id: new ObjectId(), moq_band: "high" }), undefined);
});

test("certifications, format overlap, and capacity fit are the only soft scores", () => {
  const result = matchManufacturer({
    productName: "unrelated product wording", quantity: 1,
    targetPrice: 0.01, requiredBy: new Date(), specifications: { impossible: true },
    matchingCriteria: {
      certifications: ["ISO 22716"], formats: ["cream"], requiredAnnualCapacity: 500_000,
    },
  }, manufacturer({
    categories: ["skincare"], certifications: ["ISO 22716"], formats: ["cream"],
    annual_units_capacity: 500_000, unit_price: 999, lead_time_typical_days: 999,
  }));

  assert.ok(result);
  assert.deepEqual(result.matchedFields.filter(f => f !== "product-intent").sort(), ["capacity", "certifications", "formats"]);
  assert.equal(result.fitScore, 100);
  assert.equal(result.criteria.length, 3);
});

test("soft scoring explains certification and format overlap", () => {
  const result = matchManufacturer({
    productName: "face cream", quantity: 1_000,
    matchingCriteria: { certifications: ["ISO 22716", "GMP"], formats: ["cream"] },
  }, manufacturer({ certifications: ["ISO 22716"], formats: ["cream"] }));

  assert.ok(result);
  assert.equal(result.fitScore, 80);
  assert.match(result.matchExplanation.headline, /strong|moderate/i);
  assert.match(result.matchExplanation.detail, /certifications|format overlap/i);
  assert.match(result.reasons.join(" "), /certifications.*matched 1\/2/i);
  assert.match(result.reasons.join(" "), /format overlap.*matched 1\/1/i);
});

test("explicit non-manufacturer entities are excluded independently of filters", () => {
  const requirement: MatchableRequirement = { productName: "face cream", quantity: 1_000 };
  assert.equal(matchManufacturer(requirement, manufacturer({ entity_type: "brand" })), undefined);
  assert.ok(matchManufacturer(requirement, manufacturer({ entity_type: "contract_manufacturer" })));
});

test("hard-filter-only eligibility receives auto-pass baseline fit score", () => {
  const result = matchManufacturer(
    { productName: "a", quantity: 1_000, matchingCriteria: { geography: ["United States"] } },
    manufacturer({ hq_country: "United States" }),
  );

  assert.ok(result);
  assert.equal(result.eligibility.status, "eligible");
  assert.equal(result.fitScore, 100);
  assert.equal(result.percentage, 100);
});

test("match trust metadata reports inferred, contradictory, and freshness states", () => {
  const result = matchManufacturer({
    productName: "face cream", quantity: 1_000,
    matchingCriteria: { formats: ["serum"], certifications: ["ISO 22716"] },
  }, manufacturer({ formats: ["cream"], certifications: ["ISO 22716"], fact_status: "inferred", scrapedAt: new Date() }));

  assert.ok(result);
  assert.equal(result.freshness.status, "fresh");
  assert.ok(result.criteria.some((item) => item.status === "inferred"));
  assert.ok(result.criteria.some((item) => item.status === "contradictory"));
  assert.ok(result.evidenceConfidence >= 0 && result.evidenceConfidence <= 100);
});

test("candidate retrieval uses indexed search fields and a fallback scan", async () => {
  const exactCandidate = manufacturer({ categories: ["skincare"], scrapedAt: new Date("2026-08-18T00:00:00Z") });
  const fallbackCandidate = manufacturer({ categories: ["haircare"], scrapedAt: new Date("2026-08-17T00:00:00Z") });
  let exactQuery: Record<string, unknown> | undefined;
  let fallbackQuery: Record<string, unknown> | undefined;
  const database = {
    collection() {
      return {
        find(query: Record<string, unknown>) {
          if (!exactQuery) exactQuery = query;
          else fallbackQuery = query;
          const result = query === exactQuery ? [exactCandidate] : [fallbackCandidate];
          return {
            sort() { return this; },
            limit() { return this; },
            toArray: async () => result,
          };
        },
        countDocuments: async (query: Record<string, unknown>) => {
          assert.equal(query, exactQuery);
          return 1;
        },
      };
    },
  } as unknown as Db;

  const result = await findMatchingManufacturers(database, {
    productName: "SPF lotions", quantity: 1_000, matchingCriteria: { categories: ["skincare"] },
  });

  assert.deepEqual(exactQuery, { $and: [{ "search.categories": { $in: ["skincare"] } }] });
  assert.deepEqual(fallbackQuery, { _id: { $nin: [exactCandidate._id] } });
  assert.equal(result.candidateCount, 1);
  assert.equal(result.evaluatedCount, 2);
  assert.equal(result.retrievalTruncated, false);
});

test("zero-percent soft matches are excluded from ranked results", async () => {
  const candidate = manufacturer({ certifications: ["GMP"], formats: ["serum"] });
  let callCount = 0;
  const database = {
    collection() {
      return {
        find() {
          callCount += 1;
          const result = callCount === 1 ? [candidate] : [];
          return {
            sort() { return this; },
            limit() { return this; },
            toArray: async () => result,
          };
        },
        countDocuments: async () => 0,
      };
    },
  } as unknown as Db;

  const result = await findMatchingManufacturers(database, {
    productName: "face cream", quantity: 1_000,
    matchingCriteria: { certifications: ["ISO 22716"], formats: ["cream"] },
  });

  assert.equal(result.hardFilterPassedCount, 1);
  assert.equal(result.matches.length, 0);
});
