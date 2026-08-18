import "dotenv/config";
import express from "express";
import { fileURLToPath } from "node:url";
import corsMiddleware from "./middleware/cors.js";
import { requestContext } from "./middleware/requestContext.js";
import authRouter from "./routes/auth.js";
import healthRouter from "./routes/health.js";
import matchingRouter from "./routes/matching.js";
import notificationsRouter from "./routes/notifications.js";
import requirementsRouter from "./routes/requirements.js";
import scrapedDataRouter from "./routes/scraped-data.js";
import uploaderRouter from "./routes/url.js";

const app = express();
app.set("trust proxy", process.env.TRUST_PROXY === "true" ? 1 : false);
app.use(requestContext);
app.use(corsMiddleware);
app.use(express.json({ limit: process.env.JSON_BODY_LIMIT?.trim() || "256kb" }));

const servesUi = process.env.SERVE_UI !== "false";
if (servesUi) {
  const publicDirectory = fileURLToPath(new URL("../public", import.meta.url));
  app.use("/app", express.static(publicDirectory));
}

app.get("/", (_req, res) => res.json({ status: "ok" }));
app.use("/health", healthRouter);
app.use("/url", uploaderRouter);
app.use("/scraped-data", scrapedDataRouter);
app.use("/auth", authRouter);
app.use("/requirements", requirementsRouter);
app.use("/matching", matchingRouter);
app.use("/notifications", notificationsRouter);

app.use((error: unknown, _req: express.Request, res: express.Response, next: express.NextFunction) => {
  if (!error) return next();
  const bodyTooLarge = typeof error === "object" && error !== null && "type" in error && error.type === "entity.too.large";
  res.status(bodyTooLarge ? 413 : 400).json({
    success: false,
    error: {
      type: bodyTooLarge ? "PAYLOAD_TOO_LARGE" : "INVALID_JSON",
      message: bodyTooLarge ? "Request body is too large" : "Request body must contain valid JSON",
    },
  });
});

export { servesUi };
export default app;
