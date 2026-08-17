import type { NextFunction, Request, Response } from "express";
import type { Permission } from "../auth/permissions.js";
export function requirePermission(permission: Permission) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.user?.permissions.includes(permission)) {
      res.status(403).json({ success: false, error: { type: "FORBIDDEN", message: "You do not have permission to perform this action" } });
      return;
    }
    next();
  };
}
