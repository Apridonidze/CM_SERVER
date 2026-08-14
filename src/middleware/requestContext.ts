import { randomUUID } from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import { logger } from "../observability/logger.js";

export function requestContext(req: Request, res: Response, next: NextFunction): void {
  const requestId = typeof req.headers["x-request-id"] === "string"
    ? req.headers["x-request-id"].slice(0, 128)
    : randomUUID();
  const startedAt = Date.now();
  req.requestId = requestId;
  res.setHeader("X-Request-Id", requestId);
  res.once("finish", () => logger.info("http_request", {
    requestId,
    method: req.method,
    path: req.originalUrl.split("?")[0],
    statusCode: res.statusCode,
    durationMs: Date.now() - startedAt,
    userId: req.user?.id,
  }));
  next();
}
