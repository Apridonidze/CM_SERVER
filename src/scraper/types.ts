export type ErrorType =
  | "INVALID_URL"
  | "TIMEOUT"
  | "NETWORK_ERROR"
  | "HTTP_ERROR"
  | "RESPONSE_TOO_LARGE"
  | "PARSE_ERROR"
  | "ROBOTS_DISALLOWED"
  | "ROBOTS_UNAVAILABLE";

export interface ScrapedData {
  title: string;
  productName: string;
  description: string;
  text: string;
  canonicalUrl?: string;
  fields: Record<string, string>;
  tables: Array<Record<string, string>>;
  jsonLd: unknown[];
  metadata: Record<string, string>;
  links?: string[];
  navigationLinks?: WebsiteLink[];
  companyName: string;
  numberOfFacilities: number;
  locations: WebsiteLocation[];
  imageCandidates?: WebsiteImageCandidate[];
}

export interface WebsiteImageCandidate {
  url: string;
  alt: string;
  title: string;
  context: string;
}

export interface WebsiteLink {
  url: string;
  label: string;
}

export interface WebsiteLocation {
  city: string;
  state: string;
  country: string;
}

export interface ScrapeMetadata {
  durationMs: number;
  attempts: number;
  adapter?: string;
  robotsAllowed?: boolean;
  sitemaps?: string[];
}

export interface SiteInspection {
  robotsUrl: string;
  robotsFound: boolean;
  allowed: boolean;
  sitemaps: string[];
}

export interface ScrapeSuccess {
  success: true;
  url: string;
  finalUrl: string;
  statusCode: number;
  data: ScrapedData;
  metadata: ScrapeMetadata;
}

export interface ScrapeFailure {
  success: false;
  url: string;
  statusCode?: number;
  error: { type: ErrorType; message: string };
  metadata: ScrapeMetadata;
}

export type ScrapeResult = ScrapeSuccess | ScrapeFailure;

export interface ScrapeOptions {
  timeout?: number;
  retries?: number;
  headers?: Record<string, string>;
  maxResponseBytes?: number;
  maxRedirects?: number;
  retryBaseDelayMs?: number;
  retryMaxDelayMs?: number;
  retryJitter?: boolean;
  adapters?: ManufacturerAdapter[];
  logger?: { debug?: (message: string, details?: unknown) => void };
  browserFallback?: boolean;
  browserWaitMs?: number;
}

export interface ScrapeManyOptions extends ScrapeOptions {
  concurrency?: number;
  perDomainConcurrency?: number;
}

export interface ScrapeSiteOptions extends ScrapeManyOptions {
  maxPages?: number;
  maxDepth?: number;
  maxSitemapFiles?: number;
  useSitemaps?: boolean;
  followLinks?: boolean;
}

export interface ScrapeSiteResult {
  startUrl: string;
  data: WebsiteData;
  discoveredUrls: number;
  scrapedUrls: number;
  sitemaps: string[];
  truncated: boolean;
}

export interface WebsiteData {
  url: string;
  socialLinks?: string[];
  observedDomains?: string[];
  companyName: string;
  numberOfFacilities: number;
  locations: WebsiteLocation[];
  text: string;
  metadata: Record<string, string>;
  navigationLinks?: WebsiteLink[];
  imageCandidates?: WebsiteImageCandidate[];
}

export interface AggregatedSiteData {
  text: string;
  title: string;
  productName: string;
  description: string;
  canonicalUrl: string;
  fields: Record<string, string>;
  tables: Array<Record<string, string>>;
  jsonLd: unknown[];
  metadata: Record<string, string>;
  links: string[];
}

export interface ManufacturerAdapter {
  readonly name: string;
  canHandle(url: URL): boolean;
  parse(html: string, url: string): ScrapedData;
}

export interface HttpResponse {
  statusCode: number;
  finalUrl: string;
  html: string;
  headers: Record<string, string | string[] | undefined>;
}

export type ScraperError = Error & {
  readonly name: "ScraperError";
  readonly type: ErrorType;
  readonly statusCode?: number;
  readonly retryAfterMs?: number;
  readonly causeCode?: string;
};

export function createScraperError(type: ErrorType, message: string, statusCode?: number, retryAfterMs?: number, causeCode?: string): ScraperError {
  const error = new Error(message) as ScraperError;
  Object.assign(error, { name: "ScraperError", type });
  if (statusCode !== undefined) Object.assign(error, { statusCode });
  if (retryAfterMs !== undefined) Object.assign(error, { retryAfterMs });
  if (causeCode !== undefined) Object.assign(error, { causeCode });
  return error;
}

export const isScraperError = (error: unknown): error is ScraperError =>
  error instanceof Error && error.name === "ScraperError" && "type" in error;
