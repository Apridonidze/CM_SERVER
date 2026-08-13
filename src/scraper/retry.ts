import { isScraperError } from "./types.js";

const RETRYABLE_STATUS_CODES = new Set([429, 500, 502, 503, 504]);
const RETRYABLE_NETWORK_CODES = new Set([
  "ECONNRESET", "ECONNREFUSED", "EPIPE", "ENETUNREACH", "EAI_AGAIN",
  "UND_ERR_CONNECT_TIMEOUT", "UND_ERR_HEADERS_TIMEOUT", "UND_ERR_BODY_TIMEOUT",
]);

export function isRetryable(error: unknown): boolean {
  if (isScraperError(error)) {
    return error.type === "TIMEOUT" ||
      (error.type === "HTTP_ERROR" && error.statusCode !== undefined && RETRYABLE_STATUS_CODES.has(error.statusCode)) ||
      (error.type === "NETWORK_ERROR" && RETRYABLE_NETWORK_CODES.has(error.causeCode ?? ""));
  }
  return false;
}

export interface RetryOptions {
  retries: number;
  baseDelayMs: number;
  maxDelayMs: number;
  jitter: boolean;
}

export async function withRetry<T>(
  operation: () => Promise<T>,
  options: RetryOptions,
  onRetry?: (error: unknown, attempt: number, delayMs: number) => void,
): Promise<{ value: T; attempts: number }> {

  let attempts = 0;

  while (true) {

    attempts += 1;

    try {
      return { value: await operation(), attempts };
    } catch (error) {

      if (attempts > options.retries || !isRetryable(error)) {
        if (error && typeof error === "object") Object.assign(error, { attempts });
        throw error;
      }

      const exponential = Math.min(options.maxDelayMs, options.baseDelayMs * (2 ** (attempts - 1)));
      const retryAfter = isScraperError(error) ? error.retryAfterMs : undefined;
      let delayMs = retryAfter ?? exponential;

      if (options.jitter && retryAfter === undefined) delayMs = Math.round(delayMs * (0.5 + Math.random() * 0.5));
      onRetry?.(error, attempts, delayMs);
      await new Promise((resolve) => setTimeout(resolve, delayMs));

    };
  };
};

export function parseRetryAfter(value: string | string[] | undefined): number | undefined {
  
  const raw = Array.isArray(value) ? value[0] : value;
  if (!raw) return undefined;

  const seconds = Number(raw);
  if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1_000;

  const date = Date.parse(raw);
  return Number.isNaN(date) ? undefined : Math.max(0, date - Date.now());

};