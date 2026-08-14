import type { Db, ObjectId } from "mongodb";
import { processRequirementMatching } from "./processRequirement.js";

interface OpenRequirementDocument {
  _id: ObjectId;
  status: "open";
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
  const staleProcessingBefore = new Date(Date.now() - 10 * 60_000);
  const requirements = await database.collection<OpenRequirementDocument>("requirements")
    .find({
      status: "open",
      $or: [
        { matchingStatus: { $in: ["pending", "failed"] } },
        { matchingStatus: { $exists: false } },
        { matchingStatus: "processing", matchingStartedAt: { $lt: staleProcessingBefore } },
      ],
    })
    .limit(REMATCH_REQUIREMENT_LIMIT)
    .toArray();

  let requirementsWithMatches = 0;
  let failedRequirements = 0;

  for (const requirement of requirements) {
    try {
      const result = await processRequirementMatching(database, requirement._id);
      if (result.matching.matches.length > 0) requirementsWithMatches += 1;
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
