import { createHash, randomBytes } from "node:crypto";
import type { Db } from "mongodb";
import type { ExternalIdentity } from "./externalIdentity.js";

export type OAuthProvider = "google" | "github";
interface OAuthStateDocument {
  stateHash: string; provider: OAuthProvider; codeVerifier: string; redirectUri: string; createdAt: Date; expiresAt: Date;
}
interface OAuthHandoffDocument {
  codeHash: string; result: Record<string, unknown>; createdAt: Date; expiresAt: Date;
}
const STATE_DURATION_MS = 10 * 60_000;
const HANDOFF_DURATION_MS = 2 * 60_000;
const hash = (value: string) => createHash("sha256").update(value, "utf8").digest("base64url");
const randomToken = (bytes = 32) => randomBytes(bytes).toString("base64url");

function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is not configured`);
  return value;
}
function providerConfig(provider: OAuthProvider) {
  const prefix = provider.toUpperCase();
  const baseUrl = required("OAUTH_BASE_URL").replace(/\/$/, "");
  return {
    clientId: required(`${prefix}_OAUTH_CLIENT_ID`),
    clientSecret: required(`${prefix}_OAUTH_CLIENT_SECRET`),
    redirectUri: `${baseUrl}/auth/oauth/${provider}/callback`,
  };
}
export function isOAuthProvider(value: string): value is OAuthProvider {
  return value === "google" || value === "github";
}
export async function beginOAuth(provider: OAuthProvider, database: Db): Promise<string> {
  const config = providerConfig(provider);
  const state = randomToken();
  const codeVerifier = randomToken(48);
  const codeChallenge = hash(codeVerifier);
  const now = new Date();
  await database.collection<OAuthStateDocument>("oauth-states").insertOne({
    stateHash: hash(state), provider, codeVerifier, redirectUri: config.redirectUri,
    createdAt: now, expiresAt: new Date(now.getTime() + STATE_DURATION_MS),
  });
  const url = new URL(provider === "google"
    ? "https://accounts.google.com/o/oauth2/v2/auth"
    : "https://github.com/login/oauth/authorize");
  url.searchParams.set("client_id", config.clientId);
  url.searchParams.set("redirect_uri", config.redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("state", state);
  url.searchParams.set("code_challenge", codeChallenge);
  url.searchParams.set("code_challenge_method", "S256");
  url.searchParams.set("scope", provider === "google" ? "openid email profile" : "read:user user:email");
  if (provider === "google") url.searchParams.set("prompt", "select_account");
  return url.toString();
}

async function fetchJson(url: string, options: RequestInit): Promise<Record<string, any>> {
  const response = await fetch(url, { ...options, signal: AbortSignal.timeout(8_000) });
  const body = await response.json().catch(() => ({})) as Record<string, any>;
  if (!response.ok) throw new Error(`OAuth provider returned HTTP ${response.status}`);
  return body;
}
async function googleIdentity(code: string, state: OAuthStateDocument): Promise<ExternalIdentity> {
  const config = providerConfig("google");
  const token = await fetchJson("https://oauth2.googleapis.com/token", {
    method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: config.clientId, client_secret: config.clientSecret, code,
      code_verifier: state.codeVerifier, grant_type: "authorization_code", redirect_uri: state.redirectUri }),
  });
  if (typeof token.access_token !== "string") throw new Error("Google did not return an access token");
  const profile = await fetchJson("https://openidconnect.googleapis.com/v1/userinfo", {
    headers: { authorization: `Bearer ${token.access_token}` },
  });
  if (typeof profile.sub !== "string" || typeof profile.email !== "string" || profile.email_verified !== true) {
    throw new Error("Google identity is incomplete or unverified");
  }
  return { issuer: "https://accounts.google.com", subject: profile.sub, email: profile.email.toLowerCase(),
    displayName: typeof profile.name === "string" && profile.name.trim() ? profile.name.trim() : profile.email };
}
async function githubIdentity(code: string, state: OAuthStateDocument): Promise<ExternalIdentity> {
  const config = providerConfig("github");
  const token = await fetchJson("https://github.com/login/oauth/access_token", {
    method: "POST", headers: { accept: "application/json", "content-type": "application/json" },
    body: JSON.stringify({ client_id: config.clientId, client_secret: config.clientSecret, code,
      code_verifier: state.codeVerifier, redirect_uri: state.redirectUri }),
  });
  if (typeof token.access_token !== "string") throw new Error("GitHub did not return an access token");
  const headers = { accept: "application/vnd.github+json", authorization: `Bearer ${token.access_token}`,
    "user-agent": "SourceMatch" };
  const profile = await fetchJson("https://api.github.com/user", { headers });
  if (!(typeof profile.id === "number" || typeof profile.id === "string") || typeof profile.login !== "string") {
    throw new Error("GitHub identity is incomplete");
  }
  let email = typeof profile.email === "string" ? profile.email : undefined;
  if (!email) {
    const emails = await fetchJson("https://api.github.com/user/emails", { headers }) as unknown;
    if (Array.isArray(emails)) {
      const selected = emails.find((item) => item?.primary === true && item?.verified === true) ??
        emails.find((item) => item?.verified === true);
      if (typeof selected?.email === "string") email = selected.email;
    }
  }
  if (!email) throw new Error("GitHub account has no verified email available");
  return { issuer: "https://github.com", subject: String(profile.id), email: email.toLowerCase(),
    displayName: typeof profile.name === "string" && profile.name.trim() ? profile.name.trim() : profile.login };
}

export async function completeOAuth(provider: OAuthProvider, stateValue: string, code: string, database: Db): Promise<ExternalIdentity> {
  const state = await database.collection<OAuthStateDocument>("oauth-states").findOneAndDelete({
    stateHash: hash(stateValue), provider, expiresAt: { $gt: new Date() },
  });
  if (!state) throw new Error("OAuth state is invalid, expired, or already used");
  return provider === "google" ? googleIdentity(code, state) : githubIdentity(code, state);
}

export async function createOAuthHandoff(database: Db, result: Record<string, unknown>): Promise<string> {
  const code = randomToken();
  const now = new Date();
  await database.collection<OAuthHandoffDocument>("oauth-handoffs").insertOne({
    codeHash: hash(code), result, createdAt: now, expiresAt: new Date(now.getTime() + HANDOFF_DURATION_MS),
  });
  return code;
}
export async function consumeOAuthHandoff(database: Db, code: string): Promise<Record<string, unknown> | undefined> {
  const handoff = await database.collection<OAuthHandoffDocument>("oauth-handoffs").findOneAndDelete({
    codeHash: hash(code), expiresAt: { $gt: new Date() },
  });
  return handoff?.result;
}
export function oauthSuccessUrl(parameters: Record<string, string>): string {
  const url = new URL(required("OAUTH_SUCCESS_URL"));
  if (process.env.NODE_ENV === "production" && url.protocol !== "https:") throw new Error("OAUTH_SUCCESS_URL must use HTTPS in production");
  Object.entries(parameters).forEach(([key, value]) => url.searchParams.set(key, value));
  return url.toString();
}
