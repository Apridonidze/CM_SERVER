import { createDomainLimiter, mapConcurrent } from "./concurrency.js";
import { downloadPage } from "./http-client.js";
import { withRetry } from "./retry.js";
import { inspectSite } from "./robots.js";
import { genericAdapter } from "./adapters/generic.adapter.js";
import { closeBrowserRenderer, renderPage } from "./browser-renderer.js";
import {
  createScraperError,
  isScraperError,
  type ManufacturerAdapter,
  type ScrapeFailure,
  type ScrapeManyOptions,
  type ScrapeOptions,
  type ScrapeResult,
} from "./types.js";

const defaults = {
  timeout: 10_000,
  retries: 3,
  maxResponseBytes: 10 * 1024 * 1024,
  maxRedirects: 5,
  retryBaseDelayMs: 2_000,
  retryMaxDelayMs: 30_000,
  retryJitter: true,
  concurrency: 20,
  perDomainConcurrency: 5,
};

function needsBrowserRendering(html: string, extractedText: string): boolean {
  if (extractedText.trim().length < 800) return true;

  return /(?:__NEXT_DATA__|data-reactroot|id=["'](?:root|app)["']|data-v-app|ng-version|data-aos|odometer|count-?up|data-count|class=["'][^"']*\bwow\b)/i.test(html);
}

export function validateUrl(input: string): URL {

  let url: URL;
  
  try {
    url = new URL(input);
  }catch {
    throw createScraperError("INVALID_URL", "Malformed URL");
  };
  
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw createScraperError("INVALID_URL", "Only HTTP and HTTPS URLs are supported");
  };
  
  if (!url.hostname) throw createScraperError("INVALID_URL", "URL must include a hostname");
  
  return url;

};

function selectAdapter(url: URL, adapters: readonly ManufacturerAdapter[]): ManufacturerAdapter {
  
  for (const adapter of adapters) {

    try { if (adapter.canHandle(url)) return adapter; }
    catch {};

  };
  
  return genericAdapter;

};

function failure(input: string, started: number, error: unknown): ScrapeFailure {

  const known = isScraperError(error)
    ? error
    : createScraperError("PARSE_ERROR", error instanceof Error ? error.message : "Failed to parse page");

  const attempts = typeof error === "object" && error !== null && "attempts" in error && typeof error.attempts === "number"
    ? error.attempts : 1;

  const result: ScrapeFailure = {
    success: false,
    url: input,
    error: { type: known.type, message: known.message },
    metadata: { durationMs: Date.now() - started, attempts },
  };
  
  if (known.statusCode !== undefined) result.statusCode = known.statusCode;
  
  return result;

};

export async function scrape(input: string, options: ScrapeOptions = {}): Promise<ScrapeResult> {

  const started = Date.now();

  try {

    const url = validateUrl(input);
    const adapter = selectAdapter(url, options.adapters ?? []);
    const httpOptions = {
      timeout: options.timeout ?? defaults.timeout,
      ...(options.headers === undefined ? {} : { headers: options.headers }),
      maxResponseBytes: options.maxResponseBytes ?? defaults.maxResponseBytes,
      maxRedirects: options.maxRedirects ?? defaults.maxRedirects,
    };
    const site = await inspectSite(url, httpOptions);

    if (!site.allowed) {
      throw createScraperError("ROBOTS_DISALLOWED", `Scraping is disallowed by ${site.robotsUrl}`);
    }

    const retried = await withRetry(
      () => downloadPage(url, httpOptions),
      {
        retries: options.retries ?? defaults.retries,
        baseDelayMs: options.retryBaseDelayMs ?? defaults.retryBaseDelayMs,
        maxDelayMs: options.retryMaxDelayMs ?? defaults.retryMaxDelayMs,
        jitter: options.retryJitter ?? defaults.retryJitter,
      },
      (error, attempt, delayMs) => options.logger?.debug?.("Retrying scrape", { url: input, error, attempt, delayMs }),
    );

    let response = retried.value;
    let data;

    try {
      data = adapter.parse(response.html, response.finalUrl);

      if (options.browserFallback !== false && needsBrowserRendering(response.html, data.text)) {
        try {
          const rendered = await renderPage(new URL(response.finalUrl), {
            timeout: options.timeout ?? defaults.timeout,
            ...(options.browserWaitMs === undefined ? {} : { waitMs: options.browserWaitMs }),
          });
          const renderedData = adapter.parse(rendered.html, rendered.finalUrl);

          if (renderedData.text.length > data.text.length) {
            response = rendered;
            data = renderedData;
          }
        } catch (error) {
          options.logger?.debug?.("Browser rendering fallback failed", { url: input, error });
        }
      }
    }catch (error) {
      throw createScraperError("PARSE_ERROR", error instanceof Error ? error.message : "Failed to parse page");
    };
    
    return {
      success: true, url: input, finalUrl: response.finalUrl, statusCode: response.statusCode, data,
      metadata: {
        durationMs: Date.now() - started,
        attempts: retried.attempts,
        adapter: adapter.name,
        robotsAllowed: site.allowed,
        sitemaps: site.sitemaps,
      },
    };

  }catch (error) {
    return failure(input, started, error);
  };
};

export async function scrapeMany(inputs: readonly string[], options: ScrapeManyOptions = {}): Promise<ScrapeResult[]> {
  
  const concurrency = options.concurrency ?? defaults.concurrency;
  const perDomainConcurrency = options.perDomainConcurrency ?? defaults.perDomainConcurrency;
  const limiter = createDomainLimiter(perDomainConcurrency);
  
  return mapConcurrent(inputs, concurrency, async (input) => {
    
    let domain: string;
    
    try {
      domain = validateUrl(input).hostname.toLowerCase();
    }catch {
      return scrape(input, options);
    };

    return limiter.run(domain, () => scrape(input, options));
  });
};

export type { AggregatedSiteData, ManufacturerAdapter, ScrapeManyOptions, ScrapeOptions, ScrapeResult, ScrapeSiteOptions, ScrapeSiteResult } from "./types.js";
export { genericAdapter } from "./adapters/generic.adapter.js";
export { inspectSite } from "./robots.js";
export { scrapeSite } from "./crawler.js";
export { closeHttpClient } from "./http-client.js";
export { closeBrowserRenderer } from "./browser-renderer.js";
