import type { ScrapedData, WebsiteData } from "../scraper/types.js";
import { applyCapacityEvidence, type CapacityEvidence } from "./capacityEvidence.js";
import { applyFacilityEvidence, type FacilityEvidence } from "./facilityEvidence.js";
import { applyTaxonomyMatches, type TaxonomyMatches } from "./taxonomyMatches.js";

export function fallbackNormalization(
  scrapedData: ScrapedData | WebsiteData,
  taxonomyMatches: TaxonomyMatches,
  facilityEvidence: FacilityEvidence,
  capacityEvidence: CapacityEvidence,
): Record<string, unknown> {
  const firstLocation = scrapedData.locations.find((location) =>
    Boolean(location.city || location.state || location.country));
  const base: Record<string, unknown> = {
    ...(scrapedData.companyName.trim() ? { company_name: scrapedData.companyName.trim() } : {}),
    ...(scrapedData.numberOfFacilities > 0 ? { facility_count: scrapedData.numberOfFacilities } : {}),
    ...(firstLocation?.city ? { hq_city: firstLocation.city } : {}),
    ...(firstLocation?.state ? { hq_state: firstLocation.state } : {}),
    ...(firstLocation?.country ? { hq_country: firstLocation.country } : {}),
  };
  return applyCapacityEvidence(
    applyFacilityEvidence(applyTaxonomyMatches(base, taxonomyMatches), facilityEvidence),
    capacityEvidence,
  );
}
