import type { Db, ObjectId } from "mongodb";
import { findMatchingManufacturers } from "./matcher.js";
import { saveMatchingResult } from "./storage.js";
import type { MatchingCriteria, MatchableRequirement } from "./types.js";

interface OpenRequirementDocument extends MatchableRequirement {
  _id: ObjectId;
  userId: ObjectId;
  status: "open";
  matchingCriteria?: MatchingCriteria;
}

interface UserDocument {
  _id: ObjectId;
  username: string;
}

export interface RematchSummary {
  evaluatedRequirements: number;
  requirementsWithMatches: number;
  failedRequirements: number;
}

const REMATCH_REQUIREMENT_LIMIT = 1_000;
let activeReconciliation: Promise<RematchSummary> | undefined;
let rerunRequested = false;

async function performRematch(database: Db): Promise<RematchSummary> {
  const requirements = await database.collection<OpenRequirementDocument>("requirements")
    .find({ status: "open" })
    .limit(REMATCH_REQUIREMENT_LIMIT)
    .toArray();

  const userIds = [...new Map(requirements.map((requirement) =>
    [requirement.userId.toHexString(), requirement.userId])).values()];
  const users = userIds.length === 0
    ? []
    : await database.collection<UserDocument>("users").find({ _id: { $in: userIds } }).toArray();
  const usernames = new Map(users.map((user) => [user._id.toHexString(), user.username]));
  let requirementsWithMatches = 0;
  let failedRequirements = 0;

  for (const requirement of requirements) {
    try {
      const username = usernames.get(requirement.userId.toHexString());
      if (!username) throw new Error(`User ${requirement.userId.toHexString()} was not found`);

      const matchableRequirement: MatchableRequirement = {
        productName: requirement.productName,
        quantity: requirement.quantity,
        ...(requirement.matchingCriteria === undefined
          ? {}
          : { matchingCriteria: requirement.matchingCriteria }),
      };
      const matching = await findMatchingManufacturers(database, matchableRequirement);
      await saveMatchingResult(
        database,
        { userId: requirement.userId, username },
        requirement._id,
        matchableRequirement,
        matching,
      );
      if (matching.matches.length > 0) requirementsWithMatches += 1;

      await database.collection("requirements").updateOne(
        { _id: requirement._id },
        { $set: { lastMatchedAt: new Date(), matchCount: matching.matches.length } },
      );
    } catch (error) {
      failedRequirements += 1;
      console.error(`[matcher] Unable to rematch requirement ${requirement._id.toHexString()}`, error);
    }
  }

  return {
    evaluatedRequirements: requirements.length,
    requirementsWithMatches,
    failedRequirements,
  };
}

/** Coalesces concurrent triggers while ensuring one fresh pass follows an active run. */
export function rematchOpenRequirements(database: Db): Promise<RematchSummary> {
  if (activeReconciliation) {
    rerunRequested = true;
    return activeReconciliation;
  }

  activeReconciliation = (async () => {
    let summary: RematchSummary;
    do {
      rerunRequested = false;
      summary = await performRematch(database);
    } while (rerunRequested);
    return summary;
  })().finally(() => {
    activeReconciliation = undefined;
  });

  return activeReconciliation;
}
