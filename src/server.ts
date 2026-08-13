import "dotenv/config";
import express from "express";
import corsMiddleware from "./middleware/cors.js";
import { normalizeData } from "./normalization/normalizeData.js";
import { scrapeSite } from "./scraper/scraper.js";

const app = express();
app.use(corsMiddleware);
app.use(express.json());

const PORT = process.env.PORT || 8080


app.get("/", (req, res) => {
    res.json({
        status: "ok",
    });
});

app.post("/scrape-site", async (req, res) => {
    const url = req.query.url;
    if (typeof url !== "string" || url.trim() === "") {
        res.status(400).json({
            success: false,
            error: { type: "INVALID_REQUEST", message: 'Query parameter "url" must be a non-empty string' },
        });
        return;
    }

    try {
        const result = await scrapeSite(url.trim());
        const normalizedData = await normalizeData(result.data);
        res.json(normalizedData);

    } catch (error) {
        res.status(500).json({
            success: false,
            error: { type: "PROCESSING_ERROR", message: error instanceof Error ? error.message : "Unable to process website" },
        });
    }
});

app.listen(PORT, () => {
    console.log(`Server running on http://localhost:${PORT}`);
});

export default app;
