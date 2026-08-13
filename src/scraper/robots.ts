import { downloadPage, type HttpClientOptions } from "./http-client.js";
import { createScraperError, isScraperError, type SiteInspection } from "./types.js";

const USER_AGENT = "ProductScraper";
const CACHE_TTL_MS = 10 * 60 * 1_000;
const cache = new Map<string, { expiresAt: number; value: Promise<RobotsDocument> }>();

interface Rule { allow: boolean; path: string }
interface RobotsDocument { found: boolean; groups: Array<{ agents: string[]; rules: Rule[] }>; sitemaps: string[] }

function parseRobots(content: string, baseUrl: URL): RobotsDocument {

  const groups: RobotsDocument["groups"] = [];
  const sitemaps: string[] = [];
  
  let current: RobotsDocument["groups"][number] | undefined;
  let hasRules = false;

  for (const sourceLine of content.split(/\r?\n/)) {
  
    const line = sourceLine.replace(/#.*$/, "").trim();
    const separator = line.indexOf(":");
  
    if (separator < 0) continue;
  
    const key = line.slice(0, separator).trim().toLowerCase();
    const value = line.slice(separator + 1).trim();
  
    if (key === "sitemap" && value) {
  
      try { sitemaps.push(new URL(value, baseUrl).toString()); } catch {}
      continue;
  
    }
  
    if (key === "user-agent") {
  
      if (!current || hasRules) {
  
        current = { agents: [], rules: [] };
        groups.push(current);
        hasRules = false;
  
      }
  
      current.agents.push(value.toLowerCase());
  
    } else if ((key === "allow" || key === "disallow") && current) {
  
      hasRules = true;
      if (value) current.rules.push({ allow: key === "allow", path: value });
  
    };
  };

  return { found: true, groups, sitemaps: [...new Set(sitemaps)] };

};

function ruleMatches(path: string, rule: string): boolean {

  const escaped = rule.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*");
  return new RegExp(`^${escaped.endsWith("$") ? escaped : `${escaped}.*`}`).test(path);

};

function isAllowed(document: RobotsDocument, url: URL): boolean {
  
  const agent = USER_AGENT.toLowerCase();
  const specific = document.groups.filter((group) => group.agents.some((value) => value !== "*" && agent.includes(value)));
  const groups = specific.length ? specific : document.groups.filter((group) => group.agents.includes("*"));
  const path = `${url.pathname}${url.search}`;
  const matches = groups.flatMap((group) => group.rules).filter((rule) => ruleMatches(path, rule.path));
  
  if (!matches.length) return true;
  matches.sort((a, b) => b.path.length - a.path.length || Number(b.allow) - Number(a.allow));

  return matches[0]?.allow ?? true;

};

async function loadRobots(origin: URL, options: HttpClientOptions): Promise<RobotsDocument> {
  const robotsUrl = new URL("/robots.txt", origin);
  let document: RobotsDocument;
  try {
    const response = await downloadPage(robotsUrl, { ...options, maxResponseBytes: Math.min(options.maxResponseBytes, 1024 * 1024) });
    document = parseRobots(response.html, origin);
  } catch (error) {
    if (isScraperError(error) && [404, 410].includes(error.statusCode ?? 0)) {
      document = { found: false, groups: [], sitemaps: [] };
    } else {
      throw createScraperError("ROBOTS_UNAVAILABLE", `Unable to check ${robotsUrl.toString()}`);
    }
  }

  if (!document.sitemaps.length) {

    const fallback = new URL("/sitemap.xml", origin);

    try {

      await downloadPage(fallback, { ...options, maxResponseBytes: Math.min(options.maxResponseBytes, 64 * 1024) });
      document.sitemaps.push(fallback.toString());

    } catch (error) {

      if (isScraperError(error) && error.type === "RESPONSE_TOO_LARGE") document.sitemaps.push(fallback.toString());
    
    };
  };

  return document;

};

async function getRobots(origin: URL, options: HttpClientOptions): Promise<RobotsDocument> {
  
  const key = origin.origin;
  const cached = cache.get(key);
  
  if (cached && cached.expiresAt > Date.now()) return cached.value;
  
  const value = loadRobots(origin, options);
  cache.set(key, { expiresAt: Date.now() + CACHE_TTL_MS, value });
  
  try {

    return await value;

  }catch (error) {

    cache.delete(key);
    throw error;

  };

};

export async function inspectSite(url: URL, options: HttpClientOptions): Promise<SiteInspection> {

  const document = await getRobots(url, options);

  return {
    robotsUrl: new URL("/robots.txt", url).toString(),
    robotsFound: document.found,
    allowed: isAllowed(document, url),
    sitemaps: document.sitemaps,
  };
  
};