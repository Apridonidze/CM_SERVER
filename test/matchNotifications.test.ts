import assert from "node:assert/strict";
import test from "node:test";
import { ObjectId, type Db } from "mongodb";
import { createNewMatchNotifications } from "../src/notifications/matchNotifications.js";
import type { ManufacturerMatch } from "../src/matching/types.js";

function match(manufacturerId: string, companyName: string): ManufacturerMatch {
  return {
    manufacturerId, companyName, eligibility: { status: "eligible", confirmedCriteria: 1 },
    fitScore: 80, percentage: 80, evidenceConfidence: 90,
    freshness: { status: "fresh" }, matchExplanation: { headline: "Strong match", detail: "Top signals: category." },
    criteria: [], reasons: [], matchedFields: [],
  };
}

test("creates idempotent notifications only for newly added manufacturer matches", async () => {
  const stored = new Map<string, Record<string, unknown>>();
  const database = { collection: () => ({
    async updateOne(filter: Record<string, unknown>, update: { $setOnInsert: Record<string, unknown> }) {
      const key = `${String(filter.userId)}:${String(filter.requirementId)}:${filter.manufacturerId}`;
      if (stored.has(key)) return { upsertedCount: 0 };
      stored.set(key, update.$setOnInsert);
      return { upsertedCount: 1 };
    },
  }) } as unknown as Db;
  const userId = new ObjectId();
  const requirementId = new ObjectId();
  const matches = [match("existing", "Existing Labs"), match("new", "New Labs")];

  assert.equal(await createNewMatchNotifications(
    database, userId, requirementId, "Face cream", new Set(["existing"]), matches,
  ), 1);
  assert.equal(await createNewMatchNotifications(
    database, userId, requirementId, "Face cream", new Set(["existing"]), matches,
  ), 0);
  assert.equal(stored.size, 1);
  assert.match(String([...stored.values()][0]?.message), /New Labs.*Face cream/);
});
