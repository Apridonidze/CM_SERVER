import { Router } from "express";
import { getDatabase } from "../config/mongodb.js";
import { requirementMatchingQueue } from "../queues/matching.queue.js";

const healthRouter = Router();
const TIMEOUT_MS = 3_000;

function withTimeout<T>(operation: Promise<T>): Promise<T> {
  return Promise.race([
    operation,
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error("Health check timed out")), TIMEOUT_MS)),
  ]);
}

healthRouter.get("/live", (_req, res) => res.json({ status: "ok" }));
healthRouter.get("/ready", async (_req, res) => {
  try {
    const database = await getDatabase();
    await withTimeout(Promise.all([database.command({ ping: 1 }), requirementMatchingQueue.waitUntilReady()]));
    res.json({ status: "ready", mongodb: "ok", redis: "ok" });
  } catch {
    res.status(503).json({ status: "unavailable" });
  }
});

export default healthRouter;
