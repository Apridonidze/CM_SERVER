import { Router } from "express";
import { getDatabase } from "../config/mongodb.js";

const uploaderRouter = Router();

uploaderRouter.post("/", async (req, res) => {
  const url = req.query.url;

  if (typeof url !== "string" || url.trim() === "") {
    res.status(400).json({
      success: false,
      error: { type: "INVALID_REQUEST", message: 'Query parameter "url" must be a non-empty string' },
    });
    return;
  }

  try {
    const database = await getDatabase();
    const result = await database.collection<{ url: string }>("urls").insertOne({ url: url.trim() });

    res.status(201).json({ success: true, id: result.insertedId });
  } catch (error) {
    res.status(500).json({
      success: false,
      error: {
        type: "DATABASE_ERROR",
        message: error instanceof Error ? error.message : "Unable to save URL",
      },
    });
  }
});

export default uploaderRouter;
