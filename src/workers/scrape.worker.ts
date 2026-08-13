import type { ObjectId } from "mongodb";
import { getDatabase } from "../config/mongodb.js";
import { normalizeData } from "../normalization/normalizeData.js";
import { scrapeSite } from "../scraper/scraper.js";

const POLL_INTERVAL_MS = 2_000;
const CLAIM_TIMEOUT_MS = 30 * 60_000;

interface UrlJob {
  _id: ObjectId;
  url: string;
  processing?: boolean;
  processingAt?: Date;
  failed?: boolean;
  error?: string;
  failedAt?: Date;
}

const wait = (durationMs: number) => new Promise((resolve) => setTimeout(resolve, durationMs));

async function claimNextUrl(): Promise<UrlJob | null> {
  const database = await getDatabase();
  const staleBefore = new Date(Date.now() - CLAIM_TIMEOUT_MS);

  return database.collection<UrlJob>("urls").findOneAndUpdate(
    {
      failed: { $ne: true },
      $or: [{ processing: { $ne: true } }, { processingAt: { $lt: staleBefore } }],
    },
    { $set: { processing: true, processingAt: new Date() } },
    { returnDocument: "after" },
  );
}

async function processUrl(job: UrlJob): Promise<void> {
  const database = await getDatabase();
  const startedAt = Date.now();

  console.log(`[scrape-worker] Starting scrape: ${job.url}`);

  try {
    const scraped = await scrapeSite(job.url);
    console.log(
      `[scrape-worker] Scrape finished: ${job.url} (${scraped.scrapedUrls} pages); normalizing`,
    );

    const normalized = await normalizeData(scraped.data);
    console.log(`[scrape-worker] Normalization finished: ${job.url}; saving to MongoDB`);

    await database.collection<Record<string, unknown>>("scraped-data").insertOne(normalized);
    await database.collection<UrlJob>("urls").deleteOne({ _id: job._id });

    console.log(`[scrape-worker] Completed: ${job.url} in ${Date.now() - startedAt}ms`);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unable to process website";

    await database.collection("scrape-errors").insertOne({
      url: job.url,
      message,
      failedAt: new Date(),
    });
    await database.collection<UrlJob>("urls").updateOne(
      { _id: job._id },
      {
        $set: { failed: true, error: message, failedAt: new Date() },
        $unset: { processing: "", processingAt: "" },
      },
    );

    console.error(`[scrape-worker] Failed: ${job.url} after ${Date.now() - startedAt}ms: ${message}`);
  }
}

export function startScrapeWorker(): () => void {
  let stopped = false;
  let waitingForWork = false;

  console.log("[scrape-worker] Started; waiting for URLs");

  void (async () => {
    while (!stopped) {
      try {
        const job = await claimNextUrl();

        if (job) {
          waitingForWork = false;
          console.log(`[scrape-worker] Claimed URL: ${job.url}`);
          await processUrl(job);
          continue;
        }

        if (!waitingForWork) {
          console.log("[scrape-worker] Queue is empty; waiting for URLs");
          waitingForWork = true;
        }
      } catch (error) {
        console.error("[scrape-worker] Worker error", error);
      }

      await wait(POLL_INTERVAL_MS);
    }
  })();

  return () => {
    stopped = true;
    console.log("[scrape-worker] Stop requested");
  };
}
