import { Router } from "express";
import jwt from "jsonwebtoken";
import { ObjectId } from "mongodb";
import { verifyExternalIdentity, type ExternalIdentity } from "../auth/externalIdentity.js";
import { USER_PERMISSIONS, USER_ROLE } from "../auth/permissions.js";
import { createSession, newSessionId, revokeAllSessions, revokeSession } from "../auth/session.js";
import { getDatabase } from "../config/mongodb.js";
import validateJwt from "../middleware/auth.js";
import { rateLimit } from "../middleware/rateLimit.js";

interface UserDocument {
  _id: ObjectId; username: string; usernameKey: string; email?: string;
  identityIssuer: string; identitySubject: string; role: typeof USER_ROLE; createdAt: Date; updatedAt: Date;
}
const authRouter = Router();
const SESSION_DURATION_MS = 60 * 60_000;

function jwtSecret(): string {
  const secret = process.env.JWT_SECRET;
  if (!secret) throw new Error("JWT_SECRET is not configured");
  if (process.env.NODE_ENV === "production" && secret.length < 32) throw new Error("JWT_SECRET must be at least 32 characters in production");
  return secret;
}
async function saveIdentity(identity: ExternalIdentity): Promise<UserDocument> {
  const database = await getDatabase();
  const now = new Date();
  const username = identity.displayName.slice(0, 100);
  const saved = await database.collection<UserDocument>("users").findOneAndUpdate(
    { identityIssuer: identity.issuer, identitySubject: identity.subject },
    {
      $set: { username, usernameKey: `${identity.issuer}:${identity.subject}`.toLocaleLowerCase("en-US"), role: USER_ROLE, updatedAt: now,
        ...(identity.email ? { email: identity.email } : {}) },
      $setOnInsert: { identityIssuer: identity.issuer, identitySubject: identity.subject, createdAt: now },
    }, { upsert: true, returnDocument: "after" },
  );
  if (!saved) throw new Error("Unable to save authenticated user");
  return saved;
}
async function issueSession(identity: ExternalIdentity) {
  const user = await saveIdentity(identity);
  const database = await getDatabase();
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

authRouter.post("/exchange", rateLimit("auth-exchange", Number(process.env.AUTH_RATE_LIMIT) || 20), async (req, res) => {
  const identityToken = req.body?.identityToken;
  if (typeof identityToken !== "string" || identityToken.length < 20 || identityToken.length > 20_000) {
    res.status(400).json({ success: false, error: { type: "INVALID_REQUEST", message: 'Body field "identityToken" is required' } });
    return;
  }
  try {
    res.json({ success: true, ...(await issueSession(await verifyExternalIdentity(identityToken))) });
  } catch (error) {
    console.warn("[auth] Identity exchange failed", error instanceof Error ? error.message : error);
    res.status(401).json({ success: false, error: { type: "INVALID_IDENTITY", message: "Identity token is invalid or unverified" } });
  }
});

authRouter.post("/login", rateLimit("auth-login", Number(process.env.AUTH_RATE_LIMIT) || 20), async (req, res) => {
  if (process.env.AUTH_ALLOW_INSECURE_LOGIN !== "true") {
    res.status(404).json({ success: false, error: { type: "NOT_FOUND", message: "Route not found" } });
    return;
  }
  const username = req.body?.username;
  if (typeof username !== "string" || username.trim() === "" || username.trim().length > 100) {
    res.status(400).json({ success: false, error: { type: "INVALID_REQUEST", message: 'Body field "username" must be between 1 and 100 characters' } });
    return;
  }
  try {
    const displayName = username.trim();
    res.json({ success: true, ...(await issueSession({
      issuer: "local-development", subject: displayName.toLocaleLowerCase("en-US"), displayName,
    })) });
  } catch {
    res.status(500).json({ success: false, error: { type: "AUTHENTICATION_ERROR", message: "Unable to create session" } });
  }
});

authRouter.get("/me", validateJwt, (req, res) => res.json({ success: true, user: req.user }));
authRouter.post("/logout", validateJwt, async (req, res) => {
  await revokeSession(await getDatabase(), new ObjectId(req.user!.id), req.user!.sessionId);
  res.status(204).end();
});
authRouter.post("/logout-all", validateJwt, async (req, res) => {
  const revokedSessions = await revokeAllSessions(await getDatabase(), new ObjectId(req.user!.id));
  res.json({ success: true, revokedSessions });
});
export default authRouter;
