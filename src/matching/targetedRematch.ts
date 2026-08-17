import type { Db, ObjectId } from "mongodb";
import { enqueueRequirementMatching } from "../queues/matching.queue.js";
import {
  buildManufacturerSearchFields,
  REQUIREMENT_SEARCH_VERSION,
  type ManufacturerSearchFields,
} from "./searchFields.js";
import type { ManufacturerDocument } from "./types.js";

const BATCH_SIZE = 250;

function optionalOverlap(field: string, available: string[]): Record<string, unknown> {
  return {
    $or: [
      { [`matchingSearch.${field}`]: { $exists: false } },
      { [`matchingSearch.${field}`]: { $size: 0 } },
      ...(available.length > 0 ? [{ [`matchingSearch.${field}`]: { $in: available } }] : []),
      { matchingSearchVersion: { $ne: REQUIREMENT_SEARCH_VERSION } },
    ],
  };
}

function affectedRequirementQuery(search: ManufacturerSearchFields): Record<string, unknown> {
  const clauses = [
    optionalOverlap("geography", search.geography),
    optionalOverlap("categories", search.categories),
    optionalOverlap("serviceModels", search.serviceModels),
    optionalOverlap("processes", search.processes),
    optionalOverlap("otcMonographs", search.otcMonographs),
    optionalOverlap("moqBands", search.moqBands),
  ];
  if (!search.otcCapable) clauses.push({
    $or: [
      { "matchingSearch.otcRequired": { $ne: true } },
      { matchingSearchVersion: { $ne: REQUIREMENT_SEARCH_VERSION } },
    ],
  });
  return { status: "open", $and: clauses };
}

export async function enqueueAffectedRequirements(
  database: Db,
  manufacturer: ManufacturerDocument,
): Promise<number> {
  const search = manufacturer.search ?? buildManufacturerSearchFields(manufacturer);
  let queued = 0;
  let before: ObjectId | undefined;

  while (true) {
    const documents = await database.collection("requirements")
      .find({ ...affectedRequirementQuery(search), ...(before ? { _id: { $lt: before } } : {}) })
      .project<{ _id: ObjectId }>({ _id: 1 })
      .sort({ _id: -1 })
      .limit(BATCH_SIZE)
      .toArray();
    if (documents.length === 0) return queued;

    const ids = documents.map(({ _id }) => _id);
    await database.collection("requirements").updateMany(
      { _id: { $in: ids } },
      { $set: { matchingStatus: "pending", matchingQueuedAt: new Date() } },
    );
    const results = await Promise.allSettled(ids.map((_id) => enqueueRequirementMatching(_id.toHexString())));
    queued += results.filter((result) => result.status === "fulfilled").length;
    const failed = results.find((result): result is PromiseRejectedResult => result.status === "rejected");
    if (failed) throw failed.reason;
    before = documents.at(-1)?._id;
    if (documents.length < BATCH_SIZE) return queued;
  }
}
