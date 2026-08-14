import type { Db } from "mongodb";
import {
  buildManufacturerSearchFields,
  MANUFACTURER_SEARCH_VERSION,
} from "../matching/searchFields.js";
import type { ManufacturerDocument } from "../matching/types.js";

const BATCH_SIZE = 250;

export async function backfillManufacturerSearchFields(database: Db): Promise<number> {
  let updated = 0;
  while (true) {
    const documents = await database.collection<ManufacturerDocument>("scraped-data")
      .find({ searchVersion: { $ne: MANUFACTURER_SEARCH_VERSION } })
      .limit(BATCH_SIZE)
      .toArray();
    if (documents.length === 0) return updated;

    const result = await database.collection("scraped-data").bulkWrite(documents.map((document) => ({
      updateOne: {
        filter: { _id: document._id },
        update: { $set: {
          search: buildManufacturerSearchFields(document),
          searchVersion: MANUFACTURER_SEARCH_VERSION,
        } },
      },
    })), { ordered: false });
    updated += result.modifiedCount;
  }
}
