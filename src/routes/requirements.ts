import { Router } from "express";
import { ObjectId } from "mongodb";
import { getDatabase } from "../config/mongodb.js";
import type { MatchingCriteria } from "../matching/types.js";
import { parseMatchingCriteria } from "../matching/validateCriteria.js";
import validateJwt from "../middleware/auth.js";
import { requirePermission } from "../middleware/authorization.js";
import { enqueueRequirementMatching } from "../queues/matching.queue.js";
import { buildRequirementSearchFields, REQUIREMENT_SEARCH_VERSION } from "../matching/searchFields.js";
import { pageMetadata, parsePagination } from "./pagination.js";

const requirementsRouter = Router();

requirementsRouter.get("/", validateJwt, requirePermission("requirements:read"), async (req, res) => {
  try {
    const { limit, before } = parsePagination(req.query);
    const database = await getDatabase();
    const documents = await database.collection("requirements")
      .find({ userId: new ObjectId(req.user!.id), ...(before ? { _id: { $lt: before } } : {}) })
      .sort({ _id: -1 })
      .limit(limit)
      .toArray();
    const requirements = documents.map(({ _id, ...document }) => ({
      id: _id.toHexString(),
      ...document,
    }));

    res.json({ success: true, requirements, page: pageMetadata(documents.map(({ _id }) => _id), limit) });
  } catch (error) {
    const invalidRequest = error instanceof Error && error.message.startsWith("Query parameter");
    res.status(invalidRequest ? 400 : 500).json({
      success: false,
      error: {
        type: invalidRequest ? "INVALID_REQUEST" : "DATABASE_ERROR",
        message: error instanceof Error ? error.message : "Unable to load requirements",
      },
    });
  }
});

function isOptionalString(value: unknown): value is string | undefined {
  return value === undefined || (typeof value === "string" && value.trim() !== "");
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

requirementsRouter.post("/", validateJwt, requirePermission("requirements:write"), async (req, res) => {
  const {
    productName,
    quantity,
    unit,
    description,
    specifications,
    targetPrice,
    currency,
    requiredBy,
    matchingCriteria: rawMatchingCriteria,
  } = req.body ?? {};

  if (typeof productName !== "string" || productName.trim() === "" || productName.trim().length > 500) {
    res.status(400).json({
      success: false,
      error: { type: "INVALID_REQUEST", message: 'Body field "productName" must be between 1 and 500 characters' },
    });
    return;
  }

  if (typeof quantity !== "number" || !Number.isFinite(quantity) || quantity <= 0) {
    res.status(400).json({
      success: false,
      error: { type: "INVALID_REQUEST", message: 'Body field "quantity" must be a positive number' },
    });
    return;
  }

  if (!isOptionalString(unit) || !isOptionalString(description) ||
      (unit?.length ?? 0) > 100 || (description?.length ?? 0) > 10_000) {
    res.status(400).json({
      success: false,
      error: { type: "INVALID_REQUEST", message: 'Fields "unit" and "description" are invalid or too long' },
    });
    return;
  }

  if (specifications !== undefined && !isPlainObject(specifications)) {
    res.status(400).json({
      success: false,
      error: { type: "INVALID_REQUEST", message: 'Field "specifications" must be an object' },
    });
    return;
  }

  if (specifications !== undefined && JSON.stringify(specifications).length > 50_000) {
    res.status(400).json({
      success: false,
      error: { type: "INVALID_REQUEST", message: 'Field "specifications" must not exceed 50,000 characters' },
    });
    return;
  }

  if (
    targetPrice !== undefined &&
    (typeof targetPrice !== "number" || !Number.isFinite(targetPrice) || targetPrice < 0)
  ) {
    res.status(400).json({
      success: false,
      error: { type: "INVALID_REQUEST", message: 'Field "targetPrice" must be a non-negative number' },
    });
    return;
  }

  if (currency !== undefined && (typeof currency !== "string" || !/^[A-Za-z]{3}$/.test(currency))) {
    res.status(400).json({
      success: false,
      error: { type: "INVALID_REQUEST", message: 'Field "currency" must be a three-letter currency code' },
    });
    return;
  }

  let requiredByDate: Date | undefined;
  if (requiredBy !== undefined) {
    if (typeof requiredBy !== "string" || Number.isNaN(Date.parse(requiredBy))) {
      res.status(400).json({
        success: false,
        error: { type: "INVALID_REQUEST", message: 'Field "requiredBy" must be a valid date string' },
      });
      return;
    }
    requiredByDate = new Date(requiredBy);
    const todayUtc = new Date();
    todayUtc.setUTCHours(0, 0, 0, 0);
    if (requiredByDate < todayUtc) {
      res.status(400).json({
        success: false,
        error: { type: "INVALID_REQUEST", message: 'Field "requiredBy" must be today or a future date' },
      });
      return;
    }
  }

  let matchingCriteria: MatchingCriteria | undefined;
  try {
    matchingCriteria = parseMatchingCriteria(rawMatchingCriteria);
  } catch (error) {
    res.status(400).json({
      success: false,
      error: {
        type: "INVALID_REQUEST",
        message: error instanceof Error ? error.message : "Invalid matching criteria",
      },
    });
    return;
  }

  try {
    const now = new Date();
    const requirement = {
      userId: new ObjectId(req.user!.id),
      productName: productName.trim(),
      quantity,
      ...(unit === undefined ? {} : { unit: unit.trim() }),
      ...(description === undefined ? {} : { description: description.trim() }),
      ...(specifications === undefined ? {} : { specifications }),
      ...(targetPrice === undefined ? {} : { targetPrice }),
      ...(currency === undefined ? {} : { currency: currency.toUpperCase() }),
      ...(requiredByDate === undefined ? {} : { requiredBy: requiredByDate }),
      ...(matchingCriteria === undefined ? {} : { matchingCriteria }),
      matchingSearch: buildRequirementSearchFields(matchingCriteria),
      matchingSearchVersion: REQUIREMENT_SEARCH_VERSION,
      status: "open" as const,
      matchingStatus: "pending" as const,
      createdAt: now,
      updatedAt: now,
    };

    const database = await getDatabase();
    const result = await database.collection("requirements").insertOne(requirement);
    try {
      await enqueueRequirementMatching(result.insertedId.toHexString());
    } catch (queueError) {
      // The periodic reconciliation scheduler will retry this saved requirement.
      await database.collection("requirements").updateOne(
        { _id: result.insertedId },
        {
          $set: {
            matchingStatus: "pending",
            matchingQueueError: queueError instanceof Error ? queueError.message : "Unable to queue matching",
          },
        },
      );
      console.error(`[requirements] Matching queue unavailable for ${result.insertedId.toHexString()}`, queueError);
    }

    res.status(202).json({
      success: true,
      requirement: { id: result.insertedId.toHexString(), ...requirement },
      matching: { status: "pending" },
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      error: {
        type: "DATABASE_ERROR",
        message: error instanceof Error ? error.message : "Unable to save requirement",
      },
    });
  }
});

export default requirementsRouter;
