import { Agent, request } from "undici";
import { parseRetryAfter } from "./retry.js";
import { createScraperError, isScraperError, type HttpResponse, type ScraperError } from "./types.js";
import { assertPublicHttpUrl } from "./urlSafety.js";

const DEFAULT_HEADERS = {
  "user-agent": "ProductScraper/1.0 (+direct-http)",
  accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.8",
  "accept-encoding": "identity",
};
const dispatcher = new Agent({ connections: 128, pipelining: 1, keepAliveTimeout: 30_000 });

export interface HttpClientOptions {
  timeout: number;
  headers?: Record<string, string>;
  maxResponseBytes: number;
  maxRedirects: number;
}

function networkError(error: unknown): ScraperError {
  
  const code = typeof error === "object" && error !== null && "code" in error ? String(error.code) : undefined;
  const timeout = code?.includes("TIMEOUT") ?? false;
  const message = error instanceof Error ? error.message : "Network request failed";

  return createScraperError(timeout ? "TIMEOUT" : "NETWORK_ERROR", message, undefined, undefined, code);

};

function clientRedirect(html: string): string | undefined {
  const metaRefresh = html.match(/<meta[^>]+http-equiv=["']?refresh["']?[^>]+content=["'][^"']*url\s*=\s*([^"';>]+)[^"']*["']/i);
  if (metaRefresh?.[1]) return metaRefresh[1].trim();

  // Only interpret script assignments as navigation on tiny redirect-shell pages.
  // Full sites commonly contain unrelated assignments such as `location.href = "microsoft-edge:"`.
  if (html.length > 2_000) return undefined;

  const scriptRedirect = html.match(
    /(?:window\.)?location(?:\.href)?\s*=\s*["']([^"']+)["']|(?:window\.)?location\.replace\(\s*["']([^"']+)["']\s*\)/i,
  );
  return (scriptRedirect?.[1] ?? scriptRedirect?.[2])?.trim();
}

export async function downloadPage(url: URL, options: HttpClientOptions): Promise<HttpResponse> {
  try {
  
    let currentUrl = url;
    let response;
  
    for (let redirects = 0; ; redirects += 1) {

      await assertPublicHttpUrl(currentUrl);

      response = await request(currentUrl, {
        dispatcher, method: "GET", headers: { ...DEFAULT_HEADERS, ...options.headers },
        headersTimeout: options.timeout, bodyTimeout: options.timeout,
      });
      
      const location = response.headers.location;
      
      if (![301, 302, 303, 307, 308].includes(response.statusCode) || !location) break;
      
      await response.body.dump();
      
      if (redirects >= options.maxRedirects) {
        throw createScraperError("HTTP_ERROR", `Too many redirects (maximum ${options.maxRedirects})`, response.statusCode);
      }
      
      const nextLocation = Array.isArray(location) ? location[0] : location;
      
      if (!nextLocation) throw createScraperError("HTTP_ERROR", "Redirect response has no location", response.statusCode);
      currentUrl = new URL(nextLocation, currentUrl);
    
    }
  
    const headers = response.headers as Record<string, string | string[] | undefined>;
    const finalUrl = currentUrl.toString();
  
    if (response.statusCode < 200 || response.statusCode >= 300) {
    
      await response.body.dump();
      throw createScraperError("HTTP_ERROR", `HTTP ${response.statusCode}`, response.statusCode, parseRetryAfter(headers["retry-after"]));
    
    }
  
    const contentLength = Number(headers["content-length"]);
  
    if (Number.isFinite(contentLength) && contentLength > options.maxResponseBytes) {
    
      await response.body.dump();
      throw createScraperError("RESPONSE_TOO_LARGE", `Response exceeds ${options.maxResponseBytes} bytes`, response.statusCode);
    
    }
  
    const chunks: Buffer[] = [];
    let size = 0;
  
    for await (const chunk of response.body) {
    
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      size += buffer.length;
    
      if (size > options.maxResponseBytes) {
        response.body.destroy();
        throw createScraperError("RESPONSE_TOO_LARGE", `Response exceeds ${options.maxResponseBytes} bytes`, response.statusCode);
      }
    
      chunks.push(buffer);
    
    }
  
    const html = Buffer.concat(chunks, size).toString("utf8");
    const redirectLocation = clientRedirect(html);

    if (redirectLocation) {
      if (options.maxRedirects < 1) {
        throw createScraperError("HTTP_ERROR", `Too many redirects (maximum ${options.maxRedirects})`, response.statusCode);
      }

      return downloadPage(new URL(redirectLocation, currentUrl), {
        ...options,
        maxRedirects: options.maxRedirects - 1,
      });
    }

    return { statusCode: response.statusCode, finalUrl, html, headers };
  
  } catch (error) {
    
    if (isScraperError(error)) throw error;
    throw networkError(error);
  
  };
};

export async function closeHttpClient(): Promise<void> { await dispatcher.close(); };
