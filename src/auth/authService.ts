import jwt from "jsonwebtoken";
import { ObjectId, type Db } from "mongodb";
import type { ExternalIdentity } from "./externalIdentity.js";
import { USER_PERMISSIONS, USER_ROLE } from "./permissions.js";
import { createSession, newSessionId } from "./session.js";
import { getDatabase } from "../config/mongodb.js";

export interface UserDocument {
  _id: ObjectId; username: string; usernameKey: string; loginUsernameKey?: string; email?: string;
  passwordHash?: string; identityIssuer: string; identitySubject: string; role: typeof USER_ROLE;
  failedLoginCount?: number; lockedUntil?: Date; createdAt: Date; updatedAt: Date;
}
const SESSION_DURATION_MS = 60 * 60_000;

export function jwtSecret(): string {
  const secret = process.env.JWT_SECRET;
  if (!secret) throw new Error("JWT_SECRET is not configured");
  if (process.env.NODE_ENV === "production" && secret.length < 32) throw new Error("JWT_SECRET must be at least 32 characters in production");
  return secret;
}

export async function findOrCreateExternalUser(identity: ExternalIdentity, providedDatabase?: Db): Promise<UserDocument> {
  const database = providedDatabase ?? await getDatabase();
  const now = new Date();
  const username = identity.displayName.slice(0, 100);
  const saved = await database.collection<UserDocument>("users").findOneAndUpdate(
    { identityIssuer: identity.issuer, identitySubject: identity.subject },
    {
      $set: { username, usernameKey: `${identity.issuer}:${identity.subject}`.toLocaleLowerCase("en-US"), role: USER_ROLE,
        updatedAt: now, ...(identity.email ? { email: identity.email } : {}) },
      $setOnInsert: { identityIssuer: identity.issuer, identitySubject: identity.subject, createdAt: now },
    }, { upsert: true, returnDocument: "after" },
  );
  if (!saved) throw new Error("Unable to save authenticated user");
  return saved;
}

export async function issueSession(user: UserDocument, identity: { issuer: string; subject: string }, providedDatabase?: Db) {
  const database = providedDatabase ?? await getDatabase();
  const sessionId = newSessionId();
  const expiresAt = new Date(Date.now() + SESSION_DURATION_MS);
  await createSession(database, user._id, identity, sessionId, expiresAt);
  const publicUser = { id: user._id.toHexString(), username: user.username, role: USER_ROLE,
    permissions: [...USER_PERMISSIONS], ...(user.email ? { email: user.email } : {}) };
  const token = jwt.sign({ username: user.username, role: USER_ROLE, permissions: USER_PERMISSIONS }, jwtSecret(), {
    algorithm: "HS256", subject: publicUser.id, jwtid: sessionId, expiresIn: "1h",
    issuer: process.env.JWT_ISSUER?.trim() || "sourcematch-api",
    audience: process.env.JWT_AUDIENCE?.trim() || "sourcematch-client",
  });
  return { token, user: publicUser, expiresAt };
}
