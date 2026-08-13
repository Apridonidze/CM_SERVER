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
}

const wait = (durationMs: number) => new Promise((resolve) => setTimeout(resolve, durationMs));

async function claimNextUrl(): Promise<UrlJob | null> {
  const database = await getDatabase();
  const staleBefore = new Date(Date.now() - CLAIM_TIMEOUT_MS);

  return database.collection<UrlJob>("urls").findOneAndUpdate(
    {
      $or: [
        { processing: { $ne: true } },
        { processingAt: { $lt: staleBefore } },
      ],
    },
    { $set: { processing: true, processingAt: new Date() } },
    { returnDocument: "after" },
  );
}

async function processUrl(job: UrlJob): Promise<void> {
  const database = await getDatabase();

  try {
    const scraped = await scrapeSite(job.url);
    const normalized = await normalizeData(scraped.data);

    await database.collection<Record<string, unknown>>("scraped-data").insertOne(normalized);
    await database.collection<UrlJob>("urls").deleteOne({ _id: job._id });
  } catch (error) {
    await database.collection("scrape-errors").insertOne({
      url: job.url,
      message: error instanceof Error ? error.message : "Unable to process website",
      failedAt: new Date(),
    });
    await database.collection<UrlJob>("urls").deleteOne({ _id: job._id });
  }
}

export function startScrapeWorker(): () => void {
  let stopped = false;

  void (async () => {
    while (!stopped) {
      try {
        const job = await claimNextUrl();

        if (job) {
          await processUrl(job);
          continue;
        }
      } catch (error) {
        console.error("Scrape worker error", error);
      }

      await wait(POLL_INTERVAL_MS);
    }
  })();

  return () => { stopped = true; };
}
