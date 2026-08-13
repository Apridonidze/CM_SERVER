import cors, { type CorsOptions } from "cors";

const DEFAULT_METHODS = ["GET", "HEAD", "PUT", "PATCH", "POST", "DELETE"];

function parseAllowedOrigins(value: string | undefined): Set<string> | undefined {
  if (!value) return undefined;

  const origins = value
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);

  return origins.length > 0 ? new Set(origins) : undefined;
}

export function createCorsMiddleware(allowedOrigins = process.env.CORS_ORIGINS) {
  const origins = parseAllowedOrigins(allowedOrigins);

  const options: CorsOptions = {
    origin(origin, callback) {
      // Requests without an Origin header are not browser cross-origin requests.
      if (!origin || !origins || origins.has("*") || origins.has(origin)) {
        callback(null, true);
        return;
      }

      callback(new Error("Origin is not allowed by CORS"));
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
