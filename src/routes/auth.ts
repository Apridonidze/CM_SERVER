import { Router } from "express";
import jwt from "jsonwebtoken";
import type { ObjectId } from "mongodb";
import { getDatabase } from "../config/mongodb.js";

interface UserDocument {
  _id: ObjectId;
  username: string;
  usernameKey: string;
  createdAt: Date;
  updatedAt: Date;
}

const authRouter = Router();

authRouter.post("/login", async (req, res) => {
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

  try {
    const normalizedUsername = username.trim();
    const usernameKey = normalizedUsername.toLocaleLowerCase("en-US");
    const now = new Date();
    const database = await getDatabase();
    const users = database.collection<UserDocument>("users");

    await users.createIndex({ usernameKey: 1 }, { unique: true });

    const savedUser = await users.findOneAndUpdate(
      { usernameKey },
      {
        $set: { username: normalizedUsername, updatedAt: now },
        $setOnInsert: { usernameKey, createdAt: now },
      },
      { upsert: true, returnDocument: "after" },
    );

    if (!savedUser) {
      throw new Error("Unable to save user");
    }

    const user = { id: savedUser._id.toHexString(), username: savedUser.username };
    const token = jwt.sign({ username: user.username }, secret, {
      algorithm: "HS256",
      subject: user.id,
      expiresIn: "1h",
    });

    res.json({ success: true, token, user });
  } catch (error) {
    res.status(500).json({
      success: false,
      error: {
        type: "DATABASE_ERROR",
        message: error instanceof Error ? error.message : "Unable to save user",
      },
    });
  }
});

export default authRouter;
