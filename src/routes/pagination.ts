import { ObjectId } from "mongodb";

const DEFAULT_PAGE_SIZE = 50;
const MAX_PAGE_SIZE = 100;

export function parsePagination(query: Record<string, unknown>): {
  limit: number;
  before?: ObjectId;
} {
  const rawLimit = typeof query.limit === "string" ? Number(query.limit) : DEFAULT_PAGE_SIZE;
  if (!Number.isInteger(rawLimit) || rawLimit < 1 || rawLimit > MAX_PAGE_SIZE) {
    throw new Error(`Query parameter "limit" must be an integer from 1 to ${MAX_PAGE_SIZE}`);
  }

  if (query.before === undefined) return { limit: rawLimit };
  if (typeof query.before !== "string" || !ObjectId.isValid(query.before)) {
    throw new Error('Query parameter "before" must be a valid MongoDB object ID');
  }
  return { limit: rawLimit, before: new ObjectId(query.before) };
}

export function pageMetadata(ids: ObjectId[], limit: number): { nextCursor: string | null } {
  return { nextCursor: ids.length === limit ? ids.at(-1)?.toHexString() ?? null : null };
}
