import app, { servesUi } from "./app.js";
import { disconnectMongoDB } from "./config/mongodb.js";
import { closeRedisClient } from "./config/redis.js";
import { initializeDatabase } from "./database/initialize.js";
import { startRequirementRematchScheduler } from "./matching/scheduler.js";
import { closeBrowserRenderer, closeHttpClient } from "./scraper/scraper.js";
import { startMatchingWorkers } from "./workers/matching.worker.js";
import { startScrapeWorkers } from "./workers/scrape.worker.js";

const port = Number(process.env.PORT) || 8080;
const server = app.listen(port, () => {
  console.log(`Server running on http://localhost:${port}`);
  if (servesUi) console.log(`UI available on http://localhost:${port}/app/`);
});

void initializeDatabase().catch((error: unknown) => console.error("[database] Initialization failed", error));
const stopScrapeWorkers = startScrapeWorkers();
const stopMatchingWorkers = startMatchingWorkers();
const stopScheduler = startRequirementRematchScheduler();

async function shutdown(): Promise<void> {
  await Promise.all([stopScrapeWorkers(), stopMatchingWorkers(), stopScheduler()]);
  await Promise.all([closeHttpClient(), closeBrowserRenderer()]);
  await closeRedisClient();
  server.close();
  await disconnectMongoDB();
}

process.once("SIGINT", () => { void shutdown(); });
process.once("SIGTERM", () => { void shutdown(); });

export default app;
