import * as cheerio from "cheerio";
import { downloadPage, type HttpClientOptions } from "./http-client.js";

import { inspectSite } from "./robots.js";
import { scrapeMany, validateUrl } from "./scraper.js";

import type { AggregatedSiteData, ScrapeSiteOptions, ScrapeSiteResult } from "./types.js";

const DEFAULT_MAX_PAGES = 100;
const DEFAULT_MAX_DEPTH = 3;
const DEFAULT_MAX_SITEMAPS = 20;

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

function addUnique(target: string[], value: string | undefined): void {
  if (value && !target.includes(value)) target.push(value);
};

function combine(values: readonly string[]): string {
  return [...new Set(values.filter(Boolean))].join("\n\n");
};

function aggregatePages(pages: ScrapeSiteResult["pages"]): AggregatedSiteData {
  const data: AggregatedSiteData = {
    text: "",
    title: "",
    productName: "",
    description: "",
    canonicalUrl: "",
    fields: {},
    tables: [],
    jsonLd: [],
    metadata: {},
    links: [],
  };
  const textParts: string[] = [];
  const titles: string[] = [];
  const productNames: string[] = [];
  const descriptions: string[] = [];
  const canonicalUrls: string[] = [];
  const fieldValues: Record<string, string[]> = {};
  const metadataValues: Record<string, string[]> = {};

  for (const page of pages) {

    if (!page.success) continue;
    if (page.data.text) textParts.push(page.data.text);

    addUnique(titles, page.data.title);
    addUnique(productNames, page.data.productName);
    addUnique(descriptions, page.data.description);
    addUnique(canonicalUrls, page.data.canonicalUrl);

    for (const [key, value] of Object.entries(page.data.fields)) {
      const values = fieldValues[key] ??= [];
      addUnique(values, value);
    };

    data.tables.push(...page.data.tables);
    data.jsonLd.push(...page.data.jsonLd);

    for (const [key, value] of Object.entries(page.data.metadata)) {
      const values = metadataValues[key] ??= [];
      addUnique(values, value);
    };

    for (const link of page.data.links ?? []) addUnique(data.links, link);

  };

  data.text = combine(textParts);
  data.title = combine(titles);
  data.productName = combine(productNames);
  data.description = combine(descriptions);
  data.canonicalUrl = combine(canonicalUrls);

  for (const [key, values] of Object.entries(fieldValues)) data.fields[key] = combine(values);
  for (const [key, values] of Object.entries(metadataValues)) data.metadata[key] = combine(values);

  return data;
  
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

  for (const url of sitemapDiscovery.pages) enqueue(url, 0);

  const pages: ScrapeSiteResult["pages"] = [];
  const batchSize = options.concurrency ?? 20;

  while (frontier.length && pages.length < maxPages) {
    
    const batch = frontier.splice(0, Math.min(batchSize, maxPages - pages.length));
    const results = await scrapeMany(batch.map((item) => item.url), options);

    results.forEach((result, index) => {

      const item = batch[index];

      if (!item) return;

      visited.add(item.url);
      pages.push(result);

      if (options.followLinks === false || item.depth >= maxDepth || !result.success) return;

      for (const link of result.data.links ?? []) enqueue(link, item.depth + 1);

    });
  };

  return {
    startUrl: start.toString(), pages,
    data: aggregatePages(pages),
    discoveredUrls: queued.size, scrapedUrls: visited.size,
    sitemaps: sitemapDiscovery.sitemaps,
    truncated: frontier.length > 0 || queued.size >= maxPages,
  };

};
