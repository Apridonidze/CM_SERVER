import { Queue } from "bullmq";
import { redisConnection } from "../config/redis.js";

export interface RequirementMatchingJobData {
  requirementId: string;
}

interface EnqueueMatchingOptions {
  priority?: number;
}

export const requirementMatchingQueue = new Queue<RequirementMatchingJobData>("requirement-matching", {
  connection: redisConnection,
  defaultJobOptions: {
    attempts: 5,
    backoff: { type: "exponential", delay: 10_000 },
    removeOnComplete: true,
    removeOnFail: { count: 1_000 },
  },
});

export async function enqueueRequirementMatching(
  requirementId: string,
  options: EnqueueMatchingOptions = {},
): Promise<void> {
  const existing = await requirementMatchingQueue.getJob(requirementId);
  if (existing) {
    const state = await existing.getState();
    if (state === "completed" || state === "failed") {
      await existing.remove();
    } else if (state === "delayed") {
      await existing.promote().catch(() => undefined);
      return;
    } else {
      // Already queued or running.
      return;
    }
  }
  await requirementMatchingQueue.add(
    "match-requirement",
    { requirementId },
    { jobId: requirementId, ...(options.priority === undefined ? {} : { priority: options.priority }) },
  );
}
