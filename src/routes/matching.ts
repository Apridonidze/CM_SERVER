import { Router } from "express";
import { ObjectId } from "mongodb";
import { getDatabase } from "../config/mongodb.js";
import { getMatchingResultsForUser } from "../matching/storage.js";
import validateJwt from "../middleware/auth.js";
import { requirePermission } from "../middleware/authorization.js";
import { pageMetadata, parsePagination } from "./pagination.js";

const matchingRouter = Router();

matchingRouter.get("/", validateJwt, requirePermission("matching:read"), async (req, res) => {
  try {
    const { limit, before } = parsePagination(req.query);
    const database = await getDatabase();
    const documents = await getMatchingResultsForUser(database, new ObjectId(req.user!.id), limit, before);
    const matching = documents.map(({ _id, ...document }) => ({
      id: _id.toHexString(),
      ...document,
    }));

    res.json({ success: true, matching, page: pageMetadata(documents.map(({ _id }) => _id), limit) });
  } catch (error) {
    const invalidRequest = error instanceof Error && error.message.startsWith("Query parameter");
    res.status(invalidRequest ? 400 : 500).json({
      success: false,
      error: {
        type: invalidRequest ? "INVALID_REQUEST" : "DATABASE_ERROR",
        message: error instanceof Error ? error.message : "Unable to load matching results",
      },
    });
  }
});

export default matchingRouter;
