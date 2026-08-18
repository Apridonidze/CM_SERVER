import type { Db, ObjectId } from "mongodb";
import type { ManufacturerMatch } from "../matching/types.js";

export async function createNewMatchNotifications(
  database: Db,
  userId: ObjectId,
  requirementId: ObjectId,
  productName: string,
  previousManufacturerIds: Set<string>,
  matches: ManufacturerMatch[],
): Promise<number> {
  const newMatches = matches.filter((match) => !previousManufacturerIds.has(match.manufacturerId));
  if (newMatches.length === 0) return 0;
  const now = new Date();
  const results = await Promise.all(newMatches.map((match) =>
    database.collection("notifications").updateOne(
      { userId, requirementId, manufacturerId: match.manufacturerId },
      {
        $setOnInsert: {
          userId, requirementId, manufacturerId: match.manufacturerId,
          type: "new-requirement-match", productName, manufacturerName: match.companyName,
          title: "New manufacturer match",
          message: `${match.companyName} now matches your ${productName} requirement.`,
          createdAt: now,
        },
      },
      { upsert: true },
    ),
  ));
  return results.reduce((count, result) => count + (result.upsertedCount > 0 ? 1 : 0), 0);
}
