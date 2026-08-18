import { Worker } from "bullmq";
import { ObjectId } from "mongodb";
import { redisConnection } from "../config/redis.js";
import { getDatabase } from "../config/mongodb.js";
import {
  completeNormalizedData,
  fillMissingFields,
  getMissingFields,
  hasPopulatedCanonicalData,
  isMissingValue,
} from "../normalization/completenessChecker.js";
import { applyCapacityEvidence, extractCapacityEvidence } from "../normalization/capacityEvidence.js";
import { certificationImageMetadata, extractCertificationOcr } from "../normalization/certificationOcr.js";
import { applyFacilityEvidence, extractFacilityEvidence } from "../normalization/facilityEvidence.js";
import { enqueueAffectedRequirements } from "../matching/targetedRematch.js";
import { buildManufacturerSearchFields, MANUFACTURER_SEARCH_VERSION } from "../matching/searchFields.js";
import type { ManufacturerDocument } from "../matching/types.js";
import { normalizeData } from "../normalization/normalizeData.js";
import { getTaxonomyDictionary } from "../normalization/taxonomyDictionary.js";
import { scrapeSite } from "../scraper/scraper.js";
import { collectSocialLinks } from "../scraper/socialLinks.js";
import { scrapeSocialProfiles } from "../scraper/socials.js";
import { scrapeQueue } from "../queues/scrape.queue.js";

const POLL_INTERVAL_MS = 2_000;
const CLAIM_TIMEOUT_MS = 30 * 60_000;
const RATE_LIMIT_REQUEUE_MS = 30 * 60_000;
const DEFAULT_WORKER_COUNT = 3;
const DEFAULT_JOB_LOCK_DURATION_MS = 10 * 60_000;
const SOCIAL_FALLBACK_FIELDS = new Set([
  "company_name", "year_founded", "about_blurb", "hq_city", "hq_state", "hq_country",
]);
const UNKNOWN_PLACEHOLDER = /^(?:unknown|n\/?a|na|none|null|not\s+provided|not\s+available|unspecified|tbd|nill?)$/i;

function sanitizeUnknownPlaceholders<T>(value: T): T {
  if (typeof value === "string") {
    return (UNKNOWN_PLACEHOLDER.test(value.trim()) ? "" : value) as T;
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeUnknownPlaceholders(item)) as T;
  }
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([key, item]) => [key, sanitizeUnknownPlaceholders(item)]),
    ) as T;
  }
  return value;
}

interface ScrapeJobData {
  mongoId: string;
  url: string;
}

interface UrlJob {
  _id: ObjectId;
  url: string;
  processing?: boolean;
  processingAt?: Date;
  failed?: boolean;
  error?: string;
  failedAt?: Date;
  retryAt?: Date;
  rateLimitRetries?: number;
}

const wait = (durationMs: number) => new Promise((resolve) => setTimeout(resolve, durationMs));

function isRateLimitError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;

  const candidate = error as Record<string, unknown>;
  const status = candidate.status ?? candidate.statusCode;
  const message = error instanceof Error ? error.message : String(candidate.message ?? "");

  return status === 429 || /(?:rate[ -]?limit|too many requests|quota exceeded|HTTP 429)/i.test(message);
}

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

async function resolveScrapeErrors(sourceUrl: string, originalUrl: string): Promise<number> {
  try {
    const database = await getDatabase();
    const variants = [...new Set([
      originalUrl,
      originalUrl.replace(/\/$/, ""),
      `${originalUrl.replace(/\/$/, "")}/`,
      sourceUrl,
      `${sourceUrl}/`,
    ])];
    const result = await database.collection("scrape-errors").updateMany({
      $or: [
        { sourceUrl },
        { url: { $in: variants } },
      ],
      resolvedAt: { $exists: false },
    }, {
      $set: { status: "resolved", resolvedAt: new Date() },
    });
    return result.modifiedCount;
  } catch (error) {
    console.error(`[scrape-worker] Unable to clear resolved errors for ${sourceUrl}`, error);
    return 0;
  }
}

async function claimNextUrl(): Promise<UrlJob | null> {
  const database = await getDatabase();
  const staleBefore = new Date(Date.now() - CLAIM_TIMEOUT_MS);

  return database.collection<UrlJob>("urls").findOneAndUpdate(
    {
      failed: { $ne: true },
      $and: [
        { $or: [{ retryAt: { $exists: false } }, { retryAt: { $lte: new Date() } }] },
      ],
      $or: [{ processing: { $ne: true } }, { processingAt: { $lt: staleBefore } }],
    },
    { $set: { processing: true, processingAt: new Date() } },
    { returnDocument: "after" },
  );
}

async function recoverInterruptedClaims(): Promise<void> {
  const database = await getDatabase();
  const claimedJobs = await database.collection<UrlJob>("urls").find({
    processing: true,
    failed: { $ne: true },
  }).toArray();
  let recovered = 0;

  for (const claimedJob of claimedJobs) {
    const bullJob = await scrapeQueue.getJob(claimedJob._id.toHexString());
    const state = bullJob ? await bullJob.getState() : "missing";

    if (["active", "waiting", "delayed", "prioritized", "waiting-children"].includes(state)) {
      continue;
    }

    await bullJob?.remove();
    await database.collection<UrlJob>("urls").updateOne(
      { _id: claimedJob._id },
      { $unset: { processing: "", processingAt: "" } },
    );
    recovered += 1;
  }

  if (recovered > 0) {
    console.log(`[scrape-dispatcher] Recovered ${recovered} interrupted MongoDB URL claims`);
  }
}

async function processUrl(job: UrlJob, workerName: string, finalAttempt: boolean): Promise<void> {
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
      !Array.isArray(storedData.socialLinks) &&
      storedData.domainValidationVersion === 1
    ) {
      await database.collection<UrlJob>("urls").deleteOne({ _id: job._id });
      const clearedErrors = await resolveScrapeErrors(sourceUrl, job.url);
      if (clearedErrors > 0) {
        console.log(`[${workerName}] Cleared ${clearedErrors} resolved scrape error(s): ${sourceUrl}`);
      }
      console.log(`[${workerName}] Data is already stored in the database: ${sourceUrl}`);
      return;
    }

    if (storedData) {
      console.log(`[${workerName}] Existing data is empty; reprocessing: ${sourceUrl}`);
    }

    console.log(`[${workerName}] Starting scrape: ${sourceUrl}`);
    const scraped = await scrapeSite(job.url);
    const imageCandidates = scraped.data.imageCandidates ?? [];
    const imageMetadata = certificationImageMetadata(imageCandidates);
    const certificationOcr = await extractCertificationOcr(imageCandidates);
    if (imageMetadata || certificationOcr) {
      scraped.data.text = [scraped.data.text, imageMetadata, certificationOcr].filter(Boolean).join("\n\n");
    }

    if (
      scraped.data.text.trim() === "" &&
      scraped.data.companyName.trim() === "" &&
      scraped.data.locations.length === 0 &&
      Object.keys(scraped.data.metadata).length === 0
    ) {
      throw new Error("Website returned no extractable data");
    }

    console.log(
      `[${workerName}] Scrape finished: ${job.url} (${scraped.scrapedUrls} pages); normalizing`,
    );

    const normalized = completeNormalizedData(await normalizeData(scraped.data), dictionary);
    const socialLinks = scraped.data.socialLinks ?? [];
    const socialProfiles = collectSocialLinks(socialLinks);

    if (!hasPopulatedCanonicalData(normalized, dictionary)) {
      throw new Error("Normalization returned no populated canonical fields");
    }
    const initialMissingFields = getMissingFields(normalized, dictionary);

    console.log(
      `[${workerName}] Completeness check: ${initialMissingFields.length} missing fields for ${job.url}`,
    );

    let finalData = normalized;
    const facilityEvidence = extractFacilityEvidence(scraped.data.text);
    const capacityEvidence = extractCapacityEvidence(scraped.data.text);
    let socialSourceData: Record<string, unknown> | undefined;

    const missingSocialFields = initialMissingFields.filter((field) => SOCIAL_FALLBACK_FIELDS.has(field));
    if (missingSocialFields.length > 0 && (scraped.data.socialLinks?.length ?? 0) > 0) {
      console.log(
        `[${workerName}] Checking social profiles for ${missingSocialFields.join(", ")}: ${job.url}`,
      );

      const socialData = await scrapeSocialProfiles(
        scraped.data.socialLinks ?? [],
        scraped.data.companyName,
      );

      if (socialData) {
        const socialNormalized = await normalizeData(socialData);
        finalData = fillMissingFields(normalized, socialNormalized, dictionary);
        // Store social-sourced data for later reference
        socialSourceData = socialNormalized;

        console.log(
          `[${workerName}] Social fallback finished: ${getMissingFields(finalData, dictionary).length} fields remain empty for ${job.url}`,
        );
      } else {
        console.log(`[${workerName}] Social profiles provided no usable data: ${job.url}`);
      }
    }

    console.log(`[${workerName}] Normalization finished: ${job.url}; saving to MongoDB`);

    const canonicalData: Record<string, unknown> = { ...finalData, website: sourceUrl };
    Object.assign(canonicalData, applyFacilityEvidence(canonicalData, facilityEvidence));
    Object.assign(canonicalData, applyCapacityEvidence(canonicalData, capacityEvidence));
    canonicalData.domains = scraped.data.observedDomains ?? [];

    // Preserve additional scraped data alongside canonical fields
    const document: Record<string, unknown> = {
      ...canonicalData,
      socialLinks: socialProfiles,
      capabilityNavigationLinks: scraped.data.navigationLinks ?? [],
      scrapedMetadata: scraped.data.metadata ?? {},
      scrapedLocations: scraped.data.locations ?? [],
      domainValidationVersion: 1,
      sourceUrl,
      scrapedAt: new Date(),
    };
    
    // Include raw scraped fields/tables/jsonLd from full ScrapedData (not available from WebsiteData)
    if ("fields" in scraped.data) {
      document.scrapedFields = scraped.data.fields ?? {};
    }
    if ("tables" in scraped.data) {
      document.scrapedTables = scraped.data.tables ?? [];
    }
    if ("jsonLd" in scraped.data) {
      document.scrapedJsonLd = scraped.data.jsonLd ?? [];
    }
    
    // Include social source data if available (fields/tables/jsonLd from LinkedIn and other social profiles)
    if (socialSourceData) {
      if ("fields" in socialSourceData && !isMissingValue(socialSourceData.fields)) {
        document.socialScrapedFields = socialSourceData.fields;
      }
      if ("tables" in socialSourceData && !isMissingValue(socialSourceData.tables)) {
        document.socialScrapedTables = socialSourceData.tables;
      }
      if ("jsonLd" in socialSourceData && !isMissingValue(socialSourceData.jsonLd)) {
        document.socialScrapedJsonLd = socialSourceData.jsonLd;
      }
    }
    
    const sanitizedDocument = sanitizeUnknownPlaceholders(document);
    Object.assign(sanitizedDocument, {
      search: buildManufacturerSearchFields(sanitizedDocument as unknown as import("../matching/types.js").ManufacturerDocument),
      searchVersion: MANUFACTURER_SEARCH_VERSION,
    });

    if (storedData) {
      await database.collection<Record<string, unknown>>("scraped-data").replaceOne(
        { _id: storedData._id },
        sanitizedDocument,
      );
    } else {
      await database.collection<Record<string, unknown>>("scraped-data").insertOne(sanitizedDocument);
    }

    await database.collection<UrlJob>("urls").deleteOne({ _id: job._id });
    const clearedErrors = await resolveScrapeErrors(sourceUrl, job.url);

    if (clearedErrors > 0) {
      console.log(`[${workerName}] Cleared ${clearedErrors} resolved scrape error(s): ${sourceUrl}`);
    }

    console.log(`[${workerName}] Completed: ${job.url} in ${Date.now() - startedAt}ms`);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unable to process website";

    if (isRateLimitError(error)) {
      console.warn(
        `[${workerName}] Rate limited: ${job.url}; BullMQ will retry with backoff: ${message}`,
      );
      throw error;
    }

    const failedAt = new Date();
    const status = finalAttempt ? "failed" : "retrying";
    await database.collection("scrape-errors").updateOne(
      { sourceUrl, resolvedAt: { $exists: false }, status: { $in: ["retrying", "failed"] } },
      {
        $set: { url: job.url, sourceUrl, message, status, lastFailedAt: failedAt },
        $setOnInsert: { firstFailedAt: failedAt },
        $inc: { attemptCount: 1 },
      },
      { upsert: true },
    );
    await database.collection<UrlJob>("urls").updateOne({ _id: job._id }, finalAttempt ? {
      $set: { failed: true, error: message, failedAt },
      $unset: { processing: "", processingAt: "", retrying: "", lastError: "" },
    } : {
      $set: { processing: true, processingAt: failedAt, retrying: true, lastError: message },
      $unset: { failed: "", error: "", failedAt: "" },
    });

    console.error(`[${workerName}] Failed: ${job.url} after ${Date.now() - startedAt}ms: ${message}`);
    throw error;
  }
}

function workerCount(): number {
  const value = Number(process.env.SCRAPE_WORKERS ?? DEFAULT_WORKER_COUNT);
  return Number.isInteger(value) && value > 0 ? value : DEFAULT_WORKER_COUNT;
}

function jobLockDuration(): number {
  const value = Number(process.env.SCRAPE_JOB_LOCK_DURATION_MS ?? DEFAULT_JOB_LOCK_DURATION_MS);
  return Number.isFinite(value) && value >= 30_000 ? value : DEFAULT_JOB_LOCK_DURATION_MS;
}

async function reportWorkerError(workerName: string, error: Error): Promise<void> {
  const lockJobId = error.message.match(
    /^(?:could not renew lock for job|Missing lock for job)\s+([^.\s]+)/i,
  )?.[1];

  if (lockJobId) {
    try {
      const job = await scrapeQueue.getJob(lockJobId);
      const state = job ? await job.getState() : "missing";
      if (state === "completed" || state === "failed") {
        console.warn(
          `[${workerName}] Ignored late BullMQ lock event for terminal job ${lockJobId} (${state})`,
        );
        return;
      }
    } catch (stateError) {
      console.error(`[${workerName}] Unable to inspect BullMQ lock error state`, stateError);
    }
  }

  console.error(`[${workerName}] BullMQ worker error`, error);
}

export function startScrapeWorkers(): () => Promise<void> {
  let stopped = false;
  let waitingForWork = false;
  const count = workerCount();
  const lockDuration = jobLockDuration();
  const workers = Array.from({ length: count }, (_, index) => {
    const workerName = `scrape-worker-${index + 1}`;
    const worker = new Worker<ScrapeJobData>(
      "scrape",
      async (bullJob) => {
        console.log(`[${workerName}] Received BullMQ job ${bullJob.id}: ${bullJob.data.url}`);
        await processUrl(
          { _id: new ObjectId(bullJob.data.mongoId), url: bullJob.data.url },
          workerName,
          bullJob.attemptsMade + 1 >= (bullJob.opts.attempts ?? 1),
        );
      },
      {
        connection: redisConnection,
        concurrency: 1,
        lockDuration,
        lockRenewTime: Math.min(60_000, Math.floor(lockDuration / 2)),
      },
    );

    worker.on("completed", (job) => {
      // Queue targeted matching only after BullMQ releases the scrape job lock.
      void (async () => {
        const database = await getDatabase();
        const sourceUrl = normalizeSourceUrl(job.data.url);
        const manufacturer = await database.collection<ManufacturerDocument>("scraped-data")
          .findOne({ sourceUrl });
        if (!manufacturer) return;
        const queued = await enqueueAffectedRequirements(database, manufacturer);
        console.log(`[${workerName}] Queued ${queued} affected requirement(s) for ${sourceUrl}`);
      })().catch((error: unknown) => {
        console.error(`[${workerName}] Targeted post-scrape matching failed for job ${job.id}`, error);
      });
    });

    worker.on("error", (error) => {
      void reportWorkerError(workerName, error);
    });

    worker.on("failed", (job, error) => {
      console.error(`[${workerName}] BullMQ job ${job?.id ?? "unknown"} failed: ${error.message}`);

      if (!job || !isRateLimitError(error) || job.attemptsMade < (job.opts.attempts ?? 1)) return;

      void (async () => {
        const database = await getDatabase();
        const mongoId = new ObjectId(job.data.mongoId);
        const retryAt = new Date(Date.now() + RATE_LIMIT_REQUEUE_MS);

        await job.remove().catch(() => undefined);
        await database.collection<UrlJob>("urls").updateOne(
          { _id: mongoId },
          {
            $set: { retryAt },
            $inc: { rateLimitRetries: 1 },
            $unset: { processing: "", processingAt: "", failed: "", error: "", failedAt: "" },
          },
        );
        console.warn(
          `[${workerName}] Rate-limit retries exhausted for ${job.data.url}; deferred until ${retryAt.toISOString()}`,
        );
      })().catch((requeueError: unknown) => {
        console.error(`[${workerName}] Unable to defer rate-limited URL`, requeueError);
      });
    });
    return worker;
  });

  console.log(`[scrape-dispatcher] Started ${count} BullMQ workers; waiting for URLs`);

  const dispatcherPromise = (async () => {
    try {
      await recoverInterruptedClaims();
    } catch (error) {
      console.error("[scrape-dispatcher] Startup recovery error", error);
    }

    while (!stopped) {
      try {
        const job = await claimNextUrl();

        if (job) {
          waitingForWork = false;
          try {
            await scrapeQueue.add(
              "scrape-website",
              { mongoId: job._id.toHexString(), url: job.url },
              { jobId: job._id.toHexString() },
            );
          } catch (error) {
            const database = await getDatabase();
            await database.collection<UrlJob>("urls").updateOne(
              { _id: job._id },
              { $unset: { processing: "", processingAt: "" } },
            );
            throw error;
          }
          console.log(`[scrape-dispatcher] Queued URL: ${job.url}`);
          continue;
        }

        if (!waitingForWork) {
          console.log("[scrape-dispatcher] MongoDB URL queue is empty; waiting");
          waitingForWork = true;
        }
      } catch (error) {
        console.error("[scrape-dispatcher] Dispatch error", error);
      }

      await wait(POLL_INTERVAL_MS);
    }
  })();

  return async () => {
    stopped = true;
    console.log("[scrape-dispatcher] Stop requested");
    await dispatcherPromise;
    await Promise.all(workers.map((worker) => worker.close()));
    await scrapeQueue.close();
  };
}
