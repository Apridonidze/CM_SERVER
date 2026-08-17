import assert from "node:assert/strict";
import test from "node:test";
import type { Db } from "mongodb";
import { beginOAuth, completeOAuth, consumeOAuthHandoff, createOAuthHandoff } from "../src/auth/oauth.js";

function memoryDatabase() {
  const collections = new Map<string, Array<Record<string, any>>>();
  const database = {
    collection(name: string) {
      const documents = collections.get(name) ?? [];
      collections.set(name, documents);
      return {
        async insertOne(document: Record<string, any>) { documents.push(document); return { acknowledged: true }; },
        async findOneAndDelete(query: Record<string, any>) {
          const index = documents.findIndex((document) => Object.entries(query).every(([key, value]) =>
            key === "expiresAt" ? document.expiresAt > value.$gt : document[key] === value));
          return index < 0 ? null : documents.splice(index, 1)[0];
        },
      };
    },
  } as unknown as Db;
  return { database, collections };
}

test.beforeEach(() => {
  process.env.OAUTH_BASE_URL = "https://api.example.com";
  process.env.OAUTH_SUCCESS_URL = "https://frontend.example.com/auth/callback";
  process.env.GOOGLE_OAUTH_CLIENT_ID = "google-client";
  process.env.GOOGLE_OAUTH_CLIENT_SECRET = "google-secret";
  process.env.GITHUB_OAUTH_CLIENT_ID = "github-client";
  process.env.GITHUB_OAUTH_CLIENT_SECRET = "github-secret";
});

test("Google OAuth uses state and S256 PKCE then verifies the provider profile", async () => {
  const { database } = memoryDatabase();
  const authorizationUrl = new URL(await beginOAuth("google", database));
  assert.equal(authorizationUrl.origin, "https://accounts.google.com");
  assert.equal(authorizationUrl.searchParams.get("code_challenge_method"), "S256");
  assert.ok(authorizationUrl.searchParams.get("state"));
  assert.ok(authorizationUrl.searchParams.get("code_challenge"));

  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = String(input);
    if (url.includes("oauth2.googleapis.com/token")) return Response.json({ access_token: "google-access" });
    if (url.includes("openidconnect.googleapis.com")) return Response.json({
      sub: "google-123", email: "USER@EXAMPLE.COM", email_verified: true, name: "Google User",
    });
    throw new Error(`Unexpected URL ${url}`);
  }) as typeof fetch;
  try {
    const identity = await completeOAuth("google", authorizationUrl.searchParams.get("state")!, "auth-code", database);
    assert.deepEqual(identity, {
      issuer: "https://accounts.google.com", subject: "google-123", email: "user@example.com", displayName: "Google User",
    });
    await assert.rejects(
      () => completeOAuth("google", authorizationUrl.searchParams.get("state")!, "replay", database), /already used/,
    );
  } finally { globalThis.fetch = originalFetch; }
});

test("GitHub OAuth uses durable user ID and requires a verified email", async () => {
  const { database } = memoryDatabase();
  const authorizationUrl = new URL(await beginOAuth("github", database));
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = String(input);
    if (url.includes("login/oauth/access_token")) return Response.json({ access_token: "github-access" });
    if (url.endsWith("/user/emails")) return Response.json([{ email: "verified@example.com", primary: true, verified: true }]);
    if (url.endsWith("/user")) return Response.json({ id: 98765, login: "mutable-login", name: "GitHub User", email: null });
    throw new Error(`Unexpected URL ${url}`);
  }) as typeof fetch;
  try {
    const identity = await completeOAuth("github", authorizationUrl.searchParams.get("state")!, "auth-code", database);
    assert.equal(identity.subject, "98765");
    assert.equal(identity.email, "verified@example.com");
  } finally { globalThis.fetch = originalFetch; }
});

test("OAuth handoff codes are single-use", async () => {
  const { database } = memoryDatabase();
  const code = await createOAuthHandoff(database, { token: "internal-session" });
  assert.deepEqual(await consumeOAuthHandoff(database, code), { token: "internal-session" });
  assert.equal(await consumeOAuthHandoff(database, code), undefined);
});
