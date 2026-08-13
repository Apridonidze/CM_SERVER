import * as cheerio from "cheerio";
import { downloadPage, type HttpClientOptions } from "./http-client.js";

import { inspectSite } from "./robots.js";
import { scrape, scrapeMany, validateUrl } from "./scraper.js";
import { getSocialPlatform } from "./socialLinks.js";
import { verifiedCompanyDomains } from "./domainFilter.js";

import { createScraperError, type ScrapeResult, type ScrapeSiteOptions, type ScrapeSiteResult, type WebsiteLocation } from "./types.js";

const DEFAULT_MAX_PAGES = 40;
const DEFAULT_MAX_DEPTH = 2;
const DEFAULT_MAX_SITEMAPS = 20;
function isSocialLink(value: string): boolean {
  return getSocialPlatform(value) !== undefined;
}

const LOW_VALUE_PATH = /\/(?:blog|news|press|career|jobs?|privacy|terms|legal|cookies?|cart|checkout|account|login|search|tags?|authors?|feed)(?:\/|$)/i;
const HIGH_VALUE_PATH = /\/(?:products?|capabilities|services|manufactur|facilit|locations?|about|company|quality|certif|industr|markets?|contact)(?:[^a-z]|$)/i;

function pagePriority(value: string): number {
  try {
    const path = new URL(value).pathname;
    if (path === "/" || path === "") return 100;
    if (LOW_VALUE_PATH.test(path)) return -100;
    return HIGH_VALUE_PATH.test(path) ? 50 : 0;
  } catch {
    return -100;
  }
}

function normalizeUrl(input: string, origin: string): string | undefined {

  try {

    const url = new URL(input);

    if (url.origin !== origin || !["http:", "https:"].includes(url.protocol)) return undefined;

    url.hash = "";
    return url.toString();

  } catch { return undefined; };

};

function httpOptions(options: ScrapeSiteOptions): HttpClientOptions {

  return {
    timeout: options.timeout ?? 10_000,
    ...(options.headers === undefined ? {} : { headers: options.headers }),
    maxResponseBytes: options.maxResponseBytes ?? 10 * 1024 * 1024,
    maxRedirects: options.maxRedirects ?? 5,
  };

};

async function discoverFromSitemaps( sitemapUrls: readonly string[], origin: string, options: ScrapeSiteOptions,): Promise<{ pages: string[]; sitemaps: string[] }> {

  const maxFiles = options.maxSitemapFiles ?? DEFAULT_MAX_SITEMAPS;
  const maxPages = options.maxPages ?? DEFAULT_MAX_PAGES;
  const queue = [...sitemapUrls];

  const visited = new Set<string>();
  const pages = new Set<string>();

  while (queue.length && visited.size < maxFiles && pages.size < maxPages) {

    const sitemapUrl = queue.shift();

    if (!sitemapUrl || visited.has(sitemapUrl)) continue;
    visited.add(sitemapUrl);

    try {

      const response = await downloadPage(new URL(sitemapUrl), httpOptions(options));
      const $ = cheerio.load(response.html, { xmlMode: true });

      $("sitemap > loc").each((_, location) => {
        const nested = normalizeUrl($(location).text().trim(), origin);
        if (nested && !visited.has(nested) && queue.length + visited.size < maxFiles) queue.push(nested);
      });

      $("url > loc").each((_, location) => {

        if (pages.size >= maxPages) return false;
        const page = normalizeUrl($(location).text().trim(), origin);
        if (page) pages.add(page);

      });

    } catch (error) {
      
      options.logger?.debug?.("Unable to read sitemap", { sitemapUrl, error });

    };
  };

  return { pages: [...pages], sitemaps: [...visited] };

};

export async function scrapeSite(input: string, options: ScrapeSiteOptions = {}): Promise<ScrapeSiteResult> {
  
  const start = validateUrl(input);
  const maxPages = options.maxPages ?? DEFAULT_MAX_PAGES;
  const maxDepth = options.maxDepth ?? DEFAULT_MAX_DEPTH;

  if (!Number.isInteger(maxPages) || maxPages < 1) throw new RangeError("maxPages must be a positive integer");
  if (!Number.isInteger(maxDepth) || maxDepth < 0) throw new RangeError("maxDepth must be a non-negative integer");

  const site = await inspectSite(start, httpOptions(options));
  const sitemapDiscovery = options.useSitemaps === false
    ? { pages: [] as string[], sitemaps: [] as string[] }
    : await discoverFromSitemaps(site.sitemaps, start.origin, options);

  const queued = new Set<string>();
  const visited = new Set<string>();
  const frontier: Array<{ url: string; depth: number }> = [];

  const enqueue = (url: string, depth: number) => {
    
    const normalized = normalizeUrl(url, start.origin);
    
    if (!normalized || queued.has(normalized) || queued.size >= maxPages) return;
    
    queued.add(normalized);
    frontier.push({ url: normalized, depth });

  };

  enqueue(start.toString(), 0);

  for (const url of sitemapDiscovery.pages.sort((a, b) => pagePriority(b) - pagePriority(a))) {
    if (pagePriority(url) >= 0) enqueue(url, 0);
  }

  const pages: ScrapeResult[] = [];
  const batchSize = options.concurrency ?? 20;

  while (frontier.length && pages.length < maxPages) {
    
    frontier.sort((a, b) => pagePriority(b.url) - pagePriority(a.url));
    const batch = frontier.splice(0, Math.min(batchSize, maxPages - pages.length));
    const results = await scrapeMany(batch.map((item) => item.url), { ...options, browserFallback: false });

    const startIndex = batch.findIndex((item) => item.url === start.toString());
    if (startIndex >= 0) {
      const startResult = results[startIndex];
      // HTTP retries have already run for failures. Browser rendering is useful
      // only when a successful response is a thin JavaScript shell.
      if (startResult?.success && startResult.data.text.length < 800) {
        results[startIndex] = await scrape(start.toString(), options);
      }
    }

    results.forEach((result, index) => {

      const item = batch[index];

      if (!item) return;

      visited.add(item.url);
      pages.push(result);

      if (options.followLinks === false || item.depth >= maxDepth || !result.success) return;

      for (const link of result.data.links ?? []) {
        if (pagePriority(link) >= 0) enqueue(link, item.depth + 1);
      }

    });
  };

  const successfulPages = pages.filter((page) => page.success);
  const rateLimitedPages = pages.filter(
    (page) => !page.success && page.statusCode === 429,
  );

  if (successfulPages.length === 0 && rateLimitedPages.length > 0) {
    throw createScraperError(
      "HTTP_ERROR",
      `Website rate limited ${rateLimitedPages.length} request(s)`,
      429,
    );
  }

  const text = [...new Set(successfulPages.map((page) => page.data.text.trim()).filter(Boolean))].join("\n\n");
  const socialLinks = [...new Set(successfulPages.flatMap((page) => page.data.links ?? []).filter(isSocialLink))];
  const observedDomains = verifiedCompanyDomains(start.toString(), successfulPages.flatMap((page) => [
    page.finalUrl,
    ...(page.data.canonicalUrl ? [page.data.canonicalUrl] : []),
  ]));
  const companyName = successfulPages.map((page) => page.data.companyName).find(Boolean) ?? "";
  const locations: WebsiteLocation[] = [];
  const metadataValues: Record<string, string[]> = {};

  for (const page of successfulPages) {

    for (const location of page.data.locations) {
      if (!locations.some((existing) => existing.city === location.city && existing.state === location.state && existing.country === location.country)) {
        locations.push(location);
      }
    }

    for (const [key, value] of Object.entries(page.data.metadata)) {
      const values = metadataValues[key] ??= [];
      if (value && !values.includes(value)) values.push(value);
    }
    
  }

  const metadata = Object.fromEntries(
    Object.entries(metadataValues).map(([key, values]) => [key, values.join("\n\n")]),
  );

  return {
    startUrl: start.toString(),
    data: {
      url: start.toString(), socialLinks, observedDomains, companyName,
      numberOfFacilities: locations.length,
      locations, text, metadata,
    },
    discoveredUrls: queued.size,
    scrapedUrls: visited.size,
    sitemaps: sitemapDiscovery.sitemaps,
    truncated: frontier.length > 0 || queued.size >= maxPages,
  };

};
