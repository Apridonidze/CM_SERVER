export const USER_ROLE = "user" as const;
export const USER_PERMISSIONS = [
  "requirements:read", "requirements:write", "matching:read", "manufacturers:read", "catalog:submit",
] as const;
export type UserRole = typeof USER_ROLE;
export type Permission = typeof USER_PERMISSIONS[number];
export function isPermission(value: unknown): value is Permission {
  return typeof value === "string" && (USER_PERMISSIONS as readonly string[]).includes(value);
}
