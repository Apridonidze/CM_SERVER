import { scrapeMany } from "./scraper.js";
import type { WebsiteData, WebsiteLocation, WebsiteLink, WebsiteImageCandidate } from "./types.js";

const MAX_SOCIAL_PROFILES = 8;

export async function scrapeSocialProfiles(
  socialLinks: readonly string[],
  companyName: string,
): Promise<WebsiteData | undefined> {
  const links = [...new Set(socialLinks)].slice(0, MAX_SOCIAL_PROFILES);
  if (links.length === 0) return undefined;

  const results = await scrapeMany(links, { concurrency: 3, perDomainConcurrency: 1, retries: 1 });
  const successful = results.filter((result) => result.success);
  if (successful.length === 0) return undefined;

  const locations: WebsiteLocation[] = [];
  const metadata: Record<string, string> = {};
  const fields: Record<string, string> = {};
  const tables: Array<Record<string, string>> = [];
  const jsonLd: unknown[] = [];
  const navigationLinks: WebsiteLink[] = [];
  const imageCandidates: WebsiteImageCandidate[] = [];

  for (const result of successful) {
    // Merge locations
    for (const location of result.data.locations) {
      if (!locations.some((item) => JSON.stringify(item) === JSON.stringify(location))) locations.push(location);
    }
    // Merge metadata
    Object.assign(metadata, result.data.metadata);
    
    // Merge fields (structured data)
    if ("fields" in result.data && result.data.fields) {
      Object.assign(fields, result.data.fields);
    }
    // Merge tables
    if ("tables" in result.data && Array.isArray(result.data.tables)) {
      tables.push(...result.data.tables);
    }
    // Merge JSON-LD
    if ("jsonLd" in result.data && Array.isArray(result.data.jsonLd)) {
      jsonLd.push(...result.data.jsonLd);
    }
    // Merge navigation links
    if (result.data.navigationLinks) {
      navigationLinks.push(...result.data.navigationLinks);
    }
    // Collect image candidates
    if ("imageCandidates" in result.data && Array.isArray(result.data.imageCandidates)) {
      imageCandidates.push(...result.data.imageCandidates);
    }
  }

  const websiteData: WebsiteData & Record<string, unknown> = {
    url: successful[0]?.finalUrl ?? links[0] ?? "",
    companyName,
    numberOfFacilities: locations.length,
    locations,
    text: successful.map((result) => result.data.text).filter(Boolean).join("\n"),
    metadata,
  };

  // Include full scraped data if available
  if (Object.keys(fields).length > 0) websiteData.fields = fields;
  if (tables.length > 0) websiteData.tables = tables;
  if (jsonLd.length > 0) websiteData.jsonLd = jsonLd;
  if (navigationLinks.length > 0) websiteData.navigationLinks = navigationLinks;
  if (imageCandidates.length > 0) websiteData.imageCandidates = imageCandidates;

  return websiteData;
}