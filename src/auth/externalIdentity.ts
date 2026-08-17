import { createPublicKey } from "node:crypto";
import jwt, { type Algorithm, type JwtHeader, type JwtPayload, type SigningKeyCallback } from "jsonwebtoken";

type IdentityJwk = JsonWebKey & { kid?: string; alg?: string };
interface JsonWebKeySet { keys: IdentityJwk[] }
interface CachedKeys { expiresAt: number; keys: IdentityJwk[] }
export interface ExternalIdentity { issuer: string; subject: string; email?: string; displayName: string }
let cache: CachedKeys | undefined;

function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is not configured`);
  return value;
}
function allowedAlgorithms(): Algorithm[] {
  const configured = process.env.OIDC_ALLOWED_ALGORITHMS?.split(",").map((value) => value.trim()).filter(Boolean);
  const algorithms = configured?.length ? configured : ["RS256"];
  const allowed = new Set<Algorithm>(["RS256", "RS384", "RS512", "ES256", "ES384", "ES512"]);
  if (algorithms.some((algorithm) => !allowed.has(algorithm as Algorithm))) {
    throw new Error("OIDC_ALLOWED_ALGORITHMS contains an unsupported or symmetric algorithm");
  }
  return algorithms as Algorithm[];
}
async function fetchKeys(fetcher: typeof fetch): Promise<IdentityJwk[]> {
  if (cache && cache.expiresAt > Date.now()) return cache.keys;
  const jwksUrl = new URL(required("OIDC_JWKS_URL"));
  if (jwksUrl.protocol !== "https:" && process.env.NODE_ENV === "production") {
    throw new Error("OIDC_JWKS_URL must use HTTPS in production");
  }
  const response = await fetcher(jwksUrl, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(5_000) });
  if (!response.ok) throw new Error(`Identity provider JWKS returned HTTP ${response.status}`);
  const body = await response.json() as JsonWebKeySet;
  if (!Array.isArray(body.keys) || body.keys.length === 0) throw new Error("Identity provider JWKS contains no keys");
  cache = { keys: body.keys, expiresAt: Date.now() + 10 * 60_000 };
  return body.keys;
}
export async function verifyExternalIdentity(token: string, fetcher: typeof fetch = fetch): Promise<ExternalIdentity> {
  const decoded = jwt.decode(token, { complete: true });
  const header = decoded?.header as JwtHeader | undefined;
  if (!header?.kid || !header.alg || !allowedAlgorithms().includes(header.alg as Algorithm)) {
    throw new Error("Identity token has an invalid signing header");
  }
  const keys = await fetchKeys(fetcher);
  const key = keys.find((candidate) => candidate.kid === header.kid && (!candidate.alg || candidate.alg === header.alg));
  if (!key) { cache = undefined; throw new Error("Identity token signing key was not found"); }
  const publicKey = createPublicKey({ key, format: "jwk" });
  const getKey = (_header: JwtHeader, callback: SigningKeyCallback) => callback(null, publicKey);
  const payload = await new Promise<JwtPayload>((resolve, reject) => jwt.verify(token, getKey, {
    algorithms: allowedAlgorithms(), issuer: required("OIDC_ISSUER"), audience: required("OIDC_AUDIENCE"),
  }, (error, verified) => {
    if (error || !verified || typeof verified === "string") reject(error ?? new Error("Invalid identity token"));
    else resolve(verified);
  }));
  if (!payload.sub || !payload.iss) throw new Error("Identity token identity is missing");
  const email = typeof payload.email === "string" ? payload.email.trim().toLowerCase() : undefined;
  if (process.env.OIDC_REQUIRE_VERIFIED_EMAIL !== "false" && email && payload.email_verified !== true) {
    throw new Error("Identity token email is not verified");
  }
  const displayName = [payload.name, payload.preferred_username, email, payload.sub]
    .find((value): value is string => typeof value === "string" && value.trim() !== "")!;
  return { issuer: payload.iss, subject: payload.sub, ...(email ? { email } : {}), displayName: displayName.trim() };
}
export function clearJwksCache(): void { cache = undefined; }
