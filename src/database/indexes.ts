import type { Db } from "mongodb";

const indexPromises = new WeakMap<Db, Promise<void>>();

export function ensureDatabaseIndexes(database: Db): Promise<void> {
  let pending = indexPromises.get(database);
  if (pending) return pending;

  pending = Promise.all([
    database.collection("users").createIndex({ usernameKey: 1 }, { unique: true }),
    database.collection("users").createIndex({ loginUsernameKey: 1 }, { unique: true, sparse: true }),
    database.collection("users").createIndex({ identityIssuer: 1, identitySubject: 1 }, { unique: true, sparse: true }),
    database.collection("auth-sessions").createIndex({ tokenHash: 1 }, { unique: true }),
    database.collection("auth-sessions").createIndex({ userId: 1, revokedAt: 1 }),
    database.collection("auth-sessions").createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    database.collection("oauth-states").createIndex({ stateHash: 1 }, { unique: true }),
    database.collection("oauth-states").createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    database.collection("oauth-handoffs").createIndex({ codeHash: 1 }, { unique: true }),
    database.collection("oauth-handoffs").createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    database.collection("password-reset-tokens").createIndex({ tokenHash: 1 }, { unique: true }),
    database.collection("password-reset-tokens").createIndex({ email: 1, expiresAt: 1 }),
    database.collection("password-reset-tokens").createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    database.collection("notifications").createIndex({ userId: 1, readAt: 1, createdAt: -1 }),
    database.collection("notifications").createIndex(
      { userId: 1, requirementId: 1, manufacturerId: 1 }, { unique: true },
    ),
    database.collection("requirements").createIndex({ userId: 1, _id: -1 }),
    database.collection("requirements").createIndex({ status: 1, lastMatchedAt: 1 }),
    database.collection("requirements").createIndex({ status: 1, "matchingSearch.geography": 1 }),
    database.collection("requirements").createIndex({ status: 1, "matchingSearch.categories": 1 }),
    database.collection("requirements").createIndex({ status: 1, "matchingSearch.moqBands": 1 }),
    database.collection("requirements").createIndex({ status: 1, "matchingSearch.otcRequired": 1 }),
    database.collection("matching").createIndex({ userId: 1, _id: -1 }),
    database.collection("matching").createIndex({ requirementId: 1 }, { unique: true }),
    database.collection("urls").createIndex({ failed: 1, retryAt: 1, processing: 1, processingAt: 1 }),
    database.collection("urls").createIndex({ urlKey: 1 }, { unique: true, sparse: true }),
    database.collection("scrape-errors").createIndex({ sourceUrl: 1, status: 1, lastFailedAt: -1 }),
    database.collection("scraped-data").createIndex({ sourceUrl: 1 }),
    database.collection("scraped-data").createIndex({ "search.geography": 1 }),
    database.collection("scraped-data").createIndex({ "search.productTerms": 1 }),
    database.collection("scraped-data").createIndex({ "search.categories": 1 }),
    database.collection("scraped-data").createIndex({ "search.moqBands": 1 }),
    database.collection("scraped-data").createIndex({ "search.otcCapable": 1 }),
  ]).then(() => undefined).catch((error: unknown) => {
    indexPromises.delete(database);
    throw error;
  });
  indexPromises.set(database, pending);
  return pending;
}
