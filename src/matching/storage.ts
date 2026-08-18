import type { Db, ObjectId, WithId } from "mongodb";
import type { MatchingDocument, MatchingResult, MatchableRequirement } from "./types.js";

const indexPromises = new WeakMap<Db, Promise<void>>();

function collection(database: Db) {
  return database.collection<MatchingDocument>("matching");
}

function ensureIndexes(database: Db): Promise<void> {
  let promise = indexPromises.get(database);
  if (!promise) {
    promise = Promise.all([
      collection(database).createIndex({ userId: 1, createdAt: -1 }),
      collection(database).createIndex({ requirementId: 1 }, { unique: true }),
    ]).then(() => undefined).catch((error: unknown) => {
        indexPromises.delete(database);
        throw error;
      });
    indexPromises.set(database, promise);
  }
  return promise;
}

export async function saveMatchingResult(
  database: Db,
  identity: { userId: ObjectId; username: string },
  requirementId: ObjectId,
  requirement: MatchableRequirement,
  matching: MatchingResult,
): Promise<ObjectId | undefined> {
  await ensureIndexes(database);
  const positiveMatches = matching.matches.filter((match) => match.fitScore === null || match.fitScore > 0);
  if (positiveMatches.length === 0 && matching.ineligibleManufacturers.length === 0) {
    await collection(database).deleteMany({ requirementId });
    return undefined;
  }

  const now = new Date();
  const document = await collection(database).findOneAndUpdate(
    { requirementId },
    {
      $set: {
        userId: identity.userId,
        username: identity.username,
        productName: requirement.productName,
        quantity: requirement.quantity,
        ...(requirement.unit === undefined ? {} : { unit: requirement.unit }),
        ...(requirement.description === undefined ? {} : { description: requirement.description }),
        ...(requirement.specifications === undefined ? {} : { specifications: requirement.specifications }),
        ...(requirement.targetPrice === undefined ? {} : { targetPrice: requirement.targetPrice }),
        ...(requirement.currency === undefined ? {} : { currency: requirement.currency }),
        ...(requirement.requiredBy === undefined ? {} : { requiredBy: requirement.requiredBy }),
        ...(requirement.matchingCriteria === undefined ? {} : { matchingCriteria: requirement.matchingCriteria }),
        matches: positiveMatches,
        ineligibleManufacturers: matching.ineligibleManufacturers,
        evaluatedCount: matching.evaluatedCount,
        candidateCount: matching.candidateCount,
        retrievalTruncated: matching.retrievalTruncated,
        hardFilterPassedCount: matching.hardFilterPassedCount,
        ineligibleCount: matching.ineligibleCount,
        updatedAt: now,
      },
      $setOnInsert: { requirementId, createdAt: now },
      ...(requirement.matchingCriteria === undefined ? { $unset: { matchingCriteria: "" } } : {}),
    },
    { upsert: true, returnDocument: "after" },
  );
  return document?._id;
}

export async function getMatchingResultsForUser(
  database: Db,
  userId: ObjectId,
  limit: number,
  before?: ObjectId,
): Promise<Array<WithId<MatchingDocument>>> {
  await ensureIndexes(database);
  return collection(database)
    .find({ userId, ...(before ? { _id: { $lt: before } } : {}) })
    .sort({ _id: -1 })
    .limit(limit)
    .toArray();
}
