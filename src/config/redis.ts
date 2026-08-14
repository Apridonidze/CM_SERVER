import "dotenv/config";
import type { ConnectionOptions } from "bullmq";

export const redisConnection: ConnectionOptions = {
  host: process.env.REDIS_HOST?.trim() || "127.0.0.1",
  port: Number(process.env.REDIS_PORT) || 6379,
  ...(process.env.REDIS_USERNAME?.trim() ? { username: process.env.REDIS_USERNAME.trim() } : {}),
  ...(process.env.REDIS_PASSWORD ? { password: process.env.REDIS_PASSWORD } : {}),
  ...(process.env.REDIS_TLS === "true" ? { tls: {} } : {}),
  db: Number(process.env.REDIS_DB) || 0,
  connectTimeout: Number(process.env.REDIS_CONNECT_TIMEOUT_MS) || 10_000,
  keepAlive: 10_000,
  enableReadyCheck: true,
  maxRetriesPerRequest: null,
};
