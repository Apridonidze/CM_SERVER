import { getDatabase } from "../config/mongodb.js";
import { ensureDatabaseIndexes } from "./indexes.js";
import {
  backfillManufacturerSearchFields,
  backfillRequirementSearchFields,
} from "./manufacturerSearchBackfill.js";

let initialization: Promise<void> | undefined;

export function initializeDatabase(): Promise<void> {
  if (initialization) return initialization;
  initialization = getDatabase().then(async (database) => {
    await ensureDatabaseIndexes(database);
    const [manufacturersUpdated, requirementsUpdated] = await Promise.all([
      backfillManufacturerSearchFields(database),
      backfillRequirementSearchFields(database),
    ]);
    if (manufacturersUpdated > 0 || requirementsUpdated > 0) {
      console.log(
        `[database] Backfilled search fields for ${manufacturersUpdated} manufacturer(s) and ` +
        `${requirementsUpdated} requirement(s)`,
      );
    }
  }).catch((error: unknown) => {
    initialization = undefined;
    throw error;
  });
  return initialization;
}
