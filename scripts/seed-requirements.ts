import "dotenv/config";
import { MongoClient, ObjectId } from "mongodb";
import { buildRequirementSearchFields, REQUIREMENT_SEARCH_VERSION } from "../src/matching/searchFields.js";

interface SeedRequirement {
  productName: string;
  quantity: number;
  unit: string;
  requiredByOffsetDays: number;
  description: string;
  matchingCriteria: {
    geography?: string[];
    categories?: string[];
    otcRequired?: boolean;
    moqBands?: string[];
    certifications?: string[];
    formats?: string[];
    requiredAnnualCapacity?: number;
  };
}

const SEED_REQUIREMENTS: SeedRequirement[] = [
  {
    productName: "Mineral SPF 50 Face Lotion",
    quantity: 120000,
    unit: "units",
    requiredByOffsetDays: 75,
    description: "Fragrance-free zinc oxide sunscreen in airless pump.",
    matchingCriteria: {
      geography: ["United States", "Canada"],
      categories: ["Suncare", "Skincare"],
      otcRequired: true,
      certifications: ["FDA Registered", "GMP"],
      formats: ["Mineral SPF", "Cream"],
      requiredAnnualCapacity: 500000,
    },
  },
  {
    productName: "Hydrating Hyaluronic Acid Serum",
    quantity: 80000,
    unit: "bottles",
    requiredByOffsetDays: 60,
    description: "Clear lightweight serum with recyclable glass dropper packaging.",
    matchingCriteria: {
      geography: ["United States", "European Union"],
      categories: ["Skincare"],
      certifications: ["ISO 22716", "Leaping Bunny"],
      formats: ["Serum"],
      moqBands: ["standard"],
      requiredAnnualCapacity: 250000,
    },
  },
  {
    productName: "Sulfate-Free Repair Shampoo",
    quantity: 150000,
    unit: "bottles",
    requiredByOffsetDays: 90,
    description: "Color-safe shampoo, clean fragrance, PET bottle.",
    matchingCriteria: {
      geography: ["United States", "Mexico"],
      categories: ["Haircare"],
      certifications: ["GMP"],
      formats: ["Shampoo"],
      moqBands: ["standard", "high"],
      requiredAnnualCapacity: 1000000,
    },
  },
  {
    productName: "Ceramide Barrier Body Lotion",
    quantity: 65000,
    unit: "units",
    requiredByOffsetDays: 55,
    description: "Sensitive skin body lotion with pump bottle and matte finish.",
    matchingCriteria: {
      geography: ["United Kingdom", "European Union"],
      categories: ["Body Care"],
      certifications: ["ISO 9001", "Certified Vegan"],
      formats: ["Body Lotion"],
      moqBands: ["low", "standard"],
    },
  },
  {
    productName: "Tinted Lip Oil",
    quantity: 50000,
    unit: "units",
    requiredByOffsetDays: 45,
    description: "Hydrating glossy lip oil with 6 shades.",
    matchingCriteria: {
      geography: ["United States", "South Korea"],
      categories: ["Color Cosmetics", "Lip Care"],
      certifications: ["MoCRA Compliant"],
      formats: ["Lip Oil"],
      moqBands: ["low"],
    },
  },
  {
    productName: "Foaming Facial Cleanser",
    quantity: 110000,
    unit: "units",
    requiredByOffsetDays: 70,
    description: "Gentle foaming cleanser, fragrance-free, pH balanced.",
    matchingCriteria: {
      geography: ["United States", "Canada"],
      categories: ["Skincare"],
      certifications: ["GMP", "ISO 22716"],
      formats: ["Cleanser"],
      requiredAnnualCapacity: 500000,
    },
  },
  {
    productName: "Botanical Hair Mask",
    quantity: 42000,
    unit: "jars",
    requiredByOffsetDays: 95,
    description: "Nourishing mask with shea and argan for weekly treatment.",
    matchingCriteria: {
      geography: ["United States", "Italy"],
      categories: ["Haircare"],
      certifications: ["USDA Organic", "COSMOS"],
      formats: ["Hair Mask"],
      moqBands: ["low", "standard"],
    },
  },
  {
    productName: "Overnight Recovery Face Cream",
    quantity: 90000,
    unit: "units",
    requiredByOffsetDays: 85,
    description: "Night cream with niacinamide and ceramides in jar packaging.",
    matchingCriteria: {
      geography: ["United States", "France"],
      categories: ["Skincare"],
      certifications: ["ISO 22716", "Ecocert"],
      formats: ["Cream"],
      requiredAnnualCapacity: 250000,
    },
  },
  {
    productName: "Body Mist - Citrus Blend",
    quantity: 70000,
    unit: "bottles",
    requiredByOffsetDays: 50,
    description: "Alcohol-based body mist with recyclable atomizer.",
    matchingCriteria: {
      geography: ["United States", "Germany"],
      categories: ["Fragrance", "Body Care"],
      certifications: ["GMP"],
      formats: ["Body Mist"],
      moqBands: ["standard"],
    },
  },
  {
    productName: "OTC Acne Spot Gel",
    quantity: 130000,
    unit: "units",
    requiredByOffsetDays: 100,
    description: "2% salicylic acid OTC treatment gel in tube packaging.",
    matchingCriteria: {
      geography: ["United States"],
      categories: ["Skincare"],
      otcRequired: true,
      certifications: ["FDA Registered", "GMP"],
      formats: ["Serum", "Cream"],
      moqBands: ["high"],
      requiredAnnualCapacity: 1000000,
    },
  },
];

function getArg(name: string): string | undefined {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

function hasFlag(flag: string): boolean {
  return process.argv.includes(flag);
}

function futureDate(days: number): Date {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + days);
  date.setUTCHours(0, 0, 0, 0);
  return date;
}

async function main() {
  const uri = process.env.MONGO_URI?.trim();
  if (!uri) throw new Error("MONGO_URI is not configured");

  const userIdArg = getArg("--userId");
  const usernameArg = getArg("--username");
  const resetForUser = hasFlag("--reset-user");

  const client = new MongoClient(uri);
  await client.connect();

  try {
    const db = client.db(process.env.MONGO_DB_NAME?.trim() || undefined);
    const users = db.collection<{ _id: ObjectId; username?: string }>("users");

    let targetUser: { _id: ObjectId; username?: string } | null = null;
    if (userIdArg) {
      targetUser = await users.findOne({ _id: new ObjectId(userIdArg) });
    } else if (usernameArg) {
      targetUser = await users.findOne({ username: usernameArg });
    } else {
      targetUser = await users.findOne({}, { sort: { _id: 1 } });
    }

    if (!targetUser) throw new Error("No target user found. Pass --userId <id> or --username <name>");

    const userId = targetUser._id;
    const username = targetUser.username || "unknown";

    console.log(`Using user: ${username} (${userId.toHexString()})`);

    if (resetForUser) {
      const requirementsCollection = db.collection("requirements");
      const existingRequirementIds = (await requirementsCollection
        .find({ userId }, { projection: { _id: 1 } })
        .toArray())
        .map((item) => item._id);

      const requirementFilter = existingRequirementIds.length > 0
        ? { requirementId: { $in: existingRequirementIds } }
        : { requirementId: { $exists: false } };

      const [requirementsDeleted, matchingDeleted, notificationsDeleted] = await Promise.all([
        requirementsCollection.deleteMany({ userId }),
        db.collection("matching").deleteMany({ userId }),
        db.collection("notifications").deleteMany({ userId, ...requirementFilter }),
      ]);

      console.log(`Reset for user -> requirements: ${requirementsDeleted.deletedCount}, matching: ${matchingDeleted.deletedCount}, notifications: ${notificationsDeleted.deletedCount}`);
    }

    const now = new Date();
    const docs = SEED_REQUIREMENTS.map((seed) => {
      const requiredBy = futureDate(seed.requiredByOffsetDays);
      return {
        userId,
        productName: seed.productName,
        quantity: seed.quantity,
        unit: seed.unit,
        description: seed.description,
        requiredBy,
        matchingCriteria: seed.matchingCriteria,
        matchingSearch: buildRequirementSearchFields(seed.matchingCriteria),
        matchingSearchVersion: REQUIREMENT_SEARCH_VERSION,
        status: "open" as const,
        matchingStatus: "pending" as const,
        matchingQueuedAt: now,
        createdAt: now,
        updatedAt: now,
      };
    });

    const result = await db.collection("requirements").insertMany(docs);
    console.log(`Inserted ${result.insertedCount} requirement records.`);
    console.log("Inserted IDs:", Object.values(result.insertedIds).map((id) => id.toHexString()));
  } finally {
    await client.close();
  }
}

void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
