import { randomBytes, createHash } from "node:crypto";
import type { Db, ObjectId } from "mongodb";
import { sendEmail } from "./email.js";

const TOKEN_BYTES = 32;
const TOKEN_HASH_ALGORITHM = "sha256";
const RESET_TOKEN_TTL_MS = 60 * 60_000;

export interface PasswordResetTokenDocument {
  _id?: ObjectId;
  userId: ObjectId;
  email: string;
  tokenHash: string;
  createdAt: Date;
  expiresAt: Date;
  usedAt?: Date;
}

function resetBaseUrl(): string {
  return (process.env.PASSWORD_RESET_URL_BASE?.trim()
    || process.env.APP_PUBLIC_URL?.trim()
    || process.env.OAUTH_SUCCESS_URL?.trim()
    || "http://localhost:8080").replace(/\/$/, "");
}

function hashToken(token: string): string {
  return createHash(TOKEN_HASH_ALGORITHM).update(token).digest("base64url");
}

export function generatePasswordResetToken(): { token: string; tokenHash: string; expiresAt: Date } {
  const token = randomBytes(TOKEN_BYTES).toString("base64url");
  return { token, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + RESET_TOKEN_TTL_MS) };
}

export async function requestPasswordReset(database: Db, email: string): Promise<boolean> {
  const normalizedEmail = email.trim().toLocaleLowerCase("en-US");
  const user = await database.collection<{ _id: ObjectId; email?: string; username: string }>("users").findOne({ email: normalizedEmail });
  if (!user) return false;

  const { token, tokenHash, expiresAt } = generatePasswordResetToken();
  const now = new Date();
  await database.collection<PasswordResetTokenDocument>("password-reset-tokens").deleteMany({ userId: user._id, usedAt: { $exists: false } });
  await database.collection<PasswordResetTokenDocument>("password-reset-tokens").insertOne({
    userId: user._id,
    email: normalizedEmail,
    tokenHash,
    createdAt: now,
    expiresAt,
  });

  const resetLink = `${resetBaseUrl()}/?reset_token=${encodeURIComponent(token)}&email=${encodeURIComponent(normalizedEmail)}`;
  const subject = "Reset your SourceMatch password";
  const text = [
    `Hello ${user.username},`,
    "",
    "We received a request to reset your SourceMatch password.",
    `Reset your password: ${resetLink}`,
    "",
    "If you did not request this reset, you can ignore this email.",
    "This link expires in 1 hour.",
  ].join("\n");
  const html = `
    <p>Hello ${escapeHtml(user.username)},</p>
    <p>We received a request to reset your SourceMatch password.</p>
    <p><a href="${escapeHtml(resetLink)}">Reset your password</a></p>
    <p>If you did not request this reset, you can ignore this email. This link expires in 1 hour.</p>
  `;
  await sendEmail({ to: normalizedEmail, subject, text, html });
  return true;
}

export async function consumePasswordResetToken(database: Db, token: string, email: string): Promise<PasswordResetTokenDocument | undefined> {
  const normalizedEmail = email.trim().toLocaleLowerCase("en-US");
  const tokenHash = hashToken(token);
  const now = new Date();
  const collection = database.collection<PasswordResetTokenDocument>("password-reset-tokens");
  const document = await collection.findOneAndUpdate(
    { email: normalizedEmail, tokenHash, usedAt: { $exists: false }, expiresAt: { $gt: now } },
    { $set: { usedAt: now } },
    { returnDocument: "after" },
  ) as PasswordResetTokenDocument | { value?: PasswordResetTokenDocument | null } | null;
  if (!document) return undefined;
  if (typeof document === "object" && "value" in document) return document.value ?? undefined;
  return document as PasswordResetTokenDocument;
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>'"]/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    "'": "&#39;",
    '"': "&quot;",
  })[character] ?? character);
}
