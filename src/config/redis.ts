import "dotenv/config";
import type { ConnectionOptions } from "bullmq";
import { Redis, type RedisOptions } from "ioredis";

const options = {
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
} satisfies RedisOptions;

export const redisConnection: ConnectionOptions = options;
let applicationRedis: Redis | undefined;

export function getRedisClient(): Redis {
  applicationRedis ??= new Redis(options);
  return applicationRedis;
}

export async function closeRedisClient(): Promise<void> {
  const client = applicationRedis;
  applicationRedis = undefined;
  if (client) await client.quit().catch(() => client.disconnect());
}
