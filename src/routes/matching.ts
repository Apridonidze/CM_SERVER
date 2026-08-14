import { Router } from "express";
import { ObjectId } from "mongodb";
import { getDatabase } from "../config/mongodb.js";
import { getMatchingResultsForUser } from "../matching/storage.js";
import validateJwt from "../middleware/auth.js";

const matchingRouter = Router();

matchingRouter.get("/", validateJwt, async (req, res) => {
  try {
    const database = await getDatabase();
    const documents = await getMatchingResultsForUser(database, new ObjectId(req.user!.id));
    const matching = documents.map(({ _id, ...document }) => ({
      id: _id.toHexString(),
      ...document,
    }));

    res.json({ success: true, matching });
  } catch (error) {
    res.status(500).json({
      success: false,
      error: {
        type: "DATABASE_ERROR",
        message: error instanceof Error ? error.message : "Unable to load matching results",
      },
    });
  }
});

export default matchingRouter;
