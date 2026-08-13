import type { ObjectId } from "mongodb";
import { getDatabase } from "../config/mongodb.js";
import {
  completeNormalizedData,
  fillMissingFields,
  getMissingFields,
  hasPopulatedCanonicalData,
} from "../normalization/completenessChecker.js";
import { normalizeData } from "../normalization/normalizeData.js";
import { getTaxonomyDictionary } from "../normalization/taxonomyDictionary.js";
import { scrapeSite } from "../scraper/scraper.js";
import { collectSocialLinks } from "../scraper/socialLinks.js";
import { scrapeSocialProfiles } from "../scraper/socials.js";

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

function normalizeSourceUrl(value: string): string {
  try {
    const url = new URL(value.trim());
    url.hash = "";
    url.hostname = url.hostname.toLowerCase();

    if (url.pathname !== "/") url.pathname = url.pathname.replace(/\/+$/, "");
    return url.toString().replace(/\/$/, "");
  } catch {
    return value.trim();
  }
}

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
  const sourceUrl = normalizeSourceUrl(job.url);

  try {
    const dictionary = await getTaxonomyDictionary();
    const storedData = await database.collection<Record<string, unknown>>("scraped-data").findOne(
      {
        $or: [
          { sourceUrl },
          { website: sourceUrl },
          { website: `${sourceUrl}/` },
        ],
      },
    );

    if (
      storedData &&
      hasPopulatedCanonicalData(storedData, dictionary) &&
      storedData.socialLinks !== null &&
      typeof storedData.socialLinks === "object" &&
      !Array.isArray(storedData.socialLinks)
    ) {
      await database.collection<UrlJob>("urls").deleteOne({ _id: job._id });
      console.log(`[scrape-worker] Data is already stored in the database: ${sourceUrl}`);
      return;
    }

    if (storedData) {
      console.log(`[scrape-worker] Existing data is empty; reprocessing: ${sourceUrl}`);
    }

    console.log(`[scrape-worker] Starting scrape: ${sourceUrl}`);
    const scraped = await scrapeSite(job.url);

    if (
      scraped.data.text.trim() === "" &&
      scraped.data.companyName.trim() === "" &&
      scraped.data.locations.length === 0 &&
      Object.keys(scraped.data.metadata).length === 0
    ) {
      throw new Error("Website returned no extractable data");
    }

    console.log(
      `[scrape-worker] Scrape finished: ${job.url} (${scraped.scrapedUrls} pages); normalizing`,
    );

    const normalized = completeNormalizedData(await normalizeData(scraped.data), dictionary);
    const socialLinks = scraped.data.socialLinks ?? [];
    const socialProfiles = collectSocialLinks(socialLinks);

    if (!hasPopulatedCanonicalData(normalized, dictionary)) {
      throw new Error("Normalization returned no populated canonical fields");
    }
    const initialMissingFields = getMissingFields(normalized, dictionary);

    console.log(
      `[scrape-worker] Completeness check: ${initialMissingFields.length} missing fields for ${job.url}`,
    );

    let finalData = normalized;

    if (initialMissingFields.length > 0 && (scraped.data.socialLinks?.length ?? 0) > 0) {
      console.log(
        `[scrape-worker] Checking ${scraped.data.socialLinks?.length ?? 0} social profiles: ${job.url}`,
      );

      const socialData = await scrapeSocialProfiles(
        scraped.data.socialLinks ?? [],
        scraped.data.companyName,
      );

      if (socialData) {
        const socialNormalized = await normalizeData(socialData);
        finalData = fillMissingFields(normalized, socialNormalized, dictionary);

        console.log(
          `[scrape-worker] Social fallback finished: ${getMissingFields(finalData, dictionary).length} fields remain empty for ${job.url}`,
        );
      } else {
        console.log(`[scrape-worker] Social profiles provided no usable data: ${job.url}`);
      }
    }

    console.log(`[scrape-worker] Normalization finished: ${job.url}; saving to MongoDB`);

    const canonicalData = { ...finalData };
    delete canonicalData.linkedin_url;

    const document = {
      ...canonicalData,
      socialLinks: socialProfiles,
      sourceUrl,
      scrapedAt: new Date(),
    };

    if (storedData) {
      await database.collection<Record<string, unknown>>("scraped-data").replaceOne(
        { _id: storedData._id },
        document,
      );
    } else {
      await database.collection<Record<string, unknown>>("scraped-data").insertOne(document);
    }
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
