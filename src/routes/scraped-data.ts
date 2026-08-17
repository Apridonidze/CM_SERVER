import { Router } from "express";
import { getDatabase } from "../config/mongodb.js";
import validateJwt from "../middleware/auth.js";
import { requirePermission } from "../middleware/authorization.js";
import { pageMetadata, parsePagination } from "./pagination.js";

const scrapedDataRouter = Router();

scrapedDataRouter.get("/", validateJwt, requirePermission("manufacturers:read"), async (req, res) => {
  try {
    const { limit, before } = parsePagination(req.query);
    const database = await getDatabase();
    const documents = await database.collection("scraped-data")
      .find(before ? { _id: { $lt: before } } : {})
      .sort({ _id: -1 })
      .limit(limit)
      .toArray();
    const data = documents.map(({ _id, ...document }) => ({ id: _id.toHexString(), ...document }));

    res.json({ success: true, data, page: pageMetadata(documents.map(({ _id }) => _id), limit) });
  } catch (error) {
    const invalidRequest = error instanceof Error && error.message.startsWith("Query parameter");
    res.status(invalidRequest ? 400 : 500).json({
      success: false,
      error: {
        type: invalidRequest ? "INVALID_REQUEST" : "DATABASE_ERROR",
        message: error instanceof Error ? error.message : "Unable to load scraped data",
      },
    });
  }
});

export default scrapedDataRouter;
