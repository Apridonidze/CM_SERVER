import { randomUUID } from "node:crypto";
import { Router } from "express";
import jwt from "jsonwebtoken";

const authRouter = Router();

authRouter.post("/login", (req, res) => {
  const username: unknown = req.body?.username;

  if (typeof username !== "string" || username.trim() === "") {
    res.status(400).json({
      success: false,
      error: {
        type: "INVALID_REQUEST",
        message: 'Body field "username" must be a non-empty string',
      },
    });
    return;
  }

  const secret = process.env.JWT_SECRET;
  if (!secret) {
    res.status(500).json({
      success: false,
      error: {
        type: "SERVER_CONFIGURATION_ERROR",
        message: "JWT_SECRET is not configured",
      },
    });
    return;
  }

  const normalizedUsername = username.trim();
  const user = { id: randomUUID(), username: normalizedUsername };
  const token = jwt.sign({ username: user.username }, secret, {
    algorithm: "HS256",
    subject: user.id,
    expiresIn: "1h",
  });

  res.json({ success: true, token, user });
});

export default authRouter;
