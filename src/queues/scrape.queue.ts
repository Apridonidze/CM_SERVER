import { Queue } from "bullmq";
import { redisConnection } from "../config/redis.js";

export const scrapeQueue = new Queue("scrape", {
    connection: redisConnection,
    defaultJobOptions: {
        attempts: 1,
        removeOnComplete: { count: 1_000 },
        removeOnFail: { count: 1_000 },
    },
});
