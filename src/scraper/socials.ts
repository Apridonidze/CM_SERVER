import { scrapeMany } from "./scraper.js";
import type { WebsiteData, WebsiteLocation } from "./types.js";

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

  for (const result of successful) {
    for (const location of result.data.locations) {
      if (!locations.some((item) => JSON.stringify(item) === JSON.stringify(location))) locations.push(location);
    }
    Object.assign(metadata, result.data.metadata);
  }

  return {
    url: successful[0]?.finalUrl ?? links[0] ?? "",
    companyName,
    numberOfFacilities: locations.length,
    locations,
    text: successful.map((result) => result.data.text).filter(Boolean).join("\n"),
    metadata,
  };
}
