import "dotenv/config";
import express from "express";
import { fileURLToPath } from "node:url";
import corsMiddleware from "./middleware/cors.js";
import authRouter from "./routes/auth.js";
import healthRouter from "./routes/health.js";
import matchingRouter from "./routes/matching.js";
import requirementsRouter from "./routes/requirements.js";
import scrapedDataRouter from "./routes/scraped-data.js";
import uploaderRouter from "./routes/url.js";

const app = express();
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

export { servesUi };
export default app;
