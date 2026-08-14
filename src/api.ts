import app, { servesUi } from "./app.js";
import { disconnectMongoDB } from "./config/mongodb.js";
import { closeRedisClient } from "./config/redis.js";
import { initializeDatabase } from "./database/initialize.js";
import { requirementMatchingQueue } from "./queues/matching.queue.js";

const port = Number(process.env.PORT) || 8080;
const server = app.listen(port, () => {
  console.log(`API server running on http://localhost:${port}`);
  if (servesUi) console.log(`UI available on http://localhost:${port}/app/`);
});

void initializeDatabase().catch((error: unknown) => console.error("[database] Initialization failed", error));

async function shutdown(): Promise<void> {
  server.close();
  await requirementMatchingQueue.close();
  await closeRedisClient();
  await disconnectMongoDB();
}

process.once("SIGINT", () => { void shutdown(); });
process.once("SIGTERM", () => { void shutdown(); });
