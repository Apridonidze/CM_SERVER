declare global {
  namespace Express {
    interface Request {
      requestId?: string;
      user?: {
        id: string;
        username: string;
        sessionId: string;
        role: import("../auth/permissions.js").UserRole;
        permissions: import("../auth/permissions.js").Permission[];
      };
    }
  }
}

export {};
