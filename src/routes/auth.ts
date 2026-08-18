import { Router } from "express";
import { ObjectId } from "mongodb";
import { findOrCreateExternalUser, issueSession, type UserDocument } from "../auth/authService.js";
import { verifyExternalIdentity } from "../auth/externalIdentity.js";
import { hashPassword, validatePassword, verifyPassword } from "../auth/password.js";
import { consumePasswordResetToken, requestPasswordReset } from "../auth/passwordRecovery.js";
import { beginOAuth, completeOAuth, consumeOAuthHandoff, createOAuthHandoff, isOAuthProvider, oauthSuccessUrl } from "../auth/oauth.js";
import { USER_ROLE } from "../auth/permissions.js";
import { revokeAllSessions, revokeSession } from "../auth/session.js";
import { getDatabase } from "../config/mongodb.js";
import validateJwt from "../middleware/auth.js";
import { rateLimit } from "../middleware/rateLimit.js";

const authRouter = Router();
const USERNAME_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9._-]{2,49}$/;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const LOGIN_LOCK_MS = 15 * 60_000;
const RESET_TOKEN_PATTERN = /^[A-Za-z0-9_-]{20,500}$/;

authRouter.post("/exchange", rateLimit("auth-exchange", Number(process.env.AUTH_RATE_LIMIT) || 20), async (req, res) => {
  const identityToken = req.body?.identityToken;
  if (typeof identityToken !== "string" || identityToken.length < 20 || identityToken.length > 20_000) {
    res.status(400).json({ success: false, error: { type: "INVALID_REQUEST", message: 'Body field "identityToken" is required' } });
    return;
  }
  try {
    const identity = await verifyExternalIdentity(identityToken);
    res.json({ success: true, ...(await issueSession(await findOrCreateExternalUser(identity), identity)) });
  } catch (error) {
    console.warn("[auth] Identity exchange failed", error instanceof Error ? error.message : error);
    res.status(401).json({ success: false, error: { type: "INVALID_IDENTITY", message: "Identity token is invalid or unverified" } });
  }
});

authRouter.post("/signup", rateLimit("auth-signup", Number(process.env.AUTH_RATE_LIMIT) || 20), async (req, res) => {
  const username = req.body?.username;
  const password = req.body?.password;
  const email = req.body?.email;
  if (typeof username !== "string" || !USERNAME_PATTERN.test(username.trim()) ||
      (email !== undefined && (typeof email !== "string" || !EMAIL_PATTERN.test(email.trim()) || email.length > 320))) {
    res.status(400).json({ success: false, error: { type: "INVALID_REQUEST", message: "Username or email is invalid" } });
    return;
  }
  try { validatePassword(password); }
  catch (error) {
    res.status(400).json({ success: false, error: { type: "INVALID_REQUEST", message: error instanceof Error ? error.message : "Password is invalid" } });
    return;
  }
  try {
    const database = await getDatabase();
    const normalizedUsername = username.trim();
    const loginUsernameKey = normalizedUsername.toLocaleLowerCase("en-US");
    const now = new Date();
    const result = await database.collection<UserDocument>("users").insertOne({
      _id: new ObjectId(), username: normalizedUsername, usernameKey: `password:${loginUsernameKey}`,
      loginUsernameKey, ...(email ? { email: email.trim().toLocaleLowerCase("en-US") } : {}),
      passwordHash: await hashPassword(password), identityIssuer: "password", identitySubject: loginUsernameKey,
      role: USER_ROLE, createdAt: now, updatedAt: now,
    });
    const user = await database.collection<UserDocument>("users").findOne({ _id: result.insertedId });
    if (!user) throw new Error("Unable to load registered user");
    res.status(201).json({ success: true, ...(await issueSession(user, { issuer: "password", subject: loginUsernameKey }, database)) });
  } catch (error) {
    const duplicate = typeof error === "object" && error !== null && "code" in error && error.code === 11000;
    res.status(duplicate ? 409 : 500).json({ success: false, error: {
      type: duplicate ? "USERNAME_UNAVAILABLE" : "AUTHENTICATION_ERROR",
      message: duplicate ? "Username is unavailable" : "Unable to create account",
    } });
  }
});

authRouter.post("/login", rateLimit("auth-login", Number(process.env.AUTH_RATE_LIMIT) || 20), async (req, res) => {
  const username = req.body?.username;
  const password = req.body?.password;
  if (typeof username !== "string" || typeof password !== "string" || username.length > 100 || password.length > 128) {
    res.status(401).json({ success: false, error: { type: "INVALID_CREDENTIALS", message: "Username or password is incorrect" } });
    return;
  }
  const database = await getDatabase();
  const user = await database.collection<UserDocument>("users").findOne({ loginUsernameKey: username.trim().toLocaleLowerCase("en-US") });
  const passwordMatches = await verifyPassword(password, user?.passwordHash);
  const locked = Boolean(user?.lockedUntil && user.lockedUntil > new Date());
  if (!user || !passwordMatches || locked) {
    if (user && !locked) {
      const failures = (user.failedLoginCount ?? 0) + 1;
      await database.collection<UserDocument>("users").updateOne({ _id: user._id }, {
        $set: { failedLoginCount: failures, ...(failures >= 5 ? { lockedUntil: new Date(Date.now() + LOGIN_LOCK_MS) } : {}) },
      });
    }
    res.status(401).json({ success: false, error: { type: "INVALID_CREDENTIALS", message: "Username or password is incorrect" } });
    return;
  }
  await database.collection<UserDocument>("users").updateOne({ _id: user._id }, {
    $set: { failedLoginCount: 0, updatedAt: new Date() }, $unset: { lockedUntil: "" },
  });
  res.json({ success: true, ...(await issueSession(user, { issuer: "password", subject: user.loginUsernameKey! }, database)) });
});

authRouter.post("/password-reset/request", rateLimit("auth-password-reset", Number(process.env.AUTH_RATE_LIMIT) || 20), async (req, res) => {
  const email = req.body?.email;
  if (typeof email !== "string" || !EMAIL_PATTERN.test(email.trim()) || email.length > 320) {
    res.status(400).json({ success: false, error: { type: "INVALID_REQUEST", message: "Email is invalid" } });
    return;
  }

  try {
    const database = await getDatabase();
    const sent = await requestPasswordReset(database, email);
    res.status(202).json({
      success: true,
      message: sent
        ? "If the email address is registered, password reset instructions have been sent."
        : "If the email address is registered, password reset instructions have been sent.",
    });
  } catch (error) {
    console.error("[auth] Unable to request password reset", error instanceof Error ? error.message : error);
    res.status(503).json({ success: false, error: { type: "AUTHENTICATION_ERROR", message: "Password recovery is unavailable" } });
  }
});

authRouter.post("/password-reset/complete", rateLimit("auth-password-reset", Number(process.env.AUTH_RATE_LIMIT) || 20), async (req, res) => {
  const email = req.body?.email;
  const token = req.body?.token;
  const password = req.body?.password;

  if (typeof email !== "string" || !EMAIL_PATTERN.test(email.trim()) || email.length > 320 ||
      typeof token !== "string" || !RESET_TOKEN_PATTERN.test(token.trim()) ||
      typeof password !== "string") {
    res.status(400).json({ success: false, error: { type: "INVALID_REQUEST", message: "Reset token, email, or password is invalid" } });
    return;
  }

  try {
    validatePassword(password);
  } catch (error) {
    res.status(400).json({ success: false, error: { type: "INVALID_REQUEST", message: error instanceof Error ? error.message : "Password is invalid" } });
    return;
  }

  try {
    const database = await getDatabase();
    const tokenRecord = await consumePasswordResetToken(database, token.trim(), email);
    if (!tokenRecord) {
      res.status(401).json({ success: false, error: { type: "INVALID_RESET_TOKEN", message: "Password reset link is invalid or has expired" } });
      return;
    }

    const now = new Date();
    const passwordHash = await hashPassword(password);
    await database.collection<UserDocument>("users").updateOne(
      { _id: tokenRecord.userId },
      {
        $set: { passwordHash, failedLoginCount: 0, updatedAt: now },
        $unset: { lockedUntil: "" },
      },
    );
    await revokeAllSessions(database, tokenRecord.userId);
    res.json({ success: true, message: "Your password has been reset. You can now sign in with the new password." });
  } catch (error) {
    console.error("[auth] Unable to complete password reset", error instanceof Error ? error.message : error);
    res.status(503).json({ success: false, error: { type: "AUTHENTICATION_ERROR", message: "Password recovery is unavailable" } });
  }
});

authRouter.get("/oauth/:provider/start", rateLimit("oauth-start", Number(process.env.AUTH_RATE_LIMIT) || 20), async (req, res) => {
  const provider = typeof req.params.provider === "string" ? req.params.provider : "";
  if (!isOAuthProvider(provider)) {
    res.status(404).json({ success: false, error: { type: "NOT_FOUND", message: "OAuth provider is not supported" } });
    return;
  }
  try {
    res.redirect(302, await beginOAuth(provider, await getDatabase()));
  } catch (error) {
    console.error("[auth] Unable to start OAuth", error instanceof Error ? error.message : error);
    res.status(503).json({ success: false, error: { type: "OAUTH_UNAVAILABLE", message: "OAuth sign-in is unavailable" } });
  }
});

authRouter.get("/oauth/:provider/callback", async (req, res) => {
  const provider = typeof req.params.provider === "string" ? req.params.provider : "";
  const code = req.query.code;
  const state = req.query.state;
  if (!isOAuthProvider(provider) || typeof code !== "string" || typeof state !== "string" ||
      code.length > 2_000 || state.length > 500) {
    res.status(400).json({ success: false, error: { type: "INVALID_OAUTH_CALLBACK", message: "OAuth callback is invalid" } });
    return;
  }
  try {
    const database = await getDatabase();
    const identity = await completeOAuth(provider, state, code, database);
    const result = await issueSession(await findOrCreateExternalUser(identity, database), identity, database);
    const handoff = await createOAuthHandoff(database, result);
    res.redirect(302, oauthSuccessUrl({ oauth_code: handoff }));
  } catch (error) {
    console.warn(`[auth] ${provider} OAuth callback failed`, error instanceof Error ? error.message : error);
    try { res.redirect(302, oauthSuccessUrl({ oauth_error: "authentication_failed" })); }
    catch { res.status(503).json({ success: false, error: { type: "OAUTH_UNAVAILABLE", message: "OAuth sign-in is unavailable" } }); }
  }
});

authRouter.post("/oauth/complete", rateLimit("oauth-complete", Number(process.env.AUTH_RATE_LIMIT) || 20), async (req, res) => {
  const code = req.body?.code;
  if (typeof code !== "string" || code.length < 20 || code.length > 500) {
    res.status(400).json({ success: false, error: { type: "INVALID_REQUEST", message: "OAuth handoff code is required" } });
    return;
  }
  const result = await consumeOAuthHandoff(await getDatabase(), code);
  if (!result) {
    res.status(401).json({ success: false, error: { type: "INVALID_OAUTH_HANDOFF", message: "OAuth sign-in has expired or was already completed" } });
    return;
  }
  res.json({ success: true, ...result });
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
