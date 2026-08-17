import assert from "node:assert/strict";
import test from "node:test";
import { ObjectId } from "mongodb";
import { matchManufacturer } from "../src/matching/matcher.js";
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
