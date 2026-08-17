import { Router } from "express";
import { ObjectId } from "mongodb";
import { getDatabase } from "../config/mongodb.js";
import validateJwt from "../middleware/auth.js";
import { requirePermission } from "../middleware/authorization.js";
import { rateLimit } from "../middleware/rateLimit.js";
import { assertPublicHttpUrl } from "../scraper/urlSafety.js";

const uploaderRouter = Router();

uploaderRouter.post("/", validateJwt, requirePermission("catalog:submit"), rateLimit("url-submit", Number(process.env.URL_RATE_LIMIT) || 60), async (req, res) => {
  const url = req.query.url;

  if (typeof url !== "string" || url.trim() === "") {
    res.status(400).json({
      success: false,
      error: { type: "INVALID_REQUEST", message: 'Query parameter "url" must be a non-empty string' },
    });
    return;
  }

  try {
    const safeUrl = await assertPublicHttpUrl(url.trim());
    safeUrl.hash = "";
    const normalizedUrl = safeUrl.toString().replace(/\/$/, "");
    const database = await getDatabase();
    const saved = await database.collection<{ _id: ObjectId; url: string; urlKey: string }>("urls")
      .findOneAndUpdate(
        { urlKey: normalizedUrl.toLowerCase() },
        { $setOnInsert: { url: normalizedUrl, urlKey: normalizedUrl.toLowerCase() } },
        { upsert: true, returnDocument: "after" },
      );
    if (!saved) throw new Error("Unable to save URL");

    res.status(201).json({ success: true, id: saved._id });
  } catch (error) {
    const invalidUrl = error instanceof Error && /URL|HTTP|network address|ports/i.test(error.message);
    res.status(invalidUrl ? 400 : 500).json({
      success: false,
      error: {
        type: invalidUrl ? "INVALID_URL" : "DATABASE_ERROR",
        message: error instanceof Error ? error.message : "Unable to save URL",
      },
    });
  }
});

export default uploaderRouter;
