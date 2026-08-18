import 'dotenv/config';
import { MongoClient, ObjectId } from 'mongodb';
import { buildRequirementSearchFields, REQUIREMENT_SEARCH_VERSION } from '../src/matching/searchFields.js';
import { processRequirementMatching } from '../src/matching/processRequirement.js';

async function main(): Promise<void> {
  const uri = process.env.MONGO_URI?.trim();
  if (!uri) throw new Error('MONGO_URI is not configured');

  const client = new MongoClient(uri);
  await client.connect();

  try {
    const db = client.db(process.env.MONGO_DB_NAME?.trim() || undefined);
    const user = await db.collection<{ _id: ObjectId; username?: string }>('users').findOne({ username: 'Giorgi Apridonidze' });
    if (!user) throw new Error('User not found');

    const matchingCriteria = {
      categories: ['Haircare', 'Color Cosmetics'],
      formats: ['Shampoo', 'Body Mist', 'Foundation'],
    };

    const now = new Date();
    const inserted = await db.collection('requirements').insertOne({
      userId: user._id,
      productName: 'Demo Broad Haircare and Body Mist Shortlist',
      quantity: 60000,
      unit: 'units',
      description: 'Demo requirement aimed at currently scraped haircare, body mist, and foundation manufacturers.',
      requiredBy: new Date(Date.now() + 42 * 24 * 60 * 60 * 1000),
      matchingCriteria,
      matchingSearch: buildRequirementSearchFields(matchingCriteria),
      matchingSearchVersion: REQUIREMENT_SEARCH_VERSION,
      status: 'open',
      matchingStatus: 'pending',
      matchingQueuedAt: now,
      createdAt: now,
      updatedAt: now,
    });

    const result = await processRequirementMatching(db, inserted.insertedId);
    console.log(JSON.stringify({
      insertedId: inserted.insertedId.toHexString(),
      productName: 'Demo US Haircare and Body Mist Shortlist',
      matchCount: result.matching.matches.length,
      matches: result.matching.matches.map((match) => ({
        companyName: match.companyName,
        fitScore: match.fitScore,
        freshness: match.freshness.status,
      })),
    }, null, 2));
  } finally {
    await client.close();
  }
}

void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
