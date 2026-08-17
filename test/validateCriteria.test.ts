import assert from "node:assert/strict";
import test from "node:test";
import { parseMatchingCriteria } from "../src/matching/validateCriteria.js";

test("parses only the supported matching criteria", () => {
  const result = parseMatchingCriteria({
    geography: ["United States"], categories: ["skincare"], otcRequired: true,
    moqBands: ["low"], certifications: ["ISO 22716"], formats: ["cream"],
    requiredAnnualCapacity: 500_000,
  });

  assert.deepEqual(result, {
    geography: ["United States"], categories: ["skincare"], otcRequired: true,
    moqBands: ["low"], certifications: ["ISO 22716"], formats: ["cream"],
    requiredAnnualCapacity: 500_000,
  });
});

test("rejects removed and invalid criteria", () => {
  assert.throws(() => parseMatchingCriteria({ serviceModels: ["private label"] }), /Unsupported matching criteria/);
  assert.throws(() => parseMatchingCriteria({ targetPrice: 2 }), /Unsupported matching criteria/);
  assert.throws(() => parseMatchingCriteria({ otcRequired: "yes" }), /must be a boolean/);
  assert.throws(() => parseMatchingCriteria({ requiredAnnualCapacity: 0 }), /positive number/);
});
