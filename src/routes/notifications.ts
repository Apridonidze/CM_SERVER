import { Router } from "express";
import { ObjectId } from "mongodb";
import { getDatabase } from "../config/mongodb.js";
import validateJwt from "../middleware/auth.js";
import { requirePermission } from "../middleware/authorization.js";

const notificationsRouter = Router();

notificationsRouter.get("/", validateJwt, requirePermission("requirements:read"), async (req, res) => {
  try {
    const database = await getDatabase();
    const userId = new ObjectId(req.user!.id);
    const [documents, unreadCount] = await Promise.all([
      database.collection("notifications").find({ userId }).sort({ createdAt: -1 }).limit(30).toArray(),
      database.collection("notifications").countDocuments({ userId, readAt: { $exists: false } }),
    ]);
    res.json({
      success: true, unreadCount,
      notifications: documents.map(({ _id, userId: _userId, ...document }) => ({ id: _id.toHexString(), ...document })),
    });
  } catch (error) {
    res.status(500).json({ success: false, error: {
      type: "DATABASE_ERROR", message: error instanceof Error ? error.message : "Unable to load notifications",
    } });
  }
});

notificationsRouter.post("/read-all", validateJwt, requirePermission("requirements:read"), async (req, res) => {
  try {
    const database = await getDatabase();
    const result = await database.collection("notifications").updateMany(
      { userId: new ObjectId(req.user!.id), readAt: { $exists: false } },
      { $set: { readAt: new Date() } },
    );
    res.json({ success: true, updatedCount: result.modifiedCount });
  } catch (error) {
    res.status(500).json({ success: false, error: {
      type: "DATABASE_ERROR", message: error instanceof Error ? error.message : "Unable to update notifications",
    } });
  }
});

export default notificationsRouter;
