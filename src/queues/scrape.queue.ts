import { Queue } from "bullmq";
import { redisConnection } from "../config/redis.js";

export const scrapeQueue = new Queue("scrape", {
    connection: redisConnection,
    defaultJobOptions: {
        attempts: 5,
        backoff: { type: "exponential", delay: 60_000 },
        removeOnComplete: { count: 1_000 },
        removeOnFail: { count: 1_000 },
    },
});
