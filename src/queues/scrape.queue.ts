import { Queue } from "bullmq";
import { redisConnection } from "../config/redis.js";

export const scrapeQueue = new Queue("scrape", {
    connection: redisConnection,
});