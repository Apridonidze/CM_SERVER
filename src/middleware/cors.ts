import cors, { type CorsOptions } from "cors";

const DEFAULT_METHODS = ["GET", "HEAD", "PUT", "PATCH", "POST", "DELETE"];
const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

function normalizeOrigin(value: string): string {
  try {
    return new URL(value).origin;
  } catch {
    return value.replace(/\/+$/, "");
  }
}

function parseAllowedOrigins(value: string | undefined): Set<string> | undefined {
  if (!value) return undefined;

  const origins = value
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean)
    .map(normalizeOrigin);

  return origins.length > 0 ? new Set(origins) : undefined;
}

function isAllowedOrigin(origin: string, allowedOrigins: Set<string>): boolean {
  const normalized = normalizeOrigin(origin);
  if (allowedOrigins.has("*") || allowedOrigins.has(normalized)) return true;

  try {
    const candidate = new URL(normalized);
    if (!LOOPBACK_HOSTS.has(candidate.hostname)) return false;

    return [...allowedOrigins].some((allowedOrigin) => {
      try {
        const allowed = new URL(allowedOrigin);
        return LOOPBACK_HOSTS.has(allowed.hostname) &&
          allowed.protocol === candidate.protocol &&
          allowed.port === candidate.port;
      } catch {
        return false;
      }
    });
  } catch {
    return false;
  }
}

export function createCorsMiddleware(allowedOrigins = process.env.CORS_ORIGINS) {
  const origins = parseAllowedOrigins(allowedOrigins);

  const options: CorsOptions = {
    origin(origin, callback) {
      // Requests without an Origin header are not browser cross-origin requests.
      if (!origin || !origins || isAllowedOrigin(origin, origins)) {
        callback(null, true);
        return;
      }

      // Do not emit an Express 500 error for a normal CORS rejection.
      callback(null, false);
    },
    methods: DEFAULT_METHODS,
    credentials: true,
    optionsSuccessStatus: 204,
  };

  return cors(options);
}

const corsMiddleware = createCorsMiddleware();

export { corsMiddleware };
export default corsMiddleware;
