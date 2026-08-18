import "dotenv/config";
import { MongoClient, ObjectId } from "mongodb";

const UNKNOWN_PLACEHOLDER = /^(?:unknown|n\/?a|na|none|null|not\s+provided|not\s+available|unspecified|tbd|nill?)$/i;

interface Options {
  dryRun: boolean;
  limit?: number;
}

function parseOptions(argv: string[]): Options {
  const dryRun = argv.includes("--dry-run");
  const limitFlagIndex = argv.findIndex((arg) => arg === "--limit");

  let limit: number | undefined;
  if (limitFlagIndex >= 0) {
    const raw = argv[limitFlagIndex + 1];
    const parsed = Number(raw);
    if (!Number.isFinite(parsed) || parsed <= 0 || !Number.isInteger(parsed)) {
      throw new Error('Invalid --limit value. Use a positive integer, e.g. --limit 500');
    }
    limit = parsed;
  }

  return { dryRun, ...(limit === undefined ? {} : { limit }) };
}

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

async function run(): Promise<void> {
  const options = parseOptions(process.argv.slice(2));

  const uri = process.env.MONGO_URI?.trim();
  if (!uri) throw new Error("MONGO_URI is not configured");

  const client = new MongoClient(uri);
  await client.connect();

  try {
    const database = client.db(process.env.MONGO_DB_NAME?.trim() || undefined);
    const collection = database.collection<Record<string, unknown>>("scraped-data");

    const cursor = collection.find({}, { projection: { _id: 1 } });
    if (options.limit !== undefined) cursor.limit(options.limit);

    const ids = await cursor.toArray();

    let scanned = 0;
    let updated = 0;

    for (const item of ids) {
      scanned += 1;
      const document = await collection.findOne({ _id: item._id as ObjectId });
      if (!document) continue;

      const sanitized = sanitizeUnknownPlaceholders(document);
      if (JSON.stringify(document) === JSON.stringify(sanitized)) continue;

      updated += 1;
      if (!options.dryRun) {
        await collection.replaceOne({ _id: item._id as ObjectId }, sanitized);
      }
    }

    console.log(JSON.stringify({
      database: database.databaseName,
      collection: "scraped-data",
      mode: options.dryRun ? "dry-run" : "apply",
      scanned,
      wouldUpdate: options.dryRun ? updated : undefined,
      updated: options.dryRun ? undefined : updated,
      limit: options.limit,
    }, null, 2));
  } finally {
    await client.close();
  }
}

run().catch((error: unknown) => {
  console.error("sanitize-scraped-data failed:", error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
