import "dotenv/config";
import { disconnectMongoDB } from "./config/mongodb.js";
import { initializeDatabase } from "./database/initialize.js";
import { startRequirementRematchScheduler } from "./matching/scheduler.js";
import { closeBrowserRenderer, closeHttpClient } from "./scraper/scraper.js";
import { startMatchingWorkers } from "./workers/matching.worker.js";
import { startScrapeWorkers } from "./workers/scrape.worker.js";

void initializeDatabase().catch((error: unknown) => console.error("[database] Initialization failed", error));
const stopScrapeWorkers = startScrapeWorkers();
const stopMatchingWorkers = startMatchingWorkers();
const stopScheduler = startRequirementRematchScheduler();

async function shutdown(): Promise<void> {
  await Promise.all([stopScrapeWorkers(), stopMatchingWorkers(), stopScheduler()]);
  await Promise.all([closeHttpClient(), closeBrowserRenderer()]);
  await disconnectMongoDB();
}

process.once("SIGINT", () => { void shutdown(); });
process.once("SIGTERM", () => { void shutdown(); });
