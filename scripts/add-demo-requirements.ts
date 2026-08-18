import "dotenv/config";
import { MongoClient, ObjectId } from "mongodb";
import { buildRequirementSearchFields, REQUIREMENT_SEARCH_VERSION } from "../src/matching/searchFields.js";

interface DemoRequirement {
  productName: string;
  quantity: number;
  unit: string;
  description: string;
  requiredByOffsetDays: number;
  matchingCriteria: {
    categories?: string[];
    geography?: string[];
    certifications?: string[];
    formats?: string[];
    moqBands?: string[];
    otcRequired?: boolean;
    requiredAnnualCapacity?: number;
  };
}

const DEMO_REQUIREMENTS: DemoRequirement[] = [
  {
    productName: "General skincare manufacturer shortlist",
    quantity: 50000,
    unit: "units",
    description: "Broad shortlist for private label skincare manufacturers.",
    requiredByOffsetDays: 45,
    matchingCriteria: { categories: ["Skincare"] },
  },
  {
    productName: "General haircare manufacturer shortlist",
    quantity: 45000,
    unit: "units",
    description: "Broad shortlist for private label haircare manufacturers.",
    requiredByOffsetDays: 55,
    matchingCriteria: { categories: ["Haircare"] },
  },
  {
    productName: "General color cosmetics manufacturer shortlist",
    quantity: 30000,
    unit: "units",
    description: "Broad shortlist for private label color cosmetics manufacturers.",
    requiredByOffsetDays: 65,
    matchingCriteria: { categories: ["Color Cosmetics"] },
  },
];

function getArg(name: string): string | undefined {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

function addDays(offset: number): Date {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + offset);
  date.setUTCHours(0, 0, 0, 0);
  return date;
}

async function main(): Promise<void> {
  const uri = process.env.MONGO_URI?.trim();
  if (!uri) throw new Error("MONGO_URI is not configured");

  const username = getArg("--username") || "Giorgi Apridonidze";

  const client = new MongoClient(uri);
  await client.connect();

  try {
    const db = client.db(process.env.MONGO_DB_NAME?.trim() || undefined);
    const users = db.collection<{ _id: ObjectId; username?: string }>("users");
    const user = await users.findOne({ username });

    if (!user) throw new Error(`User not found: ${username}`);

    const now = new Date();
    const docs = DEMO_REQUIREMENTS.map((item) => ({
      userId: user._id,
      productName: item.productName,
      quantity: item.quantity,
      unit: item.unit,
      description: item.description,
      requiredBy: addDays(item.requiredByOffsetDays),
      matchingCriteria: item.matchingCriteria,
      matchingSearch: buildRequirementSearchFields(item.matchingCriteria),
      matchingSearchVersion: REQUIREMENT_SEARCH_VERSION,
      status: "open" as const,
      matchingStatus: "pending" as const,
      matchingQueuedAt: now,
      createdAt: now,
      updatedAt: now,
    }));

    const result = await db.collection("requirements").insertMany(docs);
    console.log(`Inserted ${result.insertedCount} demo requirements for ${username}`);
    console.log("Inserted IDs:", Object.values(result.insertedIds).map((id) => id.toHexString()));
  } finally {
    await client.close();
  }
}

void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
