import "dotenv/config";
import { MongoClient } from "mongodb";
import { readFileSync } from "fs";
import { resolve } from "path";

interface ManufacturerUrlEntry {
  manufacturer: string;
  url: string;
}

async function insertManufacturerUrls(entries: ManufacturerUrlEntry[]): Promise<void> {
  const uri = process.env.MONGO_URI?.trim();
  if (!uri) throw new Error("MONGO_URI is not configured");

  const client = new MongoClient(uri);
  try {
    await client.connect();
    const db = client.db(process.env.MONGO_DB_NAME?.trim() || undefined);
    const collection = db.collection<{
      url: string;
      urlKey: string;
      manufacturer: string;
    }>("urls");

    const docs = entries.map(({ manufacturer, url }) => {
      const normalized = new URL(url);
      const urlStr = normalized.toString().replace(/\/$/, "");
      return {
        manufacturer,
        url: urlStr,
        urlKey: urlStr.toLowerCase(),
      };
    });

    let upsertedCount = 0;
    for (const doc of docs) {
      const result = await collection.updateOne(
        { urlKey: doc.urlKey },
        { $setOnInsert: { url: doc.url, urlKey: doc.urlKey, manufacturer: doc.manufacturer } },
        { upsert: true },
      );
      if (result.upsertedCount > 0) upsertedCount += 1;
    }

    console.log(`✓ Inserted ${upsertedCount} new URLs into ${db.databaseName}.urls`);
    console.log(`✓ Total entries processed: ${docs.length}`);
  } finally {
    await client.close();
  }
}

// Support loading from JSON file or direct data
const filePath = process.argv[2];
if (filePath) {
  const data = JSON.parse(readFileSync(resolve(filePath), "utf-8"));
  const entries: ManufacturerUrlEntry[] = Array.isArray(data) ? data : data.entries || data.data || [];
  await insertManufacturerUrls(entries);
} else {
  // Direct inline usage example
  const sampleEntries: ManufacturerUrlEntry[] = [
    { manufacturer: "Cosmax", url: "https://cosmax.com" },
    { manufacturer: "Pure Source, LLC", url: "https://thepuresource.com" },
  ];
  console.log("Usage: tsx scripts/insert-manufacturer-urls.ts <path-to-json-file>");
  console.log("JSON file should contain array or { entries: [...] } format");
  console.log("\nExample data:", JSON.stringify(sampleEntries, null, 2));
}
