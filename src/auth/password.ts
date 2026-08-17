import { randomBytes, scrypt as nodeScrypt, timingSafeEqual } from "node:crypto";
const KEY_LENGTH = 64;
const COST = 32_768;
const BLOCK_SIZE = 8;
const PARALLELIZATION = 1;
const MAX_MEMORY = 64 * 1024 * 1024;
const DUMMY_SALT = Buffer.alloc(16, 7).toString("base64url");
const DUMMY_HASH = Buffer.alloc(KEY_LENGTH).toString("base64url");

async function derive(password: string, salt: Buffer, cost = COST, blockSize = BLOCK_SIZE, parallelization = PARALLELIZATION): Promise<Buffer> {
  return await new Promise<Buffer>((resolve, reject) => nodeScrypt(
    password, salt, KEY_LENGTH, { N: cost, r: blockSize, p: parallelization, maxmem: MAX_MEMORY },
    (error, key) => error ? reject(error) : resolve(key),
  ));
}

export function validatePassword(password: unknown): asserts password is string {
  if (typeof password !== "string" || password.length < 12 || password.length > 128 || Buffer.byteLength(password, "utf8") > 256) {
    throw new Error("Password must be between 12 and 128 characters");
  }
}

export async function hashPassword(password: string): Promise<string> {
  validatePassword(password);
  const salt = randomBytes(16);
  const hash = await derive(password, salt);
  return `scrypt$${COST}$${BLOCK_SIZE}$${PARALLELIZATION}$${salt.toString("base64url")}$${hash.toString("base64url")}`;
}

export async function verifyPassword(password: string, encoded?: string): Promise<boolean> {
  const parts = encoded?.split("$") ?? ["scrypt", String(COST), String(BLOCK_SIZE), String(PARALLELIZATION), DUMMY_SALT, DUMMY_HASH];
  if (parts.length !== 6 || parts[0] !== "scrypt") return false;
  const [, costValue, blockValue, parallelValue, saltValue, hashValue] = parts;
  const cost = Number(costValue);
  const blockSize = Number(blockValue);
  const parallelization = Number(parallelValue);
  if (cost !== COST || blockSize !== BLOCK_SIZE || parallelization !== PARALLELIZATION || !saltValue || !hashValue) return false;
  try {
    const expected = Buffer.from(hashValue, "base64url");
    const actual = await derive(password, Buffer.from(saltValue, "base64url"), cost, blockSize, parallelization);
    return expected.length === actual.length && timingSafeEqual(expected, actual);
  } catch { return false; }
}
