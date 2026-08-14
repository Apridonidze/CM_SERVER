import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

const CACHE_MS = 60_000;
const safetyCache = new Map<string, { expiresAt: number; promise: Promise<void> }>();

function privateIpv4(address: string): boolean {
  const parts = address.split(".").map(Number);
  const first = parts[0] ?? -1;
  const second = parts[1] ?? -1;
  return first === 0 || first === 10 || first === 127 ||
    (first === 100 && second >= 64 && second <= 127) ||
    (first === 169 && second === 254) ||
    (first === 172 && second >= 16 && second <= 31) ||
    (first === 192 && second === 168) ||
    (first === 198 && (second === 18 || second === 19)) || first >= 224;
}

function privateIpv6(address: string): boolean {
  const normalized = address.toLowerCase();
  if (normalized === "::" || normalized === "::1") return true;
  if (normalized.startsWith("::ffff:")) return privateIpv4(normalized.slice(7));
  return normalized.startsWith("fc") || normalized.startsWith("fd") || /^fe[89ab]/.test(normalized);
}

export function isPrivateAddress(address: string): boolean {
  const version = isIP(address);
  return version === 4 ? privateIpv4(address) : version === 6 ? privateIpv6(address) : true;
}

async function validateHostname(hostname: string): Promise<void> {
  const cached = safetyCache.get(hostname);
  if (cached && cached.expiresAt > Date.now()) return cached.promise;

  const promise = (async () => {
    const addresses = await lookup(hostname, { all: true, verbatim: true });
    if (addresses.length === 0 || addresses.some(({ address }) => isPrivateAddress(address))) {
      throw new Error("URL resolves to a private or reserved network address");
    }
  })();
  safetyCache.set(hostname, { expiresAt: Date.now() + CACHE_MS, promise });
  try {
    await promise;
  } catch (error) {
    safetyCache.delete(hostname);
    throw error;
  }
}

export async function assertPublicHttpUrl(value: string | URL): Promise<URL> {
  const url = value instanceof URL ? value : new URL(value);
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error("Only HTTP and HTTPS URLs are allowed");
  if (url.username || url.password) throw new Error("URLs containing credentials are not allowed");
  if (url.port && !["80", "443"].includes(url.port)) throw new Error("Only standard HTTP and HTTPS ports are allowed");
  await validateHostname(url.hostname.toLowerCase());
  return url;
}
