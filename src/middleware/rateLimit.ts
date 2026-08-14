import type { NextFunction, Request, Response } from "express";
import { getRedisClient } from "../config/redis.js";
import { logger } from "../observability/logger.js";

export function rateLimit(scope: string, maximum: number, windowSeconds = 60) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const identity = req.user?.id ?? req.ip ?? "unknown";
    const window = Math.floor(Date.now() / (windowSeconds * 1_000));
    const key = `rate-limit:${scope}:${identity}:${window}`;
    try {
      const redis = getRedisClient();
      const count = await redis.incr(key);
      if (count === 1) await redis.expire(key, windowSeconds + 1);
      res.setHeader("RateLimit-Limit", maximum);
      res.setHeader("RateLimit-Remaining", Math.max(0, maximum - count));
      if (count > maximum) {
        res.setHeader("Retry-After", windowSeconds);
        res.status(429).json({
          success: false,
          error: { type: "RATE_LIMITED", message: "Too many requests; try again shortly" },
        });
        return;
      }
    } catch (error) {
      logger.warn("rate_limit_unavailable", {
        scope,
        requestId: req.requestId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
    next();
  };
}
