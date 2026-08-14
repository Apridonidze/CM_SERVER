import { Queue } from "bullmq";
import { redisConnection } from "../config/redis.js";

export interface RequirementMatchingJobData {
  requirementId: string;
}

export const requirementMatchingQueue = new Queue<RequirementMatchingJobData>("requirement-matching", {
  connection: redisConnection,
  defaultJobOptions: {
    attempts: 5,
    backoff: { type: "exponential", delay: 10_000 },
    removeOnComplete: { count: 1_000 },
    removeOnFail: { count: 1_000 },
  },
});
