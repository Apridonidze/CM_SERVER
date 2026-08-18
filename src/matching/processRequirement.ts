import { ObjectId, type Db } from "mongodb";
import { findMatchingManufacturers } from "./matcher.js";
import { saveMatchingResult } from "./storage.js";
import type { MatchingCriteria, MatchingResult, MatchableRequirement } from "./types.js";
import { createNewMatchNotifications } from "../notifications/matchNotifications.js";

interface RequirementDocument extends MatchableRequirement {
  _id: ObjectId;
  userId: ObjectId;
  status: "open";
  lastMatchedAt?: Date;
  matchingCriteria?: MatchingCriteria;
  matchingTrigger?: "requirement-edit" | string;
}

interface UserDocument {
  _id: ObjectId;
  username: string;
}

export interface ProcessRequirementResult {
  matching: MatchingResult;
  matchingId?: ObjectId;
}

const activeRequirements = new Map<string, Promise<ProcessRequirementResult>>();

async function performRequirementMatching(
  database: Db,
  requirementId: ObjectId,
): Promise<ProcessRequirementResult> {
  const requirements = database.collection<RequirementDocument>("requirements");
  const requirement = await requirements.findOne({ _id: requirementId, status: "open" });
  if (!requirement) throw new Error(`Open requirement ${requirementId.toHexString()} was not found`);

  await requirements.updateOne(
    { _id: requirementId },
    {
      $set: { matchingStatus: "processing", matchingStartedAt: new Date() },
      $unset: { matchingError: "", matchingQueueError: "" },
    },
  );

  try {
    const user = await database.collection<UserDocument>("users").findOne({ _id: requirement.userId });
    if (!user) throw new Error(`User ${requirement.userId.toHexString()} was not found`);

    const matchableRequirement: MatchableRequirement = {
      productName: requirement.productName,
      quantity: requirement.quantity,
      ...(requirement.unit === undefined ? {} : { unit: requirement.unit }),
      ...(requirement.description === undefined ? {} : { description: requirement.description }),
      ...(requirement.specifications === undefined ? {} : { specifications: requirement.specifications }),
      ...(requirement.targetPrice === undefined ? {} : { targetPrice: requirement.targetPrice }),
      ...(requirement.currency === undefined ? {} : { currency: requirement.currency }),
      ...(requirement.requiredBy === undefined ? {} : { requiredBy: requirement.requiredBy }),
      ...(requirement.matchingCriteria === undefined
        ? {}
        : { matchingCriteria: requirement.matchingCriteria }),
    };
    const previousMatching = await database.collection<{ matches?: Array<{ manufacturerId?: string }> }>("matching")
      .findOne({ requirementId: requirement._id }, { projection: { matches: 1 } });
    const previousManufacturerIds = new Set((previousMatching?.matches ?? [])
      .flatMap((match) => typeof match.manufacturerId === "string" ? [match.manufacturerId] : []));
    const matching = await findMatchingManufacturers(database, matchableRequirement);
    const matchingId = await saveMatchingResult(
      database,
      { userId: requirement.userId, username: user.username },
      requirement._id,
      matchableRequirement,
      matching,
    );
    const now = new Date();

    await requirements.updateOne(
      { _id: requirementId },
      {
        $set: {
          matchingStatus: "completed",
          lastMatchedAt: now,
          matchingCompletedAt: now,
          matchCount: matching.matches.length,
        },
        $unset: { matchingError: "", matchingTrigger: "" },
      },
    );
    if (requirement.matchingTrigger === "requirement-edit") {
      const count = matching.matches.length;
      await database.collection("notifications").updateOne(
        {
          userId: requirement.userId,
          requirementId: requirement._id,
          manufacturerId: "__requirement-rematch-complete__",
        },
        {
          $set: {
            type: "requirement-rematch-complete",
            productName: requirement.productName,
            title: "Requirement rematch complete",
            message: count > 0
              ? `${count} manufacturer match${count === 1 ? "" : "es"} found for ${requirement.productName}.`
              : `Rematch completed for ${requirement.productName}, but no manufacturers matched all hard filters.`,
            createdAt: now,
          },
          $unset: { readAt: "" },
          $setOnInsert: {
            userId: requirement.userId,
            requirementId: requirement._id,
            manufacturerId: "__requirement-rematch-complete__",
          },
        },
        { upsert: true },
      );
    }
    if (matching.matches.length > 0) {
      try {
        await createNewMatchNotifications(
          database, requirement.userId, requirement._id, requirement.productName,
          previousManufacturerIds, matching.matches,
        );
      } catch (notificationError) {
        console.error(`[notifications] Unable to create match notification for ${requirementId.toHexString()}`, notificationError);
      }
    }

    return { matching, ...(matchingId === undefined ? {} : { matchingId }) };
  } catch (error) {
    await requirements.updateOne(
      { _id: requirementId },
      {
        $set: {
          matchingStatus: "failed",
          matchingError: error instanceof Error ? error.message : "Unable to match requirement",
          matchingFailedAt: new Date(),
        },
        $unset: { matchingTrigger: "" },
      },
    );
    throw error;
  }
}

/** Prevents the queue worker and reconciliation scheduler matching one requirement concurrently. */
export function processRequirementMatching(
  database: Db,
  requirementId: ObjectId,
): Promise<ProcessRequirementResult> {
  const key = requirementId.toHexString();
  const active = activeRequirements.get(key);
  if (active) return active;

  const run = performRequirementMatching(database, requirementId).finally(() => {
    activeRequirements.delete(key);
  });
  activeRequirements.set(key, run);
  return run;
}
