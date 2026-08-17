import { createHash, randomUUID } from "node:crypto";
import type { Db, ObjectId } from "mongodb";
import { USER_PERMISSIONS, USER_ROLE, type Permission, type UserRole } from "./permissions.js";

export interface SessionDocument {
  _id?: ObjectId; userId: ObjectId; tokenHash: string; role: UserRole; permissions: Permission[];
  identityIssuer: string; identitySubject: string; createdAt: Date; expiresAt: Date; revokedAt?: Date;
}
export const hashSessionId = (sessionId: string): string =>
  createHash("sha256").update(sessionId, "utf8").digest("hex");
export const newSessionId = (): string => randomUUID();
export async function createSession(database: Db, userId: ObjectId, identity: { issuer: string; subject: string }, sessionId: string, expiresAt: Date): Promise<void> {
  await database.collection<SessionDocument>("auth-sessions").insertOne({
    userId, tokenHash: hashSessionId(sessionId), role: USER_ROLE, permissions: [...USER_PERMISSIONS],
    identityIssuer: identity.issuer, identitySubject: identity.subject, createdAt: new Date(), expiresAt,
  });
}
export async function isSessionActive(database: Db, userId: ObjectId, sessionId: string): Promise<boolean> {
  return await database.collection<SessionDocument>("auth-sessions").findOne({
    userId, tokenHash: hashSessionId(sessionId), revokedAt: { $exists: false }, expiresAt: { $gt: new Date() },
  }) !== null;
}
export async function revokeSession(database: Db, userId: ObjectId, sessionId: string): Promise<boolean> {
  const result = await database.collection<SessionDocument>("auth-sessions").updateOne(
    { userId, tokenHash: hashSessionId(sessionId), revokedAt: { $exists: false } }, { $set: { revokedAt: new Date() } },
  );
  return result.modifiedCount > 0;
}
export async function revokeAllSessions(database: Db, userId: ObjectId): Promise<number> {
  const result = await database.collection<SessionDocument>("auth-sessions").updateMany(
    { userId, revokedAt: { $exists: false } }, { $set: { revokedAt: new Date() } },
  );
  return result.modifiedCount;
}
