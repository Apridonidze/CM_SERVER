import "dotenv/config";
import express from "express";
import { scrape } from "./scraper/scraper.js";

const app = express();
app.use(express.json());

const PORT = process.env.PORT || 8080


app.get("/", (req, res) => {
    res.json({
        status: "ok",
    });
});

app.post("/scrape", async (req, res) => {
    const url = req.body?.url;

    if (typeof url !== "string" || url.trim() === "") {
        res.status(400).json({
            success: false,
            error: {
                type: "INVALID_REQUEST",
                message: 'Request body must contain a non-empty "url" string',
            },
        });
        return;
    }

    const result = await scrape(url.trim());
    const statusCode = result.success
        ? 200
        : result.error.type === "INVALID_URL"
            ? 400
            : 502;

    res.status(statusCode).json(result);
});

app.listen(PORT, () => {
    console.log(`Server running on http://localhost:${PORT}`);
});

export default app;
