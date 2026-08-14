import type { Db, ObjectId, WithId } from "mongodb";
import type { MatchingDocument, MatchingResult, MatchableRequirement } from "./types.js";

const indexPromises = new WeakMap<Db, Promise<string>>();

function collection(database: Db) {
  return database.collection<MatchingDocument>("matching");
}

function ensureUserIndex(database: Db): Promise<string> {
  let promise = indexPromises.get(database);
  if (!promise) {
    promise = collection(database).createIndex({ userId: 1, createdAt: -1 }).catch((error: unknown) => {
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
  if (matching.matches.length === 0) return undefined;

  await ensureUserIndex(database);
  const now = new Date();
  const document: MatchingDocument = {
    userId: identity.userId,
    username: identity.username,
    requirementId,
    productName: requirement.productName,
    quantity: requirement.quantity,
    ...(requirement.matchingCriteria === undefined ? {} : { matchingCriteria: requirement.matchingCriteria }),
    matches: matching.matches,
    evaluatedCount: matching.evaluatedCount,
    hardFilterPassedCount: matching.hardFilterPassedCount,
    createdAt: now,
    updatedAt: now,
  };
  const result = await collection(database).insertOne(document);
  return result.insertedId;
}

export async function getMatchingResultsForUser(
  database: Db,
  userId: ObjectId,
): Promise<Array<WithId<MatchingDocument>>> {
  await ensureUserIndex(database);
  return collection(database).find({ userId }).sort({ createdAt: -1 }).toArray();
}
