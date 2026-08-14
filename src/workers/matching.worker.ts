import { Worker } from "bullmq";
import { ObjectId } from "mongodb";
import { getDatabase } from "../config/mongodb.js";
import { redisConnection } from "../config/redis.js";
import { processRequirementMatching } from "../matching/processRequirement.js";
import { requirementMatchingQueue, type RequirementMatchingJobData } from "../queues/matching.queue.js";
import { logger } from "../observability/logger.js";

const DEFAULT_MATCHING_WORKERS = 2;

function workerCount(): number {
  const value = Number(process.env.MATCHING_WORKERS ?? DEFAULT_MATCHING_WORKERS);
  return Number.isInteger(value) && value > 0 ? value : DEFAULT_MATCHING_WORKERS;
}

export function startMatchingWorkers(): () => Promise<void> {
  const workers = Array.from({ length: workerCount() }, (_, index) => {
    const workerName = `matching-worker-${index + 1}`;
    const worker = new Worker<RequirementMatchingJobData>(
      "requirement-matching",
      async (job) => {
        const startedAt = Date.now();
        const requirementId = new ObjectId(job.data.requirementId);
        const database = await getDatabase();
        const result = await processRequirementMatching(database, requirementId);
        logger.info("requirement_matching_completed", {
          worker: workerName,
          jobId: job.id,
          requirementId: requirementId.toHexString(),
          durationMs: Date.now() - startedAt,
          evaluatedCount: result.matching.evaluatedCount,
          hardFilterPassedCount: result.matching.hardFilterPassedCount,
          matchCount: result.matching.matches.length,
        });
      },
      { connection: redisConnection, concurrency: 1, lockDuration: 5 * 60_000 },
    );

    worker.on("failed", (job, error) => {
      logger.error("requirement_matching_failed", {
        worker: workerName, jobId: job?.id, error: error.message,
      });
    });
    worker.on("error", (error) => {
      console.error(`[${workerName}] BullMQ worker error`, error);
    });
    return worker;
  });

  console.log(`[matching-dispatcher] Started ${workers.length} requirement matching worker(s)`);
  return async () => {
    await Promise.all(workers.map((worker) => worker.close()));
    await requirementMatchingQueue.close();
  };
}
