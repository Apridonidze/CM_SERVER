import type { NextFunction, Request, Response } from "express";
import jwt, { type JwtPayload } from "jsonwebtoken";
import { ObjectId } from "mongodb";

interface UserTokenPayload extends JwtPayload {
  username: string;
}

function getJwtSecret(): string {
  const secret = process.env.JWT_SECRET;

  if (!secret) {
    throw new Error("JWT_SECRET is not configured");
  }

  return secret;
}

export function validateJwt(req: Request, res: Response, next: NextFunction): void {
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
    const payload = jwt.verify(token, getJwtSecret(), { algorithms: ["HS256"] });

    if (
      typeof payload === "string" ||
      typeof payload.sub !== "string" ||
      !ObjectId.isValid(payload.sub) ||
      typeof payload.username !== "string"
    ) {
      throw new jwt.JsonWebTokenError("Invalid token payload");
    }

    const userPayload = payload as UserTokenPayload & { sub: string };
    req.user = { id: userPayload.sub, username: userPayload.username };
    next();
  } catch (error) {
    if (error instanceof Error && error.message === "JWT_SECRET is not configured") {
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
