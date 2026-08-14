import "dotenv/config";
import express from "express";
import { fileURLToPath } from "node:url";
import { disconnectMongoDB } from "./config/mongodb.js";
import { getDatabase } from "./config/mongodb.js";
import { ensureDatabaseIndexes } from "./database/indexes.js";
import {
    backfillManufacturerSearchFields,
    backfillRequirementSearchFields,
} from "./database/manufacturerSearchBackfill.js";
import corsMiddleware from "./middleware/cors.js";
import { startRequirementRematchScheduler } from "./matching/scheduler.js";
import authRouter from "./routes/auth.js";
import matchingRouter from "./routes/matching.js";
import requirementsRouter from "./routes/requirements.js";
import scrapedDataRouter from "./routes/scraped-data.js";
import uploaderRouter from "./routes/url.js";
import { closeBrowserRenderer, closeHttpClient } from "./scraper/scraper.js";
import { startScrapeWorkers } from "./workers/scrape.worker.js";
import { startMatchingWorkers } from "./workers/matching.worker.js";

const app = express();
app.use(corsMiddleware);
app.use(express.json());

// Optional, self-contained testing UI. The API works independently of this block.
const servesUi = process.env.SERVE_UI !== "false";
if (servesUi) {
    const publicDirectory = fileURLToPath(new URL("../public", import.meta.url));
    app.use("/app", express.static(publicDirectory));
}



const PORT = process.env.PORT || 8080


app.get("/", (req, res) => {
    res.json({
        status: "ok",
    });
});

app.use("/url", uploaderRouter);
app.use("/scraped-data", scrapedDataRouter);
app.use("/auth", authRouter);
app.use("/requirements", requirementsRouter);
app.use("/matching", matchingRouter);

const server = app.listen(PORT, () => {
    console.log(`Server running on http://localhost:${PORT}`);
    if (servesUi) console.log(`UI available on http://localhost:${PORT}/app/`);
});

const stopScrapeWorkers = startScrapeWorkers();
const stopMatchingWorkers = startMatchingWorkers();
const stopRequirementRematchScheduler = startRequirementRematchScheduler();

void getDatabase().then(async (database) => {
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
    console.error("[database] Initialization failed", error);
});

async function shutdown(): Promise<void> {
    await Promise.all([stopScrapeWorkers(), stopMatchingWorkers(), stopRequirementRematchScheduler()]);
    await Promise.all([closeHttpClient(), closeBrowserRenderer()]);
    server.close();
    await disconnectMongoDB();
}

process.once("SIGINT", () => { void shutdown(); });
process.once("SIGTERM", () => { void shutdown(); });

export default app;
