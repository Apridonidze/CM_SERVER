import type { NextFunction, Request, Response } from "express";
import jwt, { type JwtPayload } from "jsonwebtoken";
import { ObjectId } from "mongodb";
import { isPermission, USER_ROLE } from "../auth/permissions.js";
import { isSessionActive } from "../auth/session.js";
import { getDatabase } from "../config/mongodb.js";

interface UserTokenPayload extends JwtPayload {
  username: string;
  role: typeof USER_ROLE;
  permissions: unknown[];
}

function getJwtSecret(): string {
  const secret = process.env.JWT_SECRET;

  if (!secret) {
    throw new Error("JWT_SECRET is not configured");
  }
  if (process.env.NODE_ENV === "production" && secret.length < 32) {
    throw new Error("JWT_SECRET must be at least 32 characters in production");
  }

  return secret;
}

export async function validateJwt(req: Request, res: Response, next: NextFunction): Promise<void> {
  const authorization = req.headers.authorization;
  const [scheme, token] = authorization?.split(" ") ?? [];

  if (scheme?.toLowerCase() !== "bearer" || !token) {
    res.status(401).json({
      success: false,
      error: {
        type: "UNAUTHORIZED",
        message: "A Bearer token is required",
      },
    });
    return;
  }

  try {
    const payload = jwt.verify(token, getJwtSecret(), {
      algorithms: ["HS256"],
      issuer: process.env.JWT_ISSUER?.trim() || "sourcematch-api",
      audience: process.env.JWT_AUDIENCE?.trim() || "sourcematch-client",
    });

    if (
      typeof payload === "string" ||
      typeof payload.sub !== "string" ||
      !ObjectId.isValid(payload.sub) ||
      typeof payload.jti !== "string" ||
      typeof payload.username !== "string" ||
      payload.role !== USER_ROLE ||
      !Array.isArray(payload.permissions) ||
      !payload.permissions.every(isPermission)
    ) {
      throw new jwt.JsonWebTokenError("Invalid token payload");
    }

    const userPayload = payload as UserTokenPayload & { sub: string };
    const database = await getDatabase();
    if (!await isSessionActive(database, new ObjectId(userPayload.sub), payload.jti)) {
      throw new jwt.JsonWebTokenError("Session is revoked or expired");
    }
    req.user = {
      id: userPayload.sub, username: userPayload.username, sessionId: payload.jti,
      role: USER_ROLE, permissions: payload.permissions,
    };
    next();
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("JWT_SECRET")) {
      res.status(500).json({
        success: false,
        error: { type: "SERVER_CONFIGURATION_ERROR", message: error.message },
      });
      return;
    }

    res.status(401).json({
      success: false,
      error: { type: "INVALID_TOKEN", message: "Token is invalid or expired" },
    });
  }
}

export default validateJwt;
