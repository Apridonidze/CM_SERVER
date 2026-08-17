import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import test from "node:test";
import jwt from "jsonwebtoken";

if (process.env.INTEGRATION_TEST !== "true") {
  throw new Error("Integration tests require INTEGRATION_TEST=true");
}
const databaseName = process.env.MONGO_DB_NAME?.trim() ?? "";
if (!databaseName.toLowerCase().includes("test")) {
  throw new Error("Integration tests refuse to run unless MONGO_DB_NAME contains 'test'");
}
if (Number(process.env.REDIS_DB) !== 15) {
  throw new Error("Integration tests require the isolated Redis database 15");
}

process.env.JWT_SECRET = "integration-test-secret-that-is-long-enough";
process.env.JWT_ISSUER = "sourcematch-integration";
process.env.JWT_AUDIENCE = "sourcematch-integration-client";
process.env.SERVE_UI = "false";

let server: Server | undefined;
let baseUrl: string;
let modules: Awaited<ReturnType<typeof loadModules>>;

async function loadModules() {
  const [{ default: app }, mongodb, redis, queues, database] = await Promise.all([
    import("../../src/app.js"),
    import("../../src/config/mongodb.js"),
    import("../../src/config/redis.js"),
    import("../../src/queues/matching.queue.js"),
    import("../../src/database/initialize.js"),
  ]);
  return { app, mongodb, redis, queues, database };
}

async function request(path: string, options: RequestInit = {}) {
  const response = await fetch(`${baseUrl}${path}`, options);
  const body = response.status === 204 ? undefined : await response.json();
  return { response, body: body as Record<string, any> | undefined };
}

async function signup(username: string) {
  const result = await request("/auth/signup", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ username, password: "integration-test-password" }),
  });
  assert.equal(result.response.status, 201);
  return result.body!;
}

test.before(async () => {
  modules = await loadModules();
  const database = await modules.mongodb.getDatabase();
  await database.dropDatabase();
  const redis = modules.redis.getRedisClient();
  await redis.flushdb();
  await modules.database.initializeDatabase();
  const activeServer = createServer(modules.app);
  server = activeServer;
  await new Promise<void>((resolve) => activeServer.listen(0, "127.0.0.1", resolve));
  const address = activeServer.address();
  if (!address || typeof address === "string") throw new Error("Integration server did not bind to TCP");
  baseUrl = `http://127.0.0.1:${address.port}`;
});

test.after(async () => {
  if (!modules) return;
  if (server) await new Promise<void>((resolve, reject) => server!.close((error) => error ? reject(error) : resolve()));
  await modules.queues.requirementMatchingQueue.obliterate({ force: true });
  await modules.queues.requirementMatchingQueue.close();
  await modules.redis.getRedisClient().flushdb();
  await modules.redis.closeRedisClient();
  const database = await modules.mongodb.getDatabase();
  await database.dropDatabase();
  await modules.mongodb.disconnectMongoDB();
});

test("authenticated requirement flow is tenant-isolated and enqueues matching", async () => {
  const alice = await signup("integration-alice");
  assert.equal(alice.user.role, "user");
  assert.ok(alice.user.permissions.includes("requirements:write"));

  const created = await request("/requirements", {
    method: "POST",
    headers: { authorization: `Bearer ${alice.token}`, "content-type": "application/json" },
    body: JSON.stringify({ productName: "Face cream", quantity: 1_000, matchingCriteria: { formats: ["cream"] } }),
  });
  assert.equal(created.response.status, 202);
  assert.equal(created.body?.requirement.userId, alice.user.id);

  const aliceRequirements = await request("/requirements", { headers: { authorization: `Bearer ${alice.token}` } });
  assert.equal(aliceRequirements.response.status, 200);
  assert.equal(aliceRequirements.body?.requirements.length, 1);

  const bob = await signup("integration-bob");
  const bobRequirements = await request("/requirements", { headers: { authorization: `Bearer ${bob.token}` } });
  assert.equal(bobRequirements.response.status, 200);
  assert.equal(bobRequirements.body?.requirements.length, 0);

  const job = await modules.queues.requirementMatchingQueue.getJob(created.body?.requirement.id);
  assert.equal(job?.data.requirementId, created.body?.requirement.id);
});

test("permissions are enforced and revoked sessions immediately stop working", async () => {
  await signup("integration-revocation");
  const login = await request("/auth/login", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ username: "integration-revocation", password: "integration-test-password" }),
  });
  assert.equal(login.response.status, 200);
  const session = login.body!;
  const decoded = jwt.decode(session.token) as jwt.JwtPayload;
  const restrictedToken = jwt.sign({ username: session.user.username, role: "user", permissions: [] }, process.env.JWT_SECRET!, {
    algorithm: "HS256", subject: session.user.id, jwtid: decoded.jti, expiresIn: "1h",
    issuer: process.env.JWT_ISSUER, audience: process.env.JWT_AUDIENCE,
  });
  const forbidden = await request("/matching", { headers: { authorization: `Bearer ${restrictedToken}` } });
  assert.equal(forbidden.response.status, 403);

  const logout = await request("/auth/logout", { method: "POST", headers: { authorization: `Bearer ${session.token}` } });
  assert.equal(logout.response.status, 204);
  const revoked = await request("/requirements", { headers: { authorization: `Bearer ${session.token}` } });
  assert.equal(revoked.response.status, 401);
});
