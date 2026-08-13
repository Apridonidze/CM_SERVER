import { Router } from "express";
import { getDatabase } from "../config/mongodb.js";

const scrapedDataRouter = Router();

scrapedDataRouter.get("/", async (_req, res) => {
  try {
    const database = await getDatabase();
    const data = await database.collection("scraped-data").find({}).toArray();

    res.json(data);
  } catch (error) {
    res.status(500).json({
      success: false,
      error: {
        type: "DATABASE_ERROR",
        message: error instanceof Error ? error.message : "Unable to load scraped data",
      },
    });
  }
});

export default scrapedDataRouter;
