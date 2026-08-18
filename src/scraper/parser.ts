import * as cheerio from "cheerio";
import type { ScrapedData, WebsiteImageCandidate, WebsiteLink, WebsiteLocation } from "./types.js";

const clean = (value: string): string => value.replace(/\s+/g, " ").trim();

export function parseGenericHtml(html: string, url: string): ScrapedData {

  const $ = cheerio.load(html);
  const fields: Record<string, string> = {};
  const tables: Array<Record<string, string>> = [];

  $("table").each((_, table) => {

    const tableFields: Record<string, string> = {};

    $(table).find("tr").each((__, row) => {

      const cells = $(row).children("th,td").map((___, cell) => clean($(cell).text())).get();

      if (cells.length === 2 && cells[0] && cells[1]) {

        tableFields[cells[0]] = cells[1];
        fields[cells[0]] = cells[1];

      }
    });

    if (Object.keys(tableFields).length) tables.push(tableFields);

  });

  $("dl").each((_, list) => {

    $(list).find("dt").each((__, term) => {

      const key = clean($(term).text());
      const value = clean($(term).next("dd").first().text());

      if (key && value) fields[key] = value;

    });
  });

  $("[class*='spec'], [class*='attribute'], [class*='feature']").each((_, element) => {

    const children = $(element).children();
    
    if (children.length === 2) {

      const key = clean(children.eq(0).text()).replace(/:\s*$/, "");
      const value = clean(children.eq(1).text());

      if (key && value && key !== value) fields[key] ??= value;

    }
  });

  $("li, p").each((_, element) => {
    const text = clean($(element).text());
    if (!text || text.length < 4 || text.length > 240) return;
    const match = text.match(/^([^:\n]{2,80}):\s+(.{1,160})$/);
    if (!match) return;
    const keyPart = match[1];
    const valuePart = match[2];
    if (!keyPart || !valuePart) return;
    const key = clean(keyPart).replace(/:\s*$/, "");
    const value = clean(valuePart);
    if (!key || !value || key === value) return;
    fields[key] ??= value;
  });

  const jsonLd: unknown[] = [];

  $("script[type='application/ld+json']").each((_, script) => {

    const raw = $(script).text().trim();
    if (!raw) return;

    try { const parsed: unknown = JSON.parse(raw); Array.isArray(parsed) ? jsonLd.push(...parsed) : jsonLd.push(parsed); }
    catch { }

  });

  const companyNames: string[] = [];
  const locations: WebsiteLocation[] = [];
  const imageCandidates: WebsiteImageCandidate[] = [];

  $("img[src]").each((_, image) => {
    const source = $(image).attr("src");
    if (!source || source.startsWith("data:")) return;
    try {
      const resolved = new URL(source, url);
      if (!["http:", "https:"].includes(resolved.protocol)) return;
      const parent = $(image).closest("[class], [id]").first();
      const candidate = {
        url: resolved.toString(),
        alt: clean($(image).attr("alt") ?? ""),
        title: clean($(image).attr("title") ?? ""),
        context: clean(`${parent.attr("class") ?? ""} ${parent.attr("id") ?? ""}`).slice(0, 300),
      };
      if (!imageCandidates.some((existing) => existing.url === candidate.url)) imageCandidates.push(candidate);
    } catch { }
  });

  const visitJsonLd = (value: unknown): void => {
    
    if (Array.isArray(value)) { value.forEach(visitJsonLd); return; }
    if (!value || typeof value !== "object") return;

    const object = value as Record<string, unknown>;
    const types = Array.isArray(object["@type"]) ? object["@type"] : [object["@type"]];

    if (types.some((type) => ["Organization", "Corporation", "LocalBusiness", "Manufacturer"].includes(String(type)))) {
      if (typeof object.name === "string" && !companyNames.includes(object.name.trim())) companyNames.push(object.name.trim());
    }

    const address = object.address;
    const addresses = Array.isArray(address) ? address : address ? [address] : [];

    for (const item of addresses) {
      if (!item || typeof item !== "object") continue;

      const entry = item as Record<string, unknown>;
      const location = {
        city: typeof entry.addressLocality === "string" ? entry.addressLocality.trim() : "",
        state: typeof entry.addressRegion === "string" ? entry.addressRegion.trim() : "",
        country: typeof entry.addressCountry === "string"
          ? entry.addressCountry.trim()
          : typeof entry.addressCountry === "object" && entry.addressCountry && "name" in entry.addressCountry
            ? String(entry.addressCountry.name).trim() : "",
      };

      if ((location.city || location.state || location.country) && !locations.some((existing) => JSON.stringify(existing) === JSON.stringify(location))) locations.push(location);
    
    }

    Object.values(object).forEach(visitJsonLd);
  };
  jsonLd.forEach(visitJsonLd);

  const metadata: Record<string, string> = {};
  $("meta[name], meta[property]").each((_, meta) => {

    const key = $(meta).attr("name") ?? $(meta).attr("property");
    const value = $(meta).attr("content");

    if (key && value) metadata[key] = value;

  });

  $("meta[itemprop][content]").each((_, meta) => {
    const key = $(meta).attr("itemprop");
    const value = $(meta).attr("content");
    if (key && value) metadata[`itemprop:${key}`] = value;
  });

  const canonical = $("link[rel='canonical']").first().attr("href");
  let canonicalUrl: string | undefined;

  if (canonical) {
    try { 

      canonicalUrl = new URL(canonical, url).toString(); 

    }catch {

      canonicalUrl = canonical;

    };
  };

  const title = clean($("title").first().text());
  const productName = clean($("h1").first().text());

  const navigationLinks: WebsiteLink[] = [];
  const links = [...new Set($("a[href]").map((_, anchor) => {

    const href = $(anchor).attr("href");
    if (!href) return null;

    try {

      const resolved = new URL(href, url);
      resolved.hash = "";
      if (resolved.protocol !== "http:" && resolved.protocol !== "https:") return null;

      const label = clean($(anchor).text() || $(anchor).attr("aria-label") || $(anchor).attr("title") || "");
      const inNavigation = $(anchor).closest(
        "nav, header, footer, [role='navigation'], [class*='nav'], [class*='menu'], [class*='dropdown']",
      ).length > 0;
      if (inNavigation && label && !navigationLinks.some((link) => link.url === resolved.toString() && link.label === label)) {
        navigationLinks.push({ url: resolved.toString(), label });
      }
      return resolved.toString();
      
    } catch { return null; }
  }).get())];

  $("script, style, noscript, template, svg, canvas, head").remove();

  const visibleText = clean($("body").text());
  const emails = [...new Set((visibleText.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi) ?? []).map(clean))];
  const phones = [...new Set((visibleText.match(/(?:\+?\d[\d\s().-]{7,}\d)/g) ?? [])
    .map((value) => clean(value))
    .filter((value) => /\d{7,}/.test(value.replace(/\D/g, ""))))];
  if (emails.length > 0) fields["contact_email"] ??= emails.slice(0, 5).join(", ");
  if (phones.length > 0) fields["contact_phone"] ??= phones.slice(0, 5).join(", ");

  $("[itemprop='address'], [itemprop='location'], [class*='address'], [class*='location']").each((_, element) => {
    const text = clean($(element).text());
    if (!text || text.length < 8 || text.length > 260) return;
    const fieldKey = "location_text";
    if (!fields[fieldKey]) {
      fields[fieldKey] = text;
    } else if (!fields[fieldKey].includes(text)) {
      fields[fieldKey] = `${fields[fieldKey]} | ${text}`;
    }
  });

  const result: ScrapedData = {
    title, productName,
    description: metadata.description ?? metadata["og:description"] ?? "",
    text: visibleText,
    fields, tables, jsonLd, metadata, links, navigationLinks,
    companyName: companyNames[0] ?? metadata["og:site_name"] ?? metadata["application-name"] ?? "",
    numberOfFacilities: locations.length,
    locations, imageCandidates,
  };

  if (canonicalUrl !== undefined) result.canonicalUrl = canonicalUrl;
  return result;

};
