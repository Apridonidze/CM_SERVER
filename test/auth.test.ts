import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import test from "node:test";
import jwt from "jsonwebtoken";
import { ObjectId, type Db } from "mongodb";
import { clearJwksCache, verifyExternalIdentity } from "../src/auth/externalIdentity.js";
import { consumePasswordResetToken, generatePasswordResetToken, requestPasswordReset } from "../src/auth/passwordRecovery.js";
import { USER_PERMISSIONS } from "../src/auth/permissions.js";
import { createSession, hashSessionId, isSessionActive, revokeAllSessions, revokeSession } from "../src/auth/session.js";
import { requirePermission } from "../src/middleware/authorization.js";

const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: "jwk" }), kid: "test-key", alg: "RS256", use: "sig" };

function identityToken(overrides: Record<string, unknown> = {}): string {
  return jwt.sign({ email: "USER@EXAMPLE.COM", email_verified: true, name: "Verified User", ...overrides }, privateKey, {
    algorithm: "RS256", keyid: "test-key", subject: "provider-user-1", issuer: "https://id.example/",
    audience: "sourcematch-api", expiresIn: "5m",
  });
}

function mockJwks(): typeof fetch {
  return (async () => new Response(JSON.stringify({ keys: [jwk] }), {
    status: 200, headers: { "content-type": "application/json" },
  })) as typeof fetch;
}

test.beforeEach(() => {
  process.env.OIDC_ISSUER = "https://id.example/";
  process.env.OIDC_AUDIENCE = "sourcematch-api";
  process.env.OIDC_JWKS_URL = "https://id.example/.well-known/jwks.json";
  process.env.OIDC_ALLOWED_ALGORITHMS = "RS256";
  process.env.OIDC_REQUIRE_VERIFIED_EMAIL = "true";
  clearJwksCache();
});

test("verifies external identity signatures, issuer, audience, and verified email", async () => {
  const identity = await verifyExternalIdentity(identityToken(), mockJwks());
  assert.deepEqual(identity, {
    issuer: "https://id.example/", subject: "provider-user-1", email: "user@example.com", displayName: "Verified User",
  });
  clearJwksCache();
  await assert.rejects(() => verifyExternalIdentity(identityToken({ email_verified: false }), mockJwks()), /not verified/);
});

test("rejects identity tokens for a different audience", async () => {
  process.env.OIDC_AUDIENCE = "another-api";
  await assert.rejects(() => verifyExternalIdentity(identityToken(), mockJwks()), /audience/i);
});

test("session identifiers are stored as deterministic hashes, not bearer identifiers", () => {
  assert.equal(hashSessionId("session-id"), hashSessionId("session-id"));
  assert.notEqual(hashSessionId("session-id"), "session-id");
  assert.notEqual(hashSessionId("session-id"), hashSessionId("another-session"));
});

test("sessions can be revoked individually or for the entire user", async () => {
  const documents: Array<Record<string, unknown>> = [];
  const collection = {
    async insertOne(document: Record<string, unknown>) { documents.push(document); return { acknowledged: true }; },
    async findOne(query: Record<string, unknown>) {
      return documents.find((document) => document.userId === query.userId && document.tokenHash === query.tokenHash &&
        document.revokedAt === undefined && (document.expiresAt as Date) > new Date()) ?? null;
    },
    async updateOne(query: Record<string, unknown>, update: { $set: Record<string, unknown> }) {
      const document = documents.find((item) => item.userId === query.userId && item.tokenHash === query.tokenHash && item.revokedAt === undefined);
      if (document) Object.assign(document, update.$set);
      return { modifiedCount: document ? 1 : 0 };
    },
    async updateMany(query: Record<string, unknown>, update: { $set: Record<string, unknown> }) {
      const matches = documents.filter((item) => item.userId === query.userId && item.revokedAt === undefined);
      matches.forEach((item) => Object.assign(item, update.$set));
      return { modifiedCount: matches.length };
    },
  };
  const database = { collection: () => collection } as unknown as Db;
  const userId = new ObjectId();
  await createSession(database, userId, { issuer: "issuer", subject: "subject" }, "first", new Date(Date.now() + 60_000));
  await createSession(database, userId, { issuer: "issuer", subject: "subject" }, "second", new Date(Date.now() + 60_000));
  assert.equal(await isSessionActive(database, userId, "first"), true);
  assert.equal(await revokeSession(database, userId, "first"), true);
  assert.equal(await isSessionActive(database, userId, "first"), false);
  assert.equal(await revokeAllSessions(database, userId), 1);
  assert.equal(await isSessionActive(database, userId, "second"), false);
  assert.ok(documents.every((document) => document.tokenHash !== "first" && document.tokenHash !== "second"));
});

test("permission middleware allows declared permissions and denies missing ones", () => {
  const middleware = requirePermission("matching:read");
  let nextCalled = false;
  const response = { statusCode: 200, body: undefined as unknown, status(code: number) { this.statusCode = code; return this; }, json(body: unknown) { this.body = body; return this; } };
  middleware({ user: { permissions: [...USER_PERMISSIONS] } } as never, response as never, () => { nextCalled = true; });
  assert.equal(nextCalled, true);

  nextCalled = false;
  middleware({ user: { permissions: [] } } as never, response as never, () => { nextCalled = true; });
  assert.equal(response.statusCode, 403);
  assert.equal(nextCalled, false);
});

test("password recovery generates hashed tokens and consumes them once", async () => {
  const inserted: Array<Record<string, unknown>> = [];
  const users = [{ _id: new ObjectId(), username: "demo", email: "demo@example.com" }];
  const tokenCollection = {
    async deleteMany(query: Record<string, unknown>) {
      const before = inserted.length;
      for (let index = inserted.length - 1; index >= 0; index -= 1) {
        const record = inserted[index];
        if (record.userId?.toString?.() === query.userId?.toString?.() && !record.usedAt) inserted.splice(index, 1);
      }
      return { deletedCount: before - inserted.length };
    },
    async insertOne(document: Record<string, unknown>) {
      inserted.push(document);
      return { acknowledged: true, insertedId: new ObjectId() };
    },
    async findOneAndUpdate(query: Record<string, unknown>, update: { $set: Record<string, unknown> }) {
      const record = inserted.find((item) => item.email === query.email && item.tokenHash === query.tokenHash && !item.usedAt && (item.expiresAt as Date) > new Date());
      if (!record) return null;
      Object.assign(record, update.$set);
      return record;
    },
  };
  const database = {
    collection(name: string) {
      if (name === "users") {
        return { async findOne(query: Record<string, unknown>) { return users.find((user) => user.email === query.email) ?? null; } };
      }
      if (name === "password-reset-tokens") return tokenCollection;
      throw new Error(`Unexpected collection ${name}`);
    },
  } as unknown as Db;

  const resetToken = generatePasswordResetToken();
  assert.equal(resetToken.token.length > 20, true);
  assert.notEqual(resetToken.token, resetToken.tokenHash);
  assert.ok(resetToken.expiresAt > new Date());

  assert.equal(await requestPasswordReset(database, "demo@example.com"), true);
  assert.equal(inserted.length, 1);
  assert.notEqual(String(inserted[0].tokenHash), resetToken.token);

  inserted.push({
    userId: users[0]._id,
    email: users[0].email,
    tokenHash: resetToken.tokenHash,
    createdAt: new Date(),
    expiresAt: new Date(Date.now() + 60_000),
  });

  const consumed = await consumePasswordResetToken(database, resetToken.token, "demo@example.com");
  assert.equal(consumed?.email, "demo@example.com");
  assert.equal(consumed?.userId.toString(), users[0]._id.toString());
  assert.equal(await consumePasswordResetToken(database, resetToken.token, "demo@example.com"), undefined);
});
